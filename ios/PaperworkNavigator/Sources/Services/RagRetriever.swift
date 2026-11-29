import Foundation

/// On-device sparse retrieval using an inverted posting index, Okapi BM25
/// scoring with exact alphanumeric code boosting, and bounded LRU memoization.
final class RagRetriever: @unchecked Sendable {
    static let shared = RagRetriever()

    private struct Posting {
        let docIndex: Int
        let weight: Double
    }

    private let corpus: [RagFact]
    // Parallel to `corpus`: the DocType each entry belongs to, so retrieval
    // can be scoped once a docType is known. Without this, BM25's exact-code
    // boost can let an unrelated corpus (e.g. IRS notice codes) outscore the
    // genuinely relevant one for a document with few code-like tokens.
    private let corpusDocTypes: [DocType]
    private var weightedPostings: [String: [Posting]] = [:]
    private var cache: [String: [RagFact]] = [:]
    private var cacheOrder: [String] = []
    private let cacheLimit = 64
    private let lock = NSLock()

    private static let stopwords: Set<String> = [
        "the", "a", "an", "and", "or", "of", "to", "in", "for", "is", "on", "that",
        "this", "with", "as", "by", "at", "from", "be", "are", "was", "were", "it",
        "you", "your", "i", "we", "per", "into", "their", "has", "have", "if", "not"
    ]

    private init() {
        let files: [(name: String, docType: DocType)] = [
            ("hcpcs", .medicalBill),
            ("uscis", .immigrationNotice),
            ("debt-collection", .debtCollection),
            ("eviction", .evictionNotice),
            ("eviction-state-facts", .evictionNotice),
            ("irs-notices", .irsNotice),
            ("snap-notice", .snapNotice),
            ("wage-garnishment", .wageGarnishment),
            ("parole-probation", .paroleProbation),
            ("child-support", .childSupport),
            ("financial-aid-award", .financialAidAward),
            ("job-offer-letter", .jobOfferLetter),
        ]
        var loaded: [RagFact] = []
        var loadedDocTypes: [DocType] = []
        let decoder = JSONDecoder()
        for file in files {
            if let url = Bundle.main.url(forResource: file.name, withExtension: "json"),
               let data = try? Data(contentsOf: url),
               let items = try? decoder.decode([RagFact].self, from: data) {
                loaded.append(contentsOf: items)
                loadedDocTypes.append(contentsOf: Array(repeating: file.docType, count: items.count))
            }
        }
        self.corpus = loaded
        self.corpusDocTypes = loadedDocTypes
        buildIndex()
    }

    private func buildIndex() {
        let n = corpus.count
        guard n > 0 else { return }

        var docLengths = [Int](repeating: 0, count: n)
        var termPostings: [String: [(docIndex: Int, tf: Int)]] = [:]
        var totalLen = 0

        for (i, doc) in corpus.enumerated() {
            let combined = "\(doc.id) \(doc.title ?? "") \(doc.text)"
            let tokens = Self.tokenize(combined)
            docLengths[i] = tokens.count
            totalLen += tokens.count

            var tf: [String: Int] = [:]
            for token in tokens {
                tf[token, default: 0] += 1
            }
            for (term, count) in tf {
                termPostings[term, default: []].append((i, count))
            }
        }

        let avgDocLen = Double(totalLen) / Double(max(n, 1))
        let k1 = 1.2
        let b = 0.75

        for (term, list) in termPostings {
            let df = Double(list.count)
            let idf = log(1.0 + (Double(n) - df + 0.5) / (df + 0.5))
            let codeBoost = Self.isCodeToken(term) ? 2.2 : 1.0

            weightedPostings[term] = list.map { entry in
                let dl = Double(max(docLengths[entry.docIndex], 1))
                let tfVal = Double(entry.tf)
                let normTf = (tfVal * (k1 + 1.0)) / (tfVal + k1 * (1.0 - b + (b * dl) / avgDocLen))
                return Posting(docIndex: entry.docIndex, weight: idf * normTf * codeBoost)
            }
        }
    }

    func retrieve(query: String, topK: Int = 3, docTypeFilter: DocType? = nil, stateFilter: String? = nil) -> [RagFact] {
        guard topK > 0, !corpus.isEmpty else { return [] }
        let tokens = Self.tokenize(query)
        guard !tokens.isEmpty else { return [] }

        var seen = Set<String>()
        let uniqueTerms = tokens.filter { seen.insert($0).inserted }
        let cacheKey = "\(topK):\(docTypeFilter?.rawValue ?? "all"):\(stateFilter ?? "all"):\(uniqueTerms.joined(separator: " "))"

        lock.lock()
        if let cached = cache[cacheKey] {
            lock.unlock()
            return cached
        }
        lock.unlock()

        var scores: [Int: Double] = [:]
        for term in uniqueTerms {
            guard let postings = weightedPostings[term] else { continue }
            for posting in postings {
                if let docTypeFilter, corpusDocTypes[posting.docIndex] != docTypeFilter { continue }
                // A state-scoped fact only applies if it matches the selected
                // state; facts with no state (federal/general) stay eligible.
                if let stateFilter, let factState = corpus[posting.docIndex].state, factState != stateFilter { continue }
                scores[posting.docIndex, default: 0] += posting.weight
            }
        }

        let top = scores
            .sorted { $0.value > $1.value }
            .prefix(topK)
            .map { corpus[$0.key] }

        lock.lock()
        if cache.count >= cacheLimit, let oldest = cacheOrder.first {
            cacheOrder.removeFirst()
            cache.removeValue(forKey: oldest)
        }
        cache[cacheKey] = top
        cacheOrder.append(cacheKey)
        lock.unlock()

        return top
    }

    func formatReferenceBlock(_ chunks: [RagFact]) -> String {
        guard !chunks.isEmpty else { return "" }
        let lines = chunks.map { "- \($0.text) (source: \($0.source))" }.joined(separator: "\n")
        return "Reference facts that may be relevant (use them to ground your answer if applicable, ignore if not relevant):\n\(lines)\n\n"
    }

    private static func tokenize(_ text: String) -> [String] {
        let lower = text.lowercased()
        let parts = lower.components(separatedBy: CharacterSet.alphanumerics.inverted)
        return parts.filter { $0.count > 1 && !stopwords.contains($0) }
    }

    private static func isCodeToken(_ token: String) -> Bool {
        let hasLetter = token.unicodeScalars.contains { CharacterSet.letters.contains($0) }
        let hasDigit = token.unicodeScalars.contains { CharacterSet.decimalDigits.contains($0) }
        return hasLetter && hasDigit
    }
}
