import AppIntents
import Foundation

struct DecodeDocumentIntent: AppIntent {
    static let title: LocalizedStringResource = "Decode Official Document"
    static let description = IntentDescription("Summarizes a medical bill, immigration notice, debt letter, eviction notice, or IRS notice in plain English.")
    static let openAppWhenRun = false

    @Parameter(title: "Document Text")
    var documentText: String

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let trimmed = documentText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return .result(value: "", dialog: "Provide document text to decode.")
        }

        let service = HybridAIService()
        let decoded = try await service.decodeDocument(rawText: trimmed)
        let deadlinePart = decoded.deadline.isEmpty ? "" : " Deadline: \(decoded.deadline)."
        let summaryLine = "\(decoded.docType.displayName): \(decoded.summary)\(deadlinePart)"
        return .result(value: summaryLine, dialog: IntentDialog(stringLiteral: summaryLine))
    }
}

struct PaperworkShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: DecodeDocumentIntent(),
            phrases: [
                "Decode a document with \(.applicationName)",
                "Check a notice with \(.applicationName)"
            ],
            shortTitle: "Decode Document",
            systemImageName: "doc.text.magnifyingglass"
        )
    }
}
