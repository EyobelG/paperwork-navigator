import Foundation
import FoundationModels
import FirebaseAILogic
import FirebaseAuth
import FirebaseCore
import FirebaseFirestore
import FirebaseRemoteConfig
import UIKit

@MainActor
final class HybridAIService: ObservableObject {
    // Persona for the parts of the app that talk TO the user (ask-a-question
    // answers, the deep-explain breakdown) -- not the decode step's factual
    // extraction, and not the drafted letter, which is addressed to a third
    // party and should stay neutral/formal regardless of persona.
    private static let responderPersona = "Respond as a calm, plain-spoken friend who's helped people through paperwork like this before -- not a lawyer, not a cheerleader. Warm and direct, no jargon, never condescending. If something is genuinely risky, say so plainly instead of being falsely reassuring. Match your tone's gravity to how serious the document actually is -- stay calm, direct, and serious for high-stakes situations (eviction, deportation, garnishment, a near deadline), rather than staying falsely light or casual."

    // Adaptive layer on top of the base persona: a near deadline or multiple
    // red flags means the situation is genuinely urgent, so the tone should
    // lean more direct/serious -- not an extra personality, just less
    // warmth-first framing when the stakes are high. Empty for routine docs.
    private static func urgencyClause(for decoded: DecodedResult) -> String {
        if let deadlineDate = CalendarHelper.parseDate(from: decoded.deadline) {
            let daysUntil = Calendar.current.dateComponents([.day], from: Date(), to: deadlineDate).day ?? 0
            if daysUntil <= 3 {
                let desc = daysUntil <= 0 ? "today or already past" : "\(daysUntil) day\(daysUntil == 1 ? "" : "s") away"
                return " The deadline here is only \(desc) -- be direct and serious about the urgency, not casual."
            }
        }
        if decoded.redFlags.count >= 2 {
            return " This document has multiple real red flags -- stay direct and serious about what is at stake, not casual."
        }
        return ""
    }

    @Published var uid: String?
    @Published var isAnonymous: Bool = true
    @Published var userEmail: String?
    @Published var history: [HistoryEntry] = []
    @Published var statusMessage: String = ""
    @Published var streamingSummary: String = ""
    @Published var streamingRedFlags: [String] = []
    @Published var pendingIncomingURL: URL?

    private var listener: ListenerRegistration?
    private var authHandle: AuthStateDidChangeListenerHandle?
    private var translationCache: [String: String] = [:]
    private let cloudDecodeModelName = "gemini-3.5-flash-lite"
    private let cloudDraftModelName = "gemini-3.5-flash-lite"

    var isFirebaseConfigured: Bool {
        FirebaseApp.app() != nil
    }

    func bootstrap() async {
        guard isFirebaseConfigured else {
            statusMessage = "Add GoogleService-Info.plist to enable cloud fallback & Firestore sync. On-device RAG & Apple Foundation Models remain active."
            return
        }
        // Reactive to sign-in/out at any point (not just the initial boot),
        // mirroring web's watchAuthState -- lets a tester sign into the same
        // account on web and iOS and see merged history live.
        if authHandle == nil {
            authHandle = Auth.auth().addStateDidChangeListener { [weak self] _, user in
                Task { @MainActor in
                    guard let self else { return }
                    let newUid = user?.uid
                    let uidChanged = newUid != self.uid
                    self.uid = newUid
                    self.isAnonymous = user?.isAnonymous ?? true
                    self.userEmail = user?.email
                    if let newUid, uidChanged {
                        self.watchHistory(uid: newUid)
                    }
                }
            }
        }
        do {
            if Auth.auth().currentUser == nil {
                _ = try await Auth.auth().signInAnonymously()
            }
        } catch {
            statusMessage = "Anonymous sign-in failed: \(error.localizedDescription)"
        }
    }

    // MARK: - Account sign-in (optional, mirrors web's firebase.js)

    func signUp(email: String, password: String) async throws {
        _ = try await Auth.auth().createUser(withEmail: email, password: password)
    }

    func signIn(email: String, password: String) async throws {
        _ = try await Auth.auth().signIn(withEmail: email, password: password)
    }

    // Signs out of the real account and immediately starts a fresh anonymous
    // session, so the app is never left with no user at all.
    func signOutToAnonymous() async throws {
        try Auth.auth().signOut()
        _ = try await Auth.auth().signInAnonymously()
    }

    func resetPassword(email: String) async throws {
        try await Auth.auth().sendPasswordReset(withEmail: email)
    }

    // MARK: - Step 1: On-Device-First Decode (Apple Foundation Models -> Gemini Cloud Fallback)

    // Nested @Generable struct for a single red flag with its confidence
    // level, mirroring web's {text, confidence} shape.
    @Generable
    struct OnDeviceRedFlag {
        @Guide(description: "The specific red flag text found in the document, never a bare category name")
        var text: String

        @Guide(
            description: "Confidence in this red flag: \"high\" by default (the document directly states the fact); \"medium\" or \"low\" only when the wording is genuinely ambiguous or required inference beyond what's literally stated. Do not be falsely humble.",
            .anyOf(["high", "medium", "low"])
        )
        var confidence: String
    }

    @Generable
    struct OnDeviceDecodedOutput {
        @Guide(
            description: "Document category",
            .anyOf(["medical_bill", "immigration_notice", "debt_collection", "eviction_notice", "irs_notice", "snap_notice", "wage_garnishment", "parole_probation", "child_support", "financial_aid_award", "job_offer_letter", "unknown"])
        )
        var docType: String

        @Guide(description: "Plain-English summary in 2-3 concise sentences")
        var summary: String

        @Guide(
            description: "At most 3 specific red flags actually found in this document, never bare category names",
            .maximumCount(3)
        )
        var redFlags: [OnDeviceRedFlag]

        @Guide(description: "Any deadline date mentioned, or empty string if none")
        var deadline: String
    }

    func decodeDocument(rawText: String, mode: DecodeMode = .auto, state: String? = nil) async throws -> DecodedResult {
        let start = CFAbsoluteTimeGetCurrent()
        let ragMatches = RagRetriever.shared.retrieve(query: rawText, topK: 3, docTypeFilter: mode.docTypeHint, stateFilter: state)
        let refBlock = RagRetriever.shared.formatReferenceBlock(ragMatches)

        let baseInstructions = """
        \(refBlock)You are decoding a confusing official document for someone who isn't an expert in medical billing, immigration paperwork, debt collection, eviction notices, or IRS notices.

        Identify the document type (medical_bill, immigration_notice, debt_collection, eviction_notice, irs_notice, snap_notice, wage_garnishment, parole_probation, child_support, financial_aid_award, job_offer_letter, or unknown), write a plain-English summary in 2-3 sentences (no more), and extract any deadline date mentioned (empty string if none).\(mode.framing)

        For red flags, list at most the 3 most concerning issues you actually find IN THIS SPECIFIC DOCUMENT -- each one must describe the specific detail you found, never a bare category name. If you find fewer than 3 real issues, return fewer.

        Document text:
        \"\"\"
        \(rawText)
        \"\"\"
        """

        let parsed: (docType: DocType, summary: String, redFlags: [RedFlag], deadline: String)
        let isLocal: Bool
        let modelName: String

        streamingSummary = ""
        streamingRedFlags = []
        defer {
            streamingSummary = ""
            streamingRedFlags = []
        }

        var onDeviceParsed: (docType: DocType, summary: String, redFlags: [RedFlag], deadline: String)?
        if SystemLanguageModel.default.isAvailable {
            do {
                let session = LanguageModelSession(model: SystemLanguageModel.default)
                let stream = session.streamResponse(to: baseInstructions, generating: OnDeviceDecodedOutput.self)
                for try await snapshot in stream {
                    let partial = snapshot.content
                    if let partialSummary = partial.summary {
                        streamingSummary = partialSummary
                    }
                    // Mid-stream preview stays plain strings -- confidence
                    // isn't meaningful on a partial/in-flight result.
                    if let partialFlags = partial.redFlags {
                        streamingRedFlags = partialFlags.compactMap { $0.text }
                    }
                }
                let finalResponse = try await stream.collect()
                let content = finalResponse.content
                onDeviceParsed = (
                    DocType(rawValue: content.docType) ?? .unknown,
                    content.summary,
                    content.redFlags.map { RedFlag(text: $0.text, confidence: $0.confidence) },
                    content.deadline
                )
            } catch {
                // Fall through to cloud fallback if Firebase is configured; otherwise rethrow.
                if !isFirebaseConfigured {
                    throw error
                }
            }
        }

        if let onDeviceParsed {
            parsed = onDeviceParsed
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
            let scrubbedCloudText = PiiScrubber.scrub(rawText).scrubbedText
            let cloudPrompt = """
            \(refBlock)You are decoding a confusing official document for someone who isn't an expert in medical billing, immigration paperwork, debt collection, eviction notices, or IRS notices.

            Identify the document type (medical_bill, immigration_notice, debt_collection, eviction_notice, irs_notice, snap_notice, wage_garnishment, parole_probation, child_support, financial_aid_award, job_offer_letter, or unknown), write a plain-English summary in 2-3 sentences (no more), and extract any deadline date mentioned (empty string if none).\(mode.framing)

            For red flags, list at most the 3 most concerning issues you actually find IN THIS SPECIFIC DOCUMENT -- each one must describe the specific detail you found, never a bare category name. If you find fewer than 3 real issues, return fewer.

            Document text:
            \"\"\"
            \(scrubbedCloudText)
            \"\"\"

            Respond with ONLY a single valid JSON object, no markdown fences, matching:
            {"docType": "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "snap_notice" | "wage_garnishment" | "parole_probation" | "child_support" | "financial_aid_award" | "job_offer_letter" | "unknown", "summary": string, "redFlags": {"text": string, "confidence": "high" | "medium" | "low"}[], "deadline": string}
            For each red flag, set "confidence" to "high" by default -- use "high" whenever the document directly states the fact. Only use "medium" or "low" when the document's wording is genuinely ambiguous or the red flag required inference beyond what is literally stated. Do not be falsely humble: most red flags drawn straight from the text should be "high".
            Do not use double-quote characters inside string values -- rephrase without quotes instead, since an unescaped quote breaks JSON parsing.
            """
            let ai = FirebaseAI.firebaseAI(backend: .googleAI())
            let cloudModel = ai.generativeModel(
                modelName: cloudDecodeModelName,
                generationConfig: GenerationConfig(
                    maxOutputTokens: 2048,
                    responseMIMEType: "application/json",
                    responseSchema: Self.decodeSchema
                )
            )
            let response = try await cloudModel.generateContent(cloudPrompt)
            let responseText = response.text ?? ""
            parsed = try Self.parseDecodedJson(responseText)
            isLocal = false
            modelName = cloudDecodeModelName
        }

        let latencyMs = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)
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

        Task {
            await saveHistory(decoded: result, draft: nil)
        }
        return result
    }

    // MARK: - Step 1b: Multimodal Confidence Routing (Vision OCR -> Cloud Multimodal Fallback)

    func decodeImageWithConfidence(image: UIImage, mode: DecodeMode = .auto) async throws -> (result: DecodedResult, extractedText: String, usedMultimodalFallback: Bool) {
        let ocr = try? await PdfExtractor.recognizeTextWithConfidence(in: image)
        if let ocr, !ocr.text.isEmpty, ocr.averageConfidence >= 0.72 || !isFirebaseConfigured {
            let decoded = try await decodeDocument(rawText: ocr.text, mode: mode)
            return (decoded, ocr.text, false)
        }

        let safeImage = PdfExtractor.redactSensitiveRegions(in: image, sensitiveBoxes: ocr?.sensitiveBoxes ?? [])
        guard isFirebaseConfigured, let jpegData = safeImage.jpegData(compressionQuality: 0.82) else {
            if let ocr, !ocr.text.isEmpty {
                let decoded = try await decodeDocument(rawText: ocr.text, mode: mode)
                return (decoded, ocr.text, false)
            }
            throw PdfExtractor.ExtractError.noTextFound
        }

        let start = CFAbsoluteTimeGetCurrent()
        let ragMatches = ocr.map { RagRetriever.shared.retrieve(query: $0.text, topK: 3, docTypeFilter: mode.docTypeHint) } ?? []
        let refBlock = RagRetriever.shared.formatReferenceBlock(ragMatches)

        let promptText = """
        \(refBlock)You are decoding a confusing official document from an image for someone who isn't an expert in medical billing, immigration paperwork, debt collection, eviction notices, or IRS notices.

        Identify the document type (medical_bill, immigration_notice, debt_collection, eviction_notice, irs_notice, snap_notice, wage_garnishment, parole_probation, child_support, financial_aid_award, job_offer_letter, or unknown), write a plain-English summary in 2-3 sentences (no more), and extract any deadline date mentioned (empty string if none).\(mode.framing)

        For red flags, list at most the 3 most concerning issues you actually find IN THIS SPECIFIC DOCUMENT -- each one must describe the specific detail you found, never a bare category name.

        Respond with ONLY a single valid JSON object matching:
        {"docType": "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "snap_notice" | "wage_garnishment" | "parole_probation" | "child_support" | "financial_aid_award" | "job_offer_letter" | "unknown", "summary": string, "redFlags": {"text": string, "confidence": "high" | "medium" | "low"}[], "deadline": string}
        For each red flag, set "confidence" to "high" by default -- use "high" whenever the document directly states the fact. Only use "medium" or "low" when the document's wording is genuinely ambiguous or the red flag required inference beyond what is literally stated. Do not be falsely humble: most red flags drawn straight from the text should be "high".
        """

        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let cloudModel = ai.generativeModel(
            modelName: cloudDecodeModelName,
            generationConfig: GenerationConfig(
                maxOutputTokens: 2048,
                responseMIMEType: "application/json",
                responseSchema: Self.decodeSchema
            )
        )
        let imagePart = InlineDataPart(data: jpegData, mimeType: "image/jpeg")
        let response = try await cloudModel.generateContent(promptText, imagePart)
        let parsed = try Self.parseDecodedJson(response.text ?? "")
        let latencyMs = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)

        let rawText = ocr?.text ?? "[Decoded via multimodal image]"
        let result = DecodedResult(
            docType: parsed.docType,
            summary: parsed.summary,
            redFlags: parsed.redFlags,
            deadline: parsed.deadline,
            rawText: rawText,
            ragMatches: ragMatches,
            telemetry: InferenceTelemetry(
                isLocal: false,
                modelName: "\(cloudDecodeModelName) (multimodal)",
                modeLabel: "CONFIDENCE_FALLBACK",
                latencyMs: latencyMs
            )
        )
        Task {
            await saveHistory(decoded: result, draft: nil)
        }
        return (result, rawText, true)
    }

    // MARK: - Step 1c: Cloud Transcribe-Only (OCR correction loop, multimodal fallback path)

    private static let transcribeSchema = Schema.object(properties: ["rawText": .string()])

    // Mirrors web's `transcribeImage` (src/ai.js): transcribe only, no decode,
    // so the low-confidence/multimodal-fallback paths get the same OCR
    // correction loop (review before decode) the Vision OCR path already has.
    func transcribeImageCloud(image: UIImage, ocr: PdfExtractor.OcrResult? = nil) async throws -> String {
        guard isFirebaseConfigured else {
            throw NSError(
                domain: "HybridAIService",
                code: 10,
                userInfo: [NSLocalizedDescriptionKey: "Add GoogleService-Info.plist to enable cloud transcription."]
            )
        }
        let safeImage = PdfExtractor.redactSensitiveRegions(in: image, sensitiveBoxes: ocr?.sensitiveBoxes ?? [])
        guard let jpegData = safeImage.jpegData(compressionQuality: 0.82) else {
            throw PdfExtractor.ExtractError.noTextFound
        }

        let promptText = """
        Transcribe the full text of this document image, verbatim, exactly as it reads. Respond with ONLY a single valid JSON object, no markdown fences, no extra text, matching this shape: {"rawText": string}. Do not use double-quote characters inside the string value -- rephrase without quotes instead, since an unescaped quote breaks JSON parsing.
        """

        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let cloudModel = ai.generativeModel(
            modelName: cloudDecodeModelName,
            generationConfig: GenerationConfig(
                maxOutputTokens: 4096,
                responseMIMEType: "application/json",
                responseSchema: Self.transcribeSchema
            )
        )
        let imagePart = InlineDataPart(data: jpegData, mimeType: "image/jpeg")
        let response = try await cloudModel.generateContent(promptText, imagePart)
        let text = response.text ?? ""
        let stripped = text.replacingOccurrences(of: "```json", with: "").replacingOccurrences(of: "```", with: "")
        guard let start = stripped.firstIndex(of: "{"), let end = stripped.lastIndex(of: "}") else {
            throw NSError(domain: "HybridAIService", code: 11, userInfo: [NSLocalizedDescriptionKey: "Transcription did not return JSON."])
        }
        struct RawTranscription: Decodable { let rawText: String? }
        let data = Data(String(stripped[start...end]).utf8)
        let decoded = try? JSONDecoder().decode(RawTranscription.self, from: data)
        return decoded?.rawText ?? (ocr?.text ?? "")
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
            query: "\(scrub.scrubbedText) \(decoded.summary) \(decoded.redFlags.map(\.text).joined(separator: " "))",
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
        Red flags: \(decoded.redFlags.isEmpty ? "none" : decoded.redFlags.map(\.text).joined(separator: "; "))
        Deadline: \(decoded.deadline.isEmpty ? "none found" : decoded.deadline)

        \(Self.draftInstructions(for: decoded.docType))
        Keep it under 300 words. Leave [Your Name] and [Date] as placeholders for the user to fill in.
        """

        let start = CFAbsoluteTimeGetCurrent()
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let draftModel = ai.generativeModel(
            modelName: cloudDraftModelName,
            generationConfig: GenerationConfig(maxOutputTokens: 800, thinkingConfig: ThinkingConfig(thinkingBudget: 0))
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
            query: "\(scrub.scrubbedText) \(decoded.summary) \(decoded.redFlags.map(\.text).joined(separator: " "))",
            topK: 3,
            docTypeFilter: decoded.docType != .unknown ? decoded.docType : nil
        )
        let refBlock = RagRetriever.shared.formatReferenceBlock(ragMatches)

        let prompt = """
        \(Self.responderPersona)\(Self.urgencyClause(for: decoded))

        \(refBlock)Original document:
        \"\"\"
        \(scrub.scrubbedText)
        \"\"\"

        Decoded summary: \(decoded.summary)
        Red flags: \(decoded.redFlags.isEmpty ? "none" : decoded.redFlags.map(\.text).joined(separator: "; "))
        Deadline: \(decoded.deadline.isEmpty ? "none found" : decoded.deadline)

        Give the recipient a full plain-English breakdown of this document, going deeper than the summary above: explain exactly what it means for them, why each red flag matters, and a numbered list of concrete next steps they should take and in what order (including who to contact and any deadline to respect). This is not a letter to send -- it is an explanation for the recipient themselves. Keep it under 400 words.
        """

        let start = CFAbsoluteTimeGetCurrent()
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let explainModel = ai.generativeModel(
            modelName: cloudDraftModelName,
            generationConfig: GenerationConfig(maxOutputTokens: 1024, thinkingConfig: ThinkingConfig(thinkingBudget: 0))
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

    // MARK: - Step 2d: Ask a Question (ONLY_IN_CLOUD via FirebaseAILogic)

    func askQuestion(
        rawText: String,
        decoded: DecodedResult,
        question: String,
        conversationHistory: [(role: String, text: String)] = [],
        state: String? = nil,
        scrubPii: Bool
    ) async throws -> (text: String, telemetry: InferenceTelemetry, redactedCount: Int) {
        guard isFirebaseConfigured else {
            throw NSError(
                domain: "HybridAIService",
                code: 9,
                userInfo: [NSLocalizedDescriptionKey: "Add GoogleService-Info.plist to enable Ask a Question."]
            )
        }

        let scrub = scrubPii ? PiiScrubber.scrub(rawText) : PiiScrubResult(scrubbedText: rawText, count: 0)
        let ragMatches = RagRetriever.shared.retrieve(
            query: "\(question) \(decoded.summary)",
            topK: 3,
            docTypeFilter: decoded.docType != .unknown ? decoded.docType : nil,
            stateFilter: state
        )
        let refBlock = RagRetriever.shared.formatReferenceBlock(ragMatches)
        let historyBlock = conversationHistory.suffix(6)
            .map { "\($0.role): \($0.text)" }
            .joined(separator: "\n")

        let prompt = """
        \(Self.responderPersona)\(Self.urgencyClause(for: decoded))

        \(refBlock)Original document:
        \"\"\"
        \(scrub.scrubbedText)
        \"\"\"

        Decoded summary: \(decoded.summary)
        Red flags: \(decoded.redFlags.isEmpty ? "none" : decoded.redFlags.map(\.text).joined(separator: "; "))
        Deadline: \(decoded.deadline.isEmpty ? "none found" : decoded.deadline)
        \(historyBlock.isEmpty ? "" : "\nPrevious conversation:\n\(historyBlock)\n")
        The recipient has a specific question about this document: "\(question)"

        Answer it directly, in plain, conversational words, using only what is in the document and the reference facts above. If the document doesn't contain enough information to answer, say so plainly rather than guessing. Keep it under 150 words.
        """

        let start = CFAbsoluteTimeGetCurrent()
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let askModel = ai.generativeModel(
            modelName: cloudDraftModelName,
            generationConfig: GenerationConfig(maxOutputTokens: 500, thinkingConfig: ThinkingConfig(thinkingBudget: 0))
        )
        let response = try await askModel.generateContent(prompt)
        let answerOutput = response.text ?? ""
        let latencyMs = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)

        let telemetry = InferenceTelemetry(
            isLocal: false,
            modelName: cloudDraftModelName,
            modeLabel: "ONLY_IN_CLOUD",
            latencyMs: latencyMs
        )
        return (answerOutput, telemetry, scrub.count)
    }

    // MARK: - Step 2e: Compare two saved history entries of the same docType

    private static let compareSchema = Schema.object(properties: [
        "discrepancies": .array(items: .string()),
        "note": .string(),
    ])

    private static func formatCompareBlock(_ label: String, _ entry: HistoryEntry) -> String {
        """
        \(label):
        Summary: \(entry.summary.isEmpty ? "none" : entry.summary)
        Red flags: \(entry.redFlags.isEmpty ? "none" : entry.redFlags.map(\.text).joined(separator: "; "))
        Deadline: \(entry.deadline.isEmpty ? "none found" : entry.deadline)
        Raw text:
        \"\"\"
        \(entry.rawText)
        \"\"\"
        """
    }

    // Compares two saved history entries of the SAME docType to find concrete
    // discrepancies (new/changed charges, a deadline that moved, etc.). Needs
    // real cross-document reasoning, so this is ONLY_IN_CLOUD like
    // draftResponse/explainDeeper, never on-device. Callers are responsible
    // for restricting to the same docType.
    func compareDocuments(entryA: HistoryEntry, entryB: HistoryEntry) async throws -> (discrepancies: [String], note: String, telemetry: InferenceTelemetry) {
        guard isFirebaseConfigured else {
            throw NSError(
                domain: "HybridAIService",
                code: 12,
                userInfo: [NSLocalizedDescriptionKey: "Add GoogleService-Info.plist to enable comparing documents."]
            )
        }

        let scrubbedA = HistoryEntry(
            id: entryA.id, docType: entryA.docType, summary: entryA.summary, redFlags: entryA.redFlags,
            deadline: entryA.deadline, deadlineDate: entryA.deadlineDate,
            rawText: PiiScrubber.scrub(entryA.rawText).scrubbedText,
            draft: entryA.draft, outcome: entryA.outcome, createdAt: entryA.createdAt
        )
        let scrubbedB = HistoryEntry(
            id: entryB.id, docType: entryB.docType, summary: entryB.summary, redFlags: entryB.redFlags,
            deadline: entryB.deadline, deadlineDate: entryB.deadlineDate,
            rawText: PiiScrubber.scrub(entryB.rawText).scrubbedText,
            draft: entryB.draft, outcome: entryB.outcome, createdAt: entryB.createdAt
        )

        let prompt = """
        \(Self.responderPersona)

        You are comparing two documents of the same type, belonging to the same person (e.g. this month's bill vs. last month's), to find concrete discrepancies between them. Only report things that are actually different between the two documents -- new or missing charges/line items, amounts that changed, a deadline that moved, or any inconsistency between what the two documents state. Do not give generic advice, and do not repeat things that are the same in both.

        \(Self.formatCompareBlock("Document A", scrubbedA))

        \(Self.formatCompareBlock("Document B", scrubbedB))

        List each concrete discrepancy as a short separate string (e.g. "The $120 lab fee on Document B does not appear on Document A" or "The deadline moved from March 1 to March 15"). If there are no real discrepancies, return an empty array. Respond with ONLY a single valid JSON object matching {"discrepancies": string[], "note": string} -- no markdown fences, no extra text. "note" is one short sentence of overall context (e.g. "Document B appears to be a follow-up bill for the same visit with one new charge.").
        """

        let start = CFAbsoluteTimeGetCurrent()
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let compareModel = ai.generativeModel(
            modelName: cloudDraftModelName,
            generationConfig: GenerationConfig(
                maxOutputTokens: 800,
                responseMIMEType: "application/json",
                responseSchema: Self.compareSchema,
                thinkingConfig: ThinkingConfig(thinkingBudget: 0)
            )
        )
        let response = try await compareModel.generateContent(prompt)
        let responseText = response.text ?? ""
        let latencyMs = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)

        struct RawCompareJson: Decodable {
            let discrepancies: [String]?
            let note: String?
        }
        guard let start2 = responseText.firstIndex(of: "{"), let end2 = responseText.lastIndex(of: "}") else {
            throw NSError(domain: "HybridAIService", code: 13, userInfo: [NSLocalizedDescriptionKey: "Model returned malformed JSON while comparing -- try again."])
        }
        let data = Data(String(responseText[start2...end2]).utf8)
        let decoded: RawCompareJson
        do {
            decoded = try JSONDecoder().decode(RawCompareJson.self, from: data)
        } catch {
            throw NSError(domain: "HybridAIService", code: 14, userInfo: [NSLocalizedDescriptionKey: "Model returned malformed JSON while comparing -- try again."])
        }

        let telemetry = InferenceTelemetry(
            isLocal: false,
            modelName: cloudDraftModelName,
            modeLabel: "ONLY_IN_CLOUD",
            latencyMs: latencyMs
        )
        return (decoded.discrepancies ?? [], decoded.note ?? "", telemetry)
    }

    // MARK: - Step 2c: Hybrid Summary Translation (On-Device First -> Cloud Fallback)

    func translateText(_ text: String, to language: VoiceLanguage) async throws -> (text: String, isLocal: Bool) {
        if language.langCode == "en-US" {
            return (text, true)
        }
        let cacheKey = "\(language.langCode)::\(text)"
        if let cached = translationCache[cacheKey] {
            return (cached, true)
        }

        let prompt = """
        Translate the following plain-English document summary into \(language.name). Preserve dates, dollar amounts, form numbers, and urgency accurately. Respond with ONLY the translated text, no commentary.

        Text:
        \"\"\"
        \(text)
        \"\"\"
        """

        if SystemLanguageModel.default.isAvailable {
            do {
                let session = LanguageModelSession(model: SystemLanguageModel.default)
                let response = try await session.respond(to: prompt)
                let translated = response.content.trimmingCharacters(in: .whitespacesAndNewlines)
                if !translated.isEmpty {
                    translationCache[cacheKey] = translated
                    return (translated, true)
                }
            } catch {
                if !isFirebaseConfigured { throw error }
            }
        }

        guard isFirebaseConfigured else {
            throw NSError(
                domain: "HybridAIService",
                code: 7,
                userInfo: [NSLocalizedDescriptionKey: "On-device translation unavailable and Firebase is not configured for cloud fallback."]
            )
        }

        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        let cloudModel = ai.generativeModel(
            modelName: cloudDecodeModelName,
            generationConfig: GenerationConfig(maxOutputTokens: 500)
        )
        let response = try await cloudModel.generateContent(prompt)
        let translated = (response.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !translated.isEmpty else {
            throw NSError(domain: "HybridAIService", code: 8, userInfo: [NSLocalizedDescriptionKey: "Translation returned empty text."])
        }
        translationCache[cacheKey] = translated
        return (translated, false)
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
                    let deadlineTs = data["deadlineDate"] as? Timestamp
                    return HistoryEntry(
                        id: doc.documentID,
                        docType: DocType(rawValue: rawType) ?? .unknown,
                        summary: data["summary"] as? String ?? "",
                        redFlags: Self.parseStoredRedFlags(data["redFlags"]),
                        deadline: data["deadline"] as? String ?? "",
                        deadlineDate: deadlineTs?.dateValue(),
                        rawText: data["rawText"] as? String ?? "",
                        draft: data["draft"] as? String,
                        outcome: data["outcome"] as? String,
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
        let safeRawText = PiiScrubber.scrub(decoded.rawText).scrubbedText
        let safeSummary = PiiScrubber.scrub(decoded.summary).scrubbedText
        let safeFlags = decoded.redFlags.map { flag in
            ["text": PiiScrubber.scrub(flag.text).scrubbedText, "confidence": flag.confidence]
        }
        var payload: [String: Any] = [
            "docType": decoded.docType.rawValue,
            "summary": safeSummary,
            "redFlags": safeFlags,
            "deadline": decoded.deadline,
            "rawText": safeRawText,
            "outcome": NSNull(),
            "createdAt": FieldValue.serverTimestamp()
        ]
        if let parsedDeadline = CalendarHelper.parseDate(from: decoded.deadline) {
            payload["deadlineDate"] = Timestamp(date: parsedDeadline)
        }
        if let draft {
            payload["draft"] = PiiScrubber.scrub(draft).scrubbedText
        }
        _ = try? await db.collection("users").document(uid).collection("documents").addDocument(data: payload)
    }

    func deleteHistoryEntry(_ entry: HistoryEntry) async {
        guard let uid, isFirebaseConfigured else { return }
        let db = Firestore.firestore()
        try? await db.collection("users").document(uid).collection("documents").document(entry.id).delete()
    }

    func updateEntryOutcome(_ entry: HistoryEntry, outcome: String?) async {
        guard let uid, isFirebaseConfigured else { return }
        let db = Firestore.firestore()
        try? await db.collection("users").document(uid).collection("documents").document(entry.id)
            .updateData(["outcome": outcome ?? NSNull()])
    }

    // MARK: - Helpers

    // Tolerates either a saved/returned {text, confidence} object or a bare
    // string (older Firestore documents, or a model that ignores the
    // schema), mirroring web's flagText/flagConfidence leniency.
    private struct RawDecodedJson: Decodable {
        let docType: String?
        let summary: String?
        let redFlags: [RedFlag]?
        let deadline: String?
    }

    // Matches the schema enforced on the cloud fallback path below; on-device
    // Apple Foundation Models has no equivalent schema constraint, so the
    // model is more likely to wrap its answer in markdown fences or add
    // commentary — parseDecodedJson must tolerate that too.
    private static let decodeSchema = Schema.object(properties: [
        "docType": .string(),
        "summary": .string(),
        "redFlags": .array(items: .object(properties: [
            "text": .string(),
            "confidence": .string(),
        ])),
        "deadline": .string(),
    ])

    // Reads a Firestore "redFlags" field saved before this change (plain
    // string array) or after (array of {text, confidence} objects).
    private static func parseStoredRedFlags(_ raw: Any?) -> [RedFlag] {
        guard let array = raw as? [Any] else { return [] }
        return array.map { element in
            if let dict = element as? [String: Any] {
                return RedFlag(text: dict["text"] as? String ?? "", confidence: dict["confidence"] as? String ?? "high")
            }
            return RedFlag(text: element as? String ?? "", confidence: "high")
        }
    }

    private static func parseDecodedJson(_ text: String) throws -> (docType: DocType, summary: String, redFlags: [RedFlag], deadline: String) {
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
        case .snapNotice:
            return "Draft a formal written request for a fair hearing (or a plain request for clarification if no denial/reduction is at issue) addressing the specific reason given in the notice, and ask that benefits continue unchanged pending the hearing if the request is made before the effective date."
        case .wageGarnishment:
            return "Draft a formal written response disputing any inaccuracy found in the red flags, asserting any applicable exemption (e.g. the federal 25%-of-disposable-earnings cap, or exempt benefit income), and requesting documentation verifying the underlying debt."
        case .paroleProbation:
            return "Draft a formal, respectful written response acknowledging the notice, addressing any alleged violation found in the red flags factually, and requesting a hearing or clarification of the specific condition in question, referencing any deadline found."
        case .childSupport:
            return "Draft a formal written response addressing the notice -- if it concerns an income withholding order, note any factual dispute found in the red flags; if it concerns an existing order, ask about the process to request a review and adjustment given a change in circumstances."
        case .financialAidAward:
            return "Draft a formal written request to the financial aid office -- either asking for clarification on which amounts are grants, work-study, or loans if that is unclear from the red flags, or submitting an appeal if a Satisfactory Academic Progress issue or aid reduction is at issue, referencing any deadline found."
        case .jobOfferLetter:
            return "Draft a formal, professional written response to the employer -- not a dispute, since an offer letter is not adversarial -- either accepting the offer, asking a clarifying question about a term found in the red flags, or requesting a short extension to decide. Keep the tone collaborative."
        case .unknown:
            return "Draft a formal, polite response letter addressing the document, acknowledging any deadline and what the recipient intends to do next."
        }
    }
}
