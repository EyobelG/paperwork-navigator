import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ContentView: View {
    @State private var selectedTab = 0
    @State private var documentText = ""

    var body: some View {
        TabView(selection: $selectedTab) {
            DecodeView(documentText: $documentText)
                .tabItem {
                    Label("Decode", systemImage: "doc.text.magnifyingglass")
                }
                .tag(0)

            HistoryView(onLoadText: { text in
                documentText = text
                selectedTab = 0
            })
            .tabItem {
                Label("History", systemImage: "clock.arrow.circlepath")
            }
            .tag(1)

            HowItWorksView()
                .tabItem {
                    Label("How It Works", systemImage: "questionmark.circle")
                }
                .tag(2)
        }
        .preferredColorScheme(.dark)
        .tint(DesignTokens.accent)
    }
}

// MARK: - Decode Tab

private struct DecodeView: View {
    @EnvironmentObject private var aiService: HybridAIService
    @StateObject private var speech = SpeechService()

    @Binding var documentText: String
    @State private var isDecoding = false
    @State private var isDrafting = false
    @State private var isExplaining = false
    @State private var decoded: DecodedResult?
    @State private var draftText: String?
    @State private var draftTelemetry: InferenceTelemetry?
    @State private var explainText: String?
    @State private var explainTelemetry: InferenceTelemetry?
    @State private var scrubPii = true
    @State private var statusText = ""
    @State private var selectedMode: DecodeMode = .auto

    @State private var showPdfImporter = false
    @State private var selectedPhoto: PhotosPickerItem?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: DesignTokens.spaceL) {
                    Text("Paperwork Navigator")
                        .font(AppFont.display)
                        .foregroundStyle(DesignTokens.textPrimary)
                        .padding(.top, DesignTokens.spaceS)

                    sampleChips
                    modeChips
                    inputSection
                    actionButtons

                    if !statusText.isEmpty || !aiService.statusMessage.isEmpty {
                        Text(statusText.isEmpty ? aiService.statusMessage : statusText)
                            .font(AppFont.caption)
                            .foregroundStyle(DesignTokens.muted)
                    }

                    if let decoded {
                        resultCard(decoded)
                    }
                }
                .padding()
            }
            .background(DesignTokens.bg)
            .navigationBarTitleDisplayMode(.inline)
            .fileImporter(
                isPresented: $showPdfImporter,
                allowedContentTypes: [.pdf],
                allowsMultipleSelection: false
            ) { result in
                handlePdfImport(result)
            }
            .onChange(of: selectedPhoto) { _, item in
                guard let item else { return }
                handlePhotoSelection(item)
            }
        }
    }

    private var sampleChips: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Try a sample")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(SampleDocuments.all) { sample in
                        Button(sample.label) {
                            documentText = sample.text
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }
                }
            }
        }
    }

    private var modeChips: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Explain this as")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(DecodeMode.allCases) { mode in
                        Button(mode.label) {
                            selectedMode = mode
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .tint(mode == selectedMode ? DesignTokens.accent : nil)
                    }
                }
            }
        }
    }

    private var inputSection: some View {
        ZStack(alignment: .topLeading) {
            TextEditor(text: $documentText)
                .scrollContentBackground(.hidden)
                .foregroundStyle(DesignTokens.textPrimary)
                .frame(minHeight: 150)
                .padding(8)
                .background(DesignTokens.surfaceDeep)
                .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusM))
                .overlay(
                    RoundedRectangle(cornerRadius: DesignTokens.radiusM)
                        .stroke(DesignTokens.border, lineWidth: 1)
                )

            if documentText.isEmpty {
                Text("Paste a medical bill, USCIS notice, debt letter, eviction notice, or IRS notice…")
                    .font(.callout)
                    .foregroundStyle(.tertiary)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 16)
                    .allowsHitTesting(false)
            }
        }
    }

    private var actionButtons: some View {
        VStack(spacing: 10) {
            Button {
                runDecode()
            } label: {
                HStack {
                    if isDecoding {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        Image(systemName: "doc.text.magnifyingglass")
                    }
                    Text(isDecoding ? "Decoding…" : "Decode instantly (on-device first)")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(isDecoding || documentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

            HStack(spacing: 10) {
                Button {
                    showPdfImporter = true
                } label: {
                    Label("Import PDF", systemImage: "doc.fill")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)

                PhotosPicker(selection: $selectedPhoto, matching: .images) {
                    Label("Scan Photo", systemImage: "photo")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
            }
        }
    }

    @ViewBuilder
    private func resultCard(_ result: DecodedResult) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            // Live Hybrid Telemetry Pills
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    telemetryPill(
                        text: "\(result.telemetry.isLocal ? "On-Device" : "Cloud Fallback"): \(result.telemetry.modelName)",
                        isLocal: result.telemetry.isLocal
                    )
                    telemetryPill(
                        text: "\(result.telemetry.latencyMs)ms · \(result.telemetry.modeLabel)",
                        isLocal: nil
                    )
                    telemetryPill(
                        text: "On-Device RAG: \(result.ragMatches.count) facts",
                        isLocal: nil
                    )
                }
            }

            Text(result.docType.displayName)
                .font(AppFont.displaySmall)
                .foregroundStyle(DesignTokens.textPrimary)

            Text(result.summary)
                .font(AppFont.body)
                .foregroundStyle(DesignTokens.textSecondary)

            if !result.redFlags.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(result.redFlags, id: \.self) { flag in
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(.red)
                                .font(.caption)
                                .padding(.top, 3)
                            Text(flag)
                                .font(.subheadline)
                                .foregroundStyle(Color(red: 1.0, green: 0.72, blue: 0.72))
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.red.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
            }

            if !result.ragMatches.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("GROUNDED IN ON-DEVICE REFERENCE FACTS")
                        .font(AppFont.mono)
                        .foregroundStyle(DesignTokens.muted)
                    ForEach(result.ragMatches) { fact in
                        Text("\(fact.id)\(fact.title.map { " · \($0)" } ?? "")")
                            .font(AppFont.mono)
                            .foregroundStyle(DesignTokens.textSecondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(DesignTokens.surfaceDeep)
                            .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusS))
                    }
                }
            }

            if !result.deadline.isEmpty {
                HStack {
                    Label("Deadline: \(result.deadline)", systemImage: "calendar.badge.exclamationmark")
                        .font(AppFont.heading)
                        .foregroundStyle(DesignTokens.accentBright)
                    Spacer()
                    if let parsedDate = CalendarHelper.parseDate(from: result.deadline) {
                        Button("Add to Calendar") {
                            Task {
                                do {
                                    try await CalendarHelper.addDeadlineEvent(
                                        title: "\(result.docType.displayName) Deadline",
                                        date: parsedDate,
                                        notes: result.summary
                                    )
                                    statusText = "Added deadline reminder to Calendar (with 3-day alert)."
                                } catch {
                                    statusText = error.localizedDescription
                                }
                            }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .tint(DesignTokens.accent)
                    }
                }
                .padding(12)
                .background(DesignTokens.accentSoft)
                .overlay(
                    RoundedRectangle(cornerRadius: DesignTokens.radiusM)
                        .stroke(DesignTokens.accentBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusM))
            }

            HStack {
                Button {
                    speech.speak(result.summary)
                } label: {
                    Label(speech.isSpeaking ? "Stop" : "Listen", systemImage: speech.isSpeaking ? "stop.fill" : "speaker.wave.2.fill")
                }
                .buttonStyle(.bordered)
            }

            Divider()

            Toggle(isOn: $scrubPii) {
                Text("Auto-redact SSNs, emails, phones & account IDs on-device before cloud drafting")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Button {
                runExplain(result)
            } label: {
                HStack {
                    if isExplaining {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "text.magnifyingglass")
                    }
                    Text(isExplaining ? "Explaining in cloud…" : "Explain this deeper (cloud opt-in)")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(isExplaining)

            if let explainText {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("Full Breakdown")
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                        if let explainTelemetry {
                            telemetryPill(
                                text: "\(explainTelemetry.modelName) · \(explainTelemetry.latencyMs)ms",
                                isLocal: false
                            )
                        }
                    }

                    Text(explainText)
                        .font(.callout)
                        .textSelection(.enabled)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(.tertiarySystemBackground))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }

            Button {
                runDraft(result)
            } label: {
                HStack {
                    if isDrafting {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "envelope.badge.shield.half.filled")
                    }
                    Text(isDrafting ? "Drafting in cloud…" : "Draft response letter (cloud opt-in)")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(isDrafting)

            if let draftText {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("Drafted Letter")
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                        if let draftTelemetry {
                            telemetryPill(
                                text: "\(draftTelemetry.modelName) · \(draftTelemetry.latencyMs)ms",
                                isLocal: false
                            )
                        }
                    }

                    Text(draftText)
                        .font(.callout)
                        .textSelection(.enabled)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(.tertiarySystemBackground))
                        .clipShape(RoundedRectangle(cornerRadius: 12))

                    HStack {
                        Button {
                            UIPasteboard.general.string = draftText
                            statusText = "Copied drafted letter."
                        } label: {
                            Label("Copy", systemImage: "doc.on.doc")
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)

                        ShareLink(item: draftText) {
                            Label("Share", systemImage: "square.and.arrow.up")
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }
                }
            }
        }
        .padding(16)
        .background(DesignTokens.panel)
        .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusL))
        .overlay(
            RoundedRectangle(cornerRadius: DesignTokens.radiusL)
                .stroke(DesignTokens.border, lineWidth: 1)
        )
    }

    // Signature detail: a live readout of exactly where inference ran and
    // how long it took -- most hackathon submissions don't expose this, and
    // it's honest, substantive information, so it gets real visual care
    // instead of a generic Capsule chip.
    private func telemetryPill(text: String, isLocal: Bool?) -> some View {
        let tint: Color = switch isLocal {
        case true: DesignTokens.onDevice
        case false: DesignTokens.accentBright
        case nil: DesignTokens.muted
        }
        return HStack(spacing: 5) {
            Circle()
                .fill(tint)
                .frame(width: 5, height: 5)
            Text(text)
                .font(AppFont.mono)
                .foregroundStyle(tint)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(tint.opacity(0.12))
        .overlay(Capsule().stroke(tint.opacity(0.3), lineWidth: 1))
        .clipShape(Capsule())
    }

    private func runDecode() {
        let trimmed = documentText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        isDecoding = true
        draftText = nil
        explainText = nil
        statusText = "Running on-device BM25 RAG + hybrid decode…"

        Task {
            defer { isDecoding = false }
            do {
                let res = try await aiService.decodeDocument(rawText: trimmed, mode: selectedMode)
                decoded = res
                statusText = res.telemetry.isLocal
                    ? "Decoded on-device via Apple Foundation Models."
                    : "Decoded via Firebase AI Logic cloud fallback."
            } catch {
                statusText = "Decode failed: \(error.localizedDescription)"
            }
        }
    }

    private func runExplain(_ result: DecodedResult) {
        isExplaining = true
        statusText = scrubPii ? "Scrubbing PII locally before cloud explanation…" : "Getting a deeper explanation from the cloud…"

        Task {
            defer { isExplaining = false }
            do {
                let output = try await aiService.explainDeeper(rawText: result.rawText, decoded: result, scrubPii: scrubPii)
                explainText = output.text
                explainTelemetry = output.telemetry
                statusText = output.redactedCount > 0
                    ? "Full breakdown ready. Masked \(output.redactedCount) identifier(s) locally before sending."
                    : "Full breakdown ready via \(output.telemetry.modelName)."
            } catch {
                statusText = "Explain failed: \(error.localizedDescription)"
            }
        }
    }

    private func runDraft(_ result: DecodedResult) {
        isDrafting = true
        statusText = scrubPii ? "Scrubbing PII locally before cloud drafting…" : "Drafting response in cloud…"

        Task {
            defer { isDrafting = false }
            do {
                let output = try await aiService.draftResponse(rawText: result.rawText, decoded: result, scrubPii: scrubPii)
                draftText = output.text
                draftTelemetry = output.telemetry
                statusText = output.redactedCount > 0
                    ? "Draft ready. Masked \(output.redactedCount) identifier(s) locally before sending."
                    : "Draft ready via \(output.telemetry.modelName)."
            } catch {
                statusText = "Draft failed: \(error.localizedDescription)"
            }
        }
    }

    private func handlePdfImport(_ result: Result<[URL], Error>) {
        guard case .success(let urls) = result, let url = urls.first else { return }
        statusText = "Extracting PDF text locally via PDFKit…"
        Task {
            do {
                let text = try await PdfExtractor.extractText(from: url)
                documentText = text
                runDecode()
            } catch {
                statusText = error.localizedDescription
            }
        }
    }

    private func handlePhotoSelection(_ item: PhotosPickerItem) {
        statusText = "Running on-device Apple Vision OCR…"
        Task {
            do {
                guard let data = try await item.loadTransferable(type: Data.self),
                      let image = UIImage(data: data) else { return }
                let text = try await PdfExtractor.recognizeText(in: image)
                documentText = text
                runDecode()
            } catch {
                statusText = "Could not read photo: \(error.localizedDescription)"
            }
        }
    }
}

// MARK: - History Tab

private struct HistoryView: View {
    @EnvironmentObject private var aiService: HybridAIService
    @State private var search = ""
    let onLoadText: (String) -> Void

    private var filtered: [HistoryEntry] {
        guard !search.trimmingCharacters(in: .whitespaces).isEmpty else { return aiService.history }
        let q = search.lowercased()
        return aiService.history.filter {
            $0.summary.lowercased().contains(q) || $0.docType.displayName.lowercased().contains(q)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if filtered.isEmpty {
                    ContentUnavailableView(
                        "No Saved Documents",
                        systemImage: "doc.text",
                        description: Text("Decoded documents appear here, synced privately to your anonymous session.")
                    )
                } else {
                    List {
                        ForEach(filtered) { entry in
                            Button {
                                onLoadText(entry.rawText.isEmpty ? entry.summary : entry.rawText)
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(entry.docType.displayName)
                                        .font(.headline)
                                    Text(entry.summary)
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(3)
                                    if !entry.deadline.isEmpty {
                                        Text("Deadline: \(entry.deadline)")
                                            .font(.caption.weight(.medium))
                                            .foregroundStyle(.cyan)
                                    }
                                }
                                .padding(.vertical, 4)
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    Task { await aiService.deleteHistoryEntry(entry) }
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("History")
            .searchable(text: $search, prompt: "Search decoded documents")
        }
    }
}

// MARK: - How It Works Tab

private struct HowItWorksView: View {
    @State private var ragQuery = "CP2000 proposed changes 30 days"

    private var hits: [RagFact] {
        RagRetriever.shared.retrieve(query: ragQuery, topK: 3)
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Hybrid Architecture") {
                    VStack(alignment: .leading, spacing: 6) {
                        Label("Step 1 · On-Device First (PREFER_ON_DEVICE)", systemImage: "iphone")
                            .font(.headline)
                        Text("Uses Apple Foundation Models on-device when available, with automatic Firebase AI Logic fallback to gemini-3.5-flash-lite. PDFKit & Vision OCR run 100% locally.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Label("Step 2 · Opt-In Cloud Draft (ONLY_IN_CLOUD)", systemImage: "cloud")
                            .font(.headline)
                        Text("Only when you request a formal letter does gemini-3.8-flash run—gated by Remote Config and scrubbed by our local PII redactor first.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }

                Section("Live On-Device BM25 RAG Explorer") {
                    TextField("Try: J3490, I-797, FDCPA, CP2000, eviction…", text: $ragQuery)
                        .textFieldStyle(.roundedBorder)

                    ForEach(hits) { fact in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(fact.text)
                                .font(.subheadline)
                            Text("\(fact.id) · \(fact.source)")
                                .font(.caption2.monospaced())
                                .foregroundStyle(.cyan)
                        }
                        .padding(.vertical, 4)
                    }
                }

                Section("Privacy & Disclaimer") {
                    Text("Not legal, medical, tax, or immigration advice. Always verify deadlines against your original notice.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("How It Works")
        }
    }
}
