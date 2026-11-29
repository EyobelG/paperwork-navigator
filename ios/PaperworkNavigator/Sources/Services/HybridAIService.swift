import Foundation
import FoundationModels
import FirebaseAILogic
import FirebaseAuth
import FirebaseCore
import FirebaseFirestore
import FirebaseRemoteConfig

@MainActor
final class HybridAIService: ObservableObject {
    @Published var uid: String?
    @Published var history: [HistoryEntry] = []
    @Published var statusMessage: String = ""

    private var listener: ListenerRegistration?
    private let cloudDecodeModelName = "gemini-3.5-flash-lite"
    private let cloudDraftModelName = "gemini-3.8-flash"

    var isFirebaseConfigured: Bool {
        FirebaseApp.app() != nil
    }

    func bootstrap() async {
        guard isFirebaseConfigured else {
            statusMessage = "Add GoogleService-Info.plist to enable cloud fallback & Firestore sync. On-device RAG & Apple Foundation Models remain active."
            return
        }
        do {
            if let current = Auth.auth().currentUser {
                uid = current.uid
            } else {
                let result = try await Auth.auth().signInAnonymously()
                uid = result.user.uid
            }
            if let uid {
                watchHistory(uid: uid)
            }
        } catch {
            statusMessage = "Anonymous sign-in failed: \(error.localizedDescription)"
        }
    }

    // MARK: - Step 1: On-Device-First Decode (Apple Foundation Models -> Gemini Cloud Fallback)

    func decodeDocument(rawText: String, mode: DecodeMode = .auto) async throws -> DecodedResult {
        let start = CFAbsoluteTimeGetCurrent()
        let ragMatches = RagRetriever.shared.retrieve(query: rawText, topK: 3, docTypeFilter: mode.docTypeHint)
        let refBlock = RagRetriever.shared.formatReferenceBlock(ragMatches)

        let prompt = """
        \(refBlock)You are decoding a confusing official document for someone who isn't an expert in medical billing, immigration paperwork, debt collection, eviction notices, or IRS notices.

        Identify the document type (medical_bill, immigration_notice, debt_collection, eviction_notice, irs_notice, or unknown), write a plain-English summary in 2-3 sentences (no more), and extract any deadline date mentioned (empty string if none).\(mode.framing)

        For red flags, list at most the 3 most concerning issues you actually find IN THIS SPECIFIC DOCUMENT -- each one must describe the specific detail you found, never a bare category name. If you find fewer than 3 real issues, return fewer.

        Document text:
        \"\"\"
        \(rawText)
        \"\"\"

        Respond with ONLY a single valid JSON object, no markdown fences, matching:
        {"docType": "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "unknown", "summary": string, "redFlags": string[], "deadline": string}
        Do not use double-quote characters inside string values -- rephrase without quotes instead, since an unescaped quote breaks JSON parsing.
        """

        let responseText: String
        let isLocal: Bool
        let modelName: String

        if SystemLanguageModel.default.isAvailable {
            let session = LanguageModelSession(model: SystemLanguageModel.default)
            let response = try await session.respond(to: prompt)
            responseText = response.content
            isLocal = true
            modelName = "Apple Foundation Models (on-device)"
        } else {
            guard isFirebaseConfigured else {
                throw NSError(
                    domain: "HybridAIService",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Apple Foundation Models unavailable on this simulator/device and GoogleService-Info.plist is not configured for cloud fallback."]
                )
            }
            let ai = FirebaseAI.firebaseAI(backend: .googleAI())
            let cloudModel = ai.generativeModel(
                modelName: cloudDecodeModelName,
                generationConfig: GenerationConfig(
                    maxOutputTokens: 2048,
                    responseMIMEType: "application/json",
                    responseSchema: Self.decodeSchema
                )
            )
            let response = try await cloudModel.generateContent(prompt)
            responseText = response.text ?? ""
            isLocal = false
            modelName = cloudDecodeModelName
        }

        let latencyMs = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)
        let parsed = try Self.parseDecodedJson(responseText)
        let telemetry = InferenceTelemetry(
            isLocal: isLocal,
            modelName: modelName,
            modeLabel: "PREFER_ON_DEVICE",
            latencyMs: latencyMs
        )

        let result = DecodedResult(
            docType: parsed.docType,
            summary: parsed.summary,
            redFlags: parsed.redFlags,
            deadline: parsed.deadline,
            rawText: rawText,
            ragMatches: ragMatches,
            telemetry: telemetry
        )

        await saveHistory(decoded: result, draft: nil)
        return result
    }

    // MARK: - Step 2: Opt-In Cloud Drafting (ONLY_IN_CLOUD via FirebaseAILogic)

    func draftResponse(rawText: String, decoded: DecodedResult, scrubPii: Bool) async throws -> (text: String, telemetry: InferenceTelemetry, redactedCount: Int) {
        guard isFirebaseConfigured else {
            throw NSError(
                domain: "HybridAIService",
                code: 2,
                userInfo: [NSLocalizedDescriptionKey: "Add GoogleService-Info.plist to enable opt-in cloud drafting."]
            )
        }

        let enabled = await isCloudDraftEnabled()
        guard enabled else {
            throw NSError(
                domain: "HybridAIService",
                code: 3,
                userInfo: [NSLocalizedDescriptionKey: "Cloud drafting is currently disabled via Firebase Remote Config."]
            )
        }

        let scrub = scrubPii ? PiiScrubber.scrub(rawText) : PiiScrubResult(scrubbedText: rawText, count: 0)
        let ragMatches = RagRetriever.shared.retrieve(
            query: "\(scrub.scrubbedText) \(decoded.summary) \(decoded.redFlags.joined(separator: " "))",
            topK: 3,
            docTypeFilter: decoded.docType != .unknown ? decoded.docType : nil
        )
        let refBlock = RagRetriever.shared.formatReferenceBlock(ragMatches)

        let prompt = """
        \(refBlock)Original document:
        \"\"\"
        \(scrub.scrubbedText)
        \"\"\"

        Decoded summary: \(decoded.summary)
        Red flags: \(decoded.redFlags.isEmpty ? "none" : decoded.redFlags.joined(separator: "; "))
        Deadline: \(decoded.deadline.isEmpty ? "none found" : decoded.deadline)

        \(Self.draftInstructions(for: decoded.docType))
        Keep it under 300 words. Leave [Your Name] and [Date] as placeholders for the user to fill in.
        """

        let start = CFAbsoluteTimeGetCurrent()
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let draftModel = ai.generativeModel(
            modelName: cloudDraftModelName,
            generationConfig: GenerationConfig(maxOutputTokens: 800)
        )
        let response = try await draftModel.generateContent(prompt)
        let draftOutput = response.text ?? ""
        let latencyMs = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)

        let telemetry = InferenceTelemetry(
            isLocal: false,
            modelName: cloudDraftModelName,
            modeLabel: "ONLY_IN_CLOUD",
            latencyMs: latencyMs
        )

        await saveHistory(decoded: decoded, draft: draftOutput)
        return (draftOutput, telemetry, scrub.count)
    }

    // MARK: - Step 2b: Opt-In Cloud Deep-Explain (general breakdown, not a letter)

    func explainDeeper(rawText: String, decoded: DecodedResult, scrubPii: Bool) async throws -> (text: String, telemetry: InferenceTelemetry, redactedCount: Int) {
        guard isFirebaseConfigured else {
            throw NSError(
                domain: "HybridAIService",
                code: 6,
                userInfo: [NSLocalizedDescriptionKey: "Add GoogleService-Info.plist to enable the deeper cloud explanation."]
            )
        }

        let scrub = scrubPii ? PiiScrubber.scrub(rawText) : PiiScrubResult(scrubbedText: rawText, count: 0)
        let ragMatches = RagRetriever.shared.retrieve(
            query: "\(scrub.scrubbedText) \(decoded.summary) \(decoded.redFlags.joined(separator: " "))",
            topK: 3,
            docTypeFilter: decoded.docType != .unknown ? decoded.docType : nil
        )
        let refBlock = RagRetriever.shared.formatReferenceBlock(ragMatches)

        let prompt = """
        \(refBlock)Original document:
        \"\"\"
        \(scrub.scrubbedText)
        \"\"\"

        Decoded summary: \(decoded.summary)
        Red flags: \(decoded.redFlags.isEmpty ? "none" : decoded.redFlags.joined(separator: "; "))
        Deadline: \(decoded.deadline.isEmpty ? "none found" : decoded.deadline)

        Give the recipient a full plain-English breakdown of this document, going deeper than the summary above: explain exactly what it means for them, why each red flag matters, and a numbered list of concrete next steps they should take and in what order (including who to contact and any deadline to respect). This is not a letter to send -- it is an explanation for the recipient themselves. Keep it under 400 words.
        """

        let start = CFAbsoluteTimeGetCurrent()
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let explainModel = ai.generativeModel(
            modelName: cloudDraftModelName,
            generationConfig: GenerationConfig(maxOutputTokens: 1024)
        )
        let response = try await explainModel.generateContent(prompt)
        let explainOutput = response.text ?? ""
        let latencyMs = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)

        let telemetry = InferenceTelemetry(
            isLocal: false,
            modelName: cloudDraftModelName,
            modeLabel: "ONLY_IN_CLOUD",
            latencyMs: latencyMs
        )

        return (explainOutput, telemetry, scrub.count)
    }

    // MARK: - Remote Config & Firestore History

    private func isCloudDraftEnabled() async -> Bool {
        let rc = RemoteConfig.remoteConfig()
        let settings = RemoteConfigSettings()
        settings.minimumFetchInterval = 60
        rc.configSettings = settings
        rc.setDefaults(["cloud_draft_enabled": true as NSObject])
        _ = try? await rc.fetchAndActivate()
        return rc.configValue(forKey: "cloud_draft_enabled").boolValue
    }

    private func watchHistory(uid: String) {
        listener?.remove()
        let db = Firestore.firestore()
        listener = db.collection("users").document(uid).collection("documents")
            .order(by: "createdAt", descending: true)
            .limit(to: 25)
            .addSnapshotListener { [weak self] snapshot, _ in
                guard let docs = snapshot?.documents else { return }
                let entries: [HistoryEntry] = docs.map { doc in
                    let data = doc.data()
                    let rawType = data["docType"] as? String ?? "unknown"
                    let ts = data["createdAt"] as? Timestamp
                    return HistoryEntry(
                        id: doc.documentID,
                        docType: DocType(rawValue: rawType) ?? .unknown,
                        summary: data["summary"] as? String ?? "",
                        redFlags: data["redFlags"] as? [String] ?? [],
                        deadline: data["deadline"] as? String ?? "",
                        rawText: data["rawText"] as? String ?? "",
                        draft: data["draft"] as? String,
                        createdAt: ts?.dateValue()
                    )
                }
                Task { @MainActor in
                    self?.history = entries
                }
            }
    }

    private func saveHistory(decoded: DecodedResult, draft: String?) async {
        guard let uid, isFirebaseConfigured else { return }
        let db = Firestore.firestore()
        var payload: [String: Any] = [
            "docType": decoded.docType.rawValue,
            "summary": decoded.summary,
            "redFlags": decoded.redFlags,
            "deadline": decoded.deadline,
            "rawText": decoded.rawText,
            "createdAt": FieldValue.serverTimestamp()
        ]
        if let draft {
            payload["draft"] = draft
        }
        _ = try? await db.collection("users").document(uid).collection("documents").addDocument(data: payload)
    }

    func deleteHistoryEntry(_ entry: HistoryEntry) async {
        guard let uid, isFirebaseConfigured else { return }
        let db = Firestore.firestore()
        try? await db.collection("users").document(uid).collection("documents").document(entry.id).delete()
    }

    // MARK: - Helpers

    private struct RawDecodedJson: Decodable {
        let docType: String?
        let summary: String?
        let redFlags: [String]?
        let deadline: String?
    }

    // Matches the schema enforced on the cloud fallback path below; on-device
    // Apple Foundation Models has no equivalent schema constraint, so the
    // model is more likely to wrap its answer in markdown fences or add
    // commentary — parseDecodedJson must tolerate that too.
    private static let decodeSchema = Schema.object(properties: [
        "docType": .string(),
        "summary": .string(),
        "redFlags": .array(items: .string()),
        "deadline": .string(),
    ])

    private static func parseDecodedJson(_ text: String) throws -> (docType: DocType, summary: String, redFlags: [String], deadline: String) {
        let stripped = text
            .replacingOccurrences(of: "```json", with: "")
            .replacingOccurrences(of: "```", with: "")
        guard let start = stripped.firstIndex(of: "{"),
              let end = stripped.lastIndex(of: "}") else {
            throw NSError(domain: "HybridAIService", code: 4, userInfo: [NSLocalizedDescriptionKey: "Model did not return JSON: \(text.prefix(200))"])
        }
        let jsonSlice = String(stripped[start...end])
        let data = Data(jsonSlice.utf8)
        let decoded: RawDecodedJson
        do {
            decoded = try JSONDecoder().decode(RawDecodedJson.self, from: data)
        } catch {
            throw NSError(domain: "HybridAIService", code: 5, userInfo: [NSLocalizedDescriptionKey: "Could not parse model response as JSON: \(jsonSlice.prefix(200))"])
        }
        return (
            DocType(rawValue: decoded.docType ?? "unknown") ?? .unknown,
            decoded.summary ?? "",
            decoded.redFlags ?? [],
            decoded.deadline ?? ""
        )
    }

    private static func draftInstructions(for docType: DocType) -> String {
        switch docType {
        case .medicalBill:
            return "Draft a formal, polite dispute/appeal letter to the insurer or provider addressing the red flags found. Reference specific line items where possible."
        case .immigrationNotice:
            return "Draft a formal, polite response letter addressing the immigration notice, acknowledging any deadline and what the recipient intends to do next."
        case .debtCollection:
            return "Draft a formal written debt validation request letter to the collector, invoking the right to request validation and disputing any inaccuracies found in the red flags."
        case .evictionNotice:
            return "Draft a formal, polite response letter to the landlord addressing the notice, acknowledging any deadline and stating the recipient intends to resolve the matter or seek local tenant assistance."
        case .irsNotice:
            return "Draft a formal written response to the IRS addressing the specific notice number (e.g. CP14, CP2000, CP504, CP91) referenced in the document."
        case .unknown:
            return "Draft a formal, polite response letter addressing the document, acknowledging any deadline and what the recipient intends to do next."
        }
    }
}
