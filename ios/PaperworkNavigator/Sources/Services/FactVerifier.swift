import Foundation
import FoundationModels

/// Custom on-device FoundationModels Tool that lets the model query
/// the local Okapi BM25 regulatory corpora on demand mid-reasoning.
struct RagLookupTool: Tool {
    let name = "lookupRegulatoryFact"
    let description = "Searches the local public-domain regulatory knowledge base (medical billing HCPCS, USCIS immigration, FDCPA debt collection, HUD eviction, IRS notices) for a code or keyword."

    @Generable
    struct Arguments {
        @Guide(description: "Code or topic to look up, e.g. CP2000, I-797, CPT 99284, FDCPA")
        var query: String
    }

    func call(arguments: Arguments) async throws -> String {
        let matches = RagRetriever.shared.retrieve(query: arguments.query, topK: 3)
        guard !matches.isEmpty else {
            return "No matching regulatory reference found for \(arguments.query)."
        }
        return matches.map { "[\($0.id)] \($0.text) (\($0.source))" }.joined(separator: "\n")
    }
}

/// Deterministic verifier agent that checks dollar amounts cited in AI
/// red flags against the original document text to catch hallucinations.
enum FactVerifier {
    struct VerificationResult: Sendable {
        let checkedAmounts: Int
        let ungroundedAmounts: [String]
        var isClean: Bool { ungroundedAmounts.isEmpty }
    }

    static func verifyAmounts(in lines: [String], against rawText: String) -> VerificationResult {
        let pattern = try? NSRegularExpression(pattern: #"\$[0-9][0-9,]*(?:\.[0-9]{2})?"#)
        let normalizedRaw = rawText.replacingOccurrences(of: ",", with: "")
        var checked = 0
        var ungrounded: [String] = []

        for line in lines {
            let nsRange = NSRange(line.startIndex..., in: line)
            let matches = pattern?.matches(in: line, range: nsRange) ?? []
            for match in matches {
                guard let range = Range(match.range, in: line) else { continue }
                let token = String(line[range])
                checked += 1
                let normalizedToken = token.replacingOccurrences(of: ",", with: "")
                if !normalizedRaw.contains(normalizedToken) {
                    ungrounded.append(token)
                }
            }
        }
        return VerificationResult(checkedAmounts: checked, ungroundedAmounts: ungrounded)
    }
}
