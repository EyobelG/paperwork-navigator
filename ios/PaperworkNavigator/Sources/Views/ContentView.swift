import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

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
    @StateObject private var voiceConv = VoiceConversationService()

    @Binding var documentText: String
    @State private var isDecoding = false
    @State private var isDrafting = false
    @State private var isExplaining = false
    @State private var isAsking = false
    @State private var decoded: DecodedResult?
    @State private var draftText: String?
    @State private var draftTelemetry: InferenceTelemetry?
    @State private var draftRedactedCount: Int = 0
    @State private var explainText: String?
    @State private var explainTelemetry: InferenceTelemetry?
    @State private var askInput = ""
    @State private var askAnswer: String?
    @State private var askTelemetry: InferenceTelemetry?
    @State private var conversation: [(role: String, text: String)] = []
    @State private var scanWarningImage: UIImage?
    @State private var scanWarningReport: PdfExtractor.ScanQualityReport?
    @State private var scanWarningOcrText: String?
    @State private var scrubPii = true
    @State private var statusText = ""
    @State private var selectedMode: DecodeMode = .auto
    @State private var selectedState: String = ""
    @State private var selectedLanguage: VoiceLanguage = VoiceLanguage.all[0]
    @State private var translatedSummary: String?
    @State private var isTranslating = false

    @State private var showPdfImporter = false
    @State private var showCameraScanner = false
    @State private var selectedPhoto: PhotosPickerItem?

    // OCR correction loop (feature #1): transcribed/extracted text is shown
    // for review/edit here before it's ever decoded, instead of decoding
    // the instant text is read off a photo or PDF.
    @State private var isReviewingText = false

    // Voice input is shared by the ask-a-question field and the main
    // document editor (one VoiceConversationService instance, so only one
    // can ever be listening); this tracks which field a live session
    // belongs to, so liveTranscript/isListening UI routes to the right spot.
    private enum VoiceTarget { case ask, document }
    @State private var voiceTarget: VoiceTarget = .ask

    private static let usStates = [
        "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
        "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
        "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT",
        "VA", "WA", "WV", "WI", "WY",
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: DesignTokens.spaceL) {
                    HStack(spacing: 10) {
                        BrandMarkView(isActive: isDecoding || isDrafting || isExplaining)
                        Text("Paperwork Navigator")
                            .font(AppFont.display)
                            .foregroundStyle(DesignTokens.textPrimary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                    .padding(.top, DesignTokens.spaceS)

                    sampleChips
                    modeChips
                    if selectedMode == .tenant {
                        statePicker
                    }
                    if isReviewingText {
                        reviewBanner
                    }
                    inputSection
                    actionButtons

                    if !statusText.isEmpty || !aiService.statusMessage.isEmpty {
                        Text(statusText.isEmpty ? aiService.statusMessage : statusText)
                            .font(AppFont.caption)
                            .foregroundStyle(DesignTokens.muted)
                    }

                    if let report = scanWarningReport, let warningImage = scanWarningImage {
                        VStack(alignment: .leading, spacing: 10) {
                            Label("Scan Quality Check", systemImage: "viewfinder.trianglebadge.exclamationmark")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(DesignTokens.accentBright)
                            Text(report.guidanceMessage ?? "Image may be hard to read.")
                                .font(AppFont.caption)
                                .foregroundStyle(DesignTokens.textSecondary)
                            HStack(spacing: 8) {
                                if VNDocumentCameraViewController.isSupported {
                                    Button("Retake (Camera)") {
                                        scanWarningReport = nil
                                        scanWarningImage = nil
                                        showCameraScanner = true
                                    }
                                    .buttonStyle(.borderedProminent)
                                    .controlSize(.small)
                                    .tint(DesignTokens.accent)
                                }
                                Button("Use Cloud Multimodal") {
                                    let img = warningImage
                                    scanWarningReport = nil
                                    scanWarningImage = nil
                                    runCloudMultimodalDecode(img)
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                                if let text = scanWarningOcrText, !text.isEmpty {
                                    Button("Use Text") {
                                        scanWarningReport = nil
                                        scanWarningImage = nil
                                        documentText = text
                                        isReviewingText = true
                                        statusText = "Review the transcribed text below, then confirm to decode."
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                }
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(DesignTokens.accentSoft)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(DesignTokens.accentBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                    }

                    if isDecoding && (!aiService.streamingSummary.isEmpty || !aiService.streamingRedFlags.isEmpty) {
                        VStack(alignment: .leading, spacing: 10) {
                            Label("Streaming on-device…", systemImage: "iphone")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(DesignTokens.onDevice)
                                .symbolEffect(.pulse, isActive: isDecoding)
                            if !aiService.streamingSummary.isEmpty {
                                Text(aiService.streamingSummary)
                                    .font(AppFont.body)
                                    .foregroundStyle(DesignTokens.textPrimary)
                            }
                            if !aiService.streamingRedFlags.isEmpty {
                                ForEach(aiService.streamingRedFlags, id: \.self) { flag in
                                    Text("• \(flag)")
                                        .font(AppFont.caption)
                                        .foregroundStyle(DesignTokens.accent)
                                }
                            }
                        }
                        .padding()
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(DesignTokens.panel)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(DesignTokens.border, lineWidth: 1))
                        .transition(.opacity.combined(with: .move(edge: .bottom)))
                    } else if let decoded {
                        resultCard(decoded)
                            .transition(.opacity.combined(with: .move(edge: .bottom)))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .animation(.spring(response: 0.4, dampingFraction: 0.86), value: decoded != nil)
                .animation(.spring(response: 0.35, dampingFraction: 0.88), value: draftText != nil)
                .animation(.spring(response: 0.35, dampingFraction: 0.88), value: explainText != nil)
            }
            .scrollContentBackground(.hidden)
            .background { AmbientBackgroundView() }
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
            .sheet(isPresented: $showCameraScanner) {
                DocumentScannerView { images in
                    handleScannedPages(images)
                }
            }
            .onChange(of: aiService.pendingIncomingURL) { _, url in
                guard let url else { return }
                aiService.pendingIncomingURL = nil
                handleIncomingURL(url)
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

    private var statePicker: some View {
        HStack {
            Text("Which state? (optional, for state-specific notice-period facts)")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
            Picker("State", selection: $selectedState) {
                Text("Not sure").tag("")
                ForEach(Self.usStates, id: \.self) { s in
                    Text(s).tag(s)
                }
            }
            .pickerStyle(.menu)
            .tint(DesignTokens.accent)
        }
    }

    private var reviewBanner: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Review the text we read from your document before decoding it. Fix anything that looks off, then confirm.")
                .font(AppFont.caption)
                .foregroundStyle(DesignTokens.textSecondary)
            Button("Looks good, decode") {
                isReviewingText = false
                runDecode()
            }
            .buttonStyle(.borderedProminent)
            .tint(DesignTokens.accent)
            .disabled(documentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(DesignTokens.accentSoft)
        .overlay(RoundedRectangle(cornerRadius: DesignTokens.radiusM).stroke(DesignTokens.accentBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusM))
    }

    private var inputSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Describe the problem (type or voice)")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                if voiceConv.isListening && voiceTarget == .document {
                    Text("Listening…")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(DesignTokens.onDevice)
                }
                Button {
                    speech.stop()
                    if voiceConv.isListening && voiceTarget != .document {
                        // Another field is mid-session; drop its partial
                        // transcript rather than misrouting it here.
                        voiceConv.stopListening()
                    }
                    voiceTarget = .document
                    voiceConv.toggleListening(localeIdentifier: selectedLanguage.langCode) { spoken in
                        let trimmed = documentText.trimmingCharacters(in: .whitespacesAndNewlines)
                        documentText = trimmed.isEmpty ? spoken : trimmed + " " + spoken
                    }
                } label: {
                    Image(systemName: (voiceConv.isListening && voiceTarget == .document) ? "waveform.circle.fill" : "mic.fill")
                }
                .buttonStyle(.bordered)
                .tint((voiceConv.isListening && voiceTarget == .document) ? DesignTokens.onDevice : DesignTokens.accent)
            }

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

            if !voiceConv.errorMessage.isEmpty && voiceTarget == .document {
                Text(voiceConv.errorMessage)
                    .font(.caption)
                    .foregroundStyle(DesignTokens.danger)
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

            HStack(spacing: 8) {
                Button {
                    showPdfImporter = true
                } label: {
                    Label("Import PDF", systemImage: "doc.fill")
                        .font(.subheadline.weight(.medium))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)

                PhotosPicker(selection: $selectedPhoto, matching: .images) {
                    Label("Scan Photo", systemImage: "photo")
                        .font(.subheadline.weight(.medium))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)

                if VNDocumentCameraViewController.isSupported {
                    Button {
                        showCameraScanner = true
                    } label: {
                        Label("Camera", systemImage: "camera.viewfinder")
                            .font(.subheadline.weight(.medium))
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
    }

    @ViewBuilder
    private func resultCard(_ result: DecodedResult) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                Text("Not legal, medical, financial, or immigration advice. This is AI-generated and can be wrong — verify everything against your original document and consult a qualified professional before acting.")
                    .font(.footnote.weight(.bold))
            }
            .foregroundStyle(DesignTokens.danger)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(DesignTokens.dangerSoft)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(DesignTokens.dangerBorder, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 10))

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

            HStack(spacing: 8) {
                Text(result.docType.displayName)
                    .font(AppFont.displaySmall)
                    .foregroundStyle(DesignTokens.textPrimary)
                urgencyBadge(for: result.urgencyLevel)
            }

            Text(translatedSummary ?? result.summary)
                .font(AppFont.body)
                .foregroundStyle(DesignTokens.textSecondary)

            if !result.redFlags.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(result.redFlags, id: \.self) { flag in
                        let uncertain = flag.confidence == "medium" || flag.confidence == "low"
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(uncertain ? .red.opacity(0.5) : .red)
                                .font(.caption)
                                .padding(.top, 3)
                            Text(flag.text)
                                .font(.subheadline)
                                .foregroundStyle(uncertain ? Color(red: 1.0, green: 0.72, blue: 0.72).opacity(0.65) : Color(red: 1.0, green: 0.72, blue: 0.72))
                            if uncertain {
                                Text("uncertain")
                                    .font(.caption2)
                                    .foregroundStyle(DesignTokens.muted)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(DesignTokens.surfaceDeep)
                                    .clipShape(Capsule())
                            }
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.red.opacity(uncertain ? 0.06 : 0.12))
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
                VStack(alignment: .leading, spacing: 10) {
                    Label("Deadline: \(result.deadline)", systemImage: "calendar.badge.exclamationmark")
                        .font(AppFont.heading)
                        .foregroundStyle(DesignTokens.accentBright)
                    if let parsedDate = CalendarHelper.parseDate(from: result.deadline) {
                        HStack(spacing: 8) {
                            Button("Apple Calendar") {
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

                            if let gcalURL = CalendarHelper.googleCalendarURL(
                                title: "\(result.docType.displayName) Deadline",
                                date: parsedDate,
                                notes: result.summary
                            ) {
                                Link("Google", destination: gcalURL)
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                    .tint(DesignTokens.accent)
                            }

                            if let outlookURL = CalendarHelper.outlookCalendarURL(
                                title: "\(result.docType.displayName) Deadline",
                                date: parsedDate,
                                notes: result.summary
                            ) {
                                Link("Outlook", destination: outlookURL)
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                    .tint(DesignTokens.accent)
                            }

                            Button("Remind me") {
                                Task {
                                    do {
                                        try await CalendarHelper.scheduleDeadlineNotification(
                                            title: "\(result.docType.displayName) deadline",
                                            date: parsedDate
                                        )
                                        statusText = "Scheduled a reminder notification 3 days before the deadline."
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
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(DesignTokens.accentSoft)
                .overlay(
                    RoundedRectangle(cornerRadius: DesignTokens.radiusM)
                        .stroke(DesignTokens.accentBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusM))
            }

            HStack(spacing: 10) {
                Button {
                    speech.speak(translatedSummary ?? result.summary, languageCode: selectedLanguage.langCode)
                } label: {
                    Label(speech.isSpeaking ? "Stop" : "Listen", systemImage: speech.isSpeaking ? "stop.fill" : "speaker.wave.2.fill")
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(isTranslating)

                Picker("Language", selection: $selectedLanguage) {
                    ForEach(VoiceLanguage.all) { lang in
                        Text(lang.name).tag(lang)
                    }
                }
                .pickerStyle(.menu)
                .controlSize(.small)
                .tint(DesignTokens.accent)
                .onChange(of: selectedLanguage) { _, newLang in
                    runTranslation(result.summary, to: newLang)
                }

                if isTranslating {
                    ProgressView().controlSize(.small)
                }

                if let shareURL = LetterExporter.shareSummaryURL(for: result) {
                    ShareLink(item: shareURL) {
                        Label("Share Link", systemImage: "link")
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }

                if let printURL = LetterExporter.exportPDF(
                    text: printableSummaryText(for: result),
                    title: "\(result.docType.rawValue)_summary"
                ) {
                    ShareLink(item: printURL) {
                        Label("Print Summary", systemImage: "printer")
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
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

                    Text(.init(explainText))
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
                        if draftRedactedCount > 0 {
                            telemetryPill(
                                text: "Masked \(draftRedactedCount) PII locally",
                                isLocal: true
                            )
                        }
                        if let draftTelemetry {
                            telemetryPill(
                                text: "\(draftTelemetry.modelName) · \(draftTelemetry.latencyMs)ms",
                                isLocal: false
                            )
                        }
                    }

                    Text(.init(draftText))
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

                        if let pdfURL = LetterExporter.exportPDF(text: draftText, title: "\(result.docType.rawValue)_letter") {
                            ShareLink(item: pdfURL) {
                                Label("PDF", systemImage: "doc.richtext")
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }

                        if let mailURL = LetterExporter.mailtoURL(
                            subject: "Response regarding \(result.docType.displayName)",
                            body: draftText
                        ) {
                            Link(destination: mailURL) {
                                Label("Email", systemImage: "envelope")
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                }
            }

            Divider()

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Ask a question (type or voice)")
                        .font(.subheadline.weight(.semibold))
                    Spacer()
                    if voiceConv.isListening && voiceTarget == .ask {
                        Text("Listening…")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(DesignTokens.onDevice)
                    }
                }
                HStack(spacing: 8) {
                    TextField("Ask about a fee, deadline, or next step…", text: $askInput)
                        .textFieldStyle(.roundedBorder)
                    Button {
                        speech.stop()
                        if voiceConv.isListening && voiceTarget != .ask {
                            voiceConv.stopListening()
                        }
                        voiceTarget = .ask
                        voiceConv.toggleListening(localeIdentifier: selectedLanguage.langCode) { spoken in
                            askInput = spoken
                            runAsk(result, speakReply: true)
                        }
                    } label: {
                        Image(systemName: (voiceConv.isListening && voiceTarget == .ask) ? "waveform.circle.fill" : "mic.fill")
                    }
                    .buttonStyle(.bordered)
                    .tint((voiceConv.isListening && voiceTarget == .ask) ? DesignTokens.onDevice : DesignTokens.accent)
                    Button {
                        runAsk(result, speakReply: false)
                    } label: {
                        if isAsking {
                            ProgressView().controlSize(.small)
                        } else {
                            Text("Ask")
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(DesignTokens.accent)
                    .disabled(isAsking || askInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .onChange(of: voiceConv.liveTranscript) { _, newText in
                    if voiceConv.isListening && !newText.isEmpty && voiceTarget == .ask {
                        askInput = newText
                    }
                }

                if !voiceConv.errorMessage.isEmpty && voiceTarget == .ask {
                    Text(voiceConv.errorMessage)
                        .font(.caption)
                        .foregroundStyle(DesignTokens.danger)
                }

                if !conversation.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        if let askTelemetry {
                            telemetryPill(
                                text: "\(askTelemetry.modelName) · \(askTelemetry.latencyMs)ms",
                                isLocal: false
                            )
                        }
                        ForEach(Array(conversation.enumerated()), id: \.offset) { _, turn in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(turn.role)
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(turn.role == "You" ? DesignTokens.accentBright : DesignTokens.onDevice)
                                Text(.init(turn.text))
                                    .font(.callout)
                                    .textSelection(.enabled)
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color(.tertiarySystemBackground))
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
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

    private func urgencyBadge(for level: DecodedResult.UrgencyLevel) -> some View {
        let tint: Color = switch level {
        case .urgent: DesignTokens.danger
        case .soon: DesignTokens.accent
        case .routine: DesignTokens.onDevice
        }
        return Text(level.label)
            .font(AppFont.caption)
            .foregroundStyle(tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(tint.opacity(0.15))
            .overlay(Capsule().stroke(tint.opacity(0.4), lineWidth: 1))
            .clipShape(Capsule())
    }

    // Printable/exportable summary (web's "Print summary" via browser print
    // CSS has no iOS equivalent -- this reuses LetterExporter.exportPDF,
    // the same generic PDF path already used for drafted letters).
    private func printableSummaryText(for result: DecodedResult) -> String {
        var lines: [String] = [result.docType.displayName, "", "SUMMARY", result.summary]

        if !result.redFlags.isEmpty {
            lines.append("")
            lines.append("RED FLAGS")
            lines.append(contentsOf: result.redFlags.map { "• \($0.text)" })
        }

        if !result.deadline.isEmpty {
            lines.append("")
            lines.append("DEADLINE")
            lines.append(result.deadline)
        }

        lines.append("")
        lines.append("Not legal, medical, financial, or immigration advice — AI-generated, verify against your original document.")
        return lines.joined(separator: "\n")
    }

    private func runDecode() {
        let trimmed = documentText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        isDecoding = true
        isReviewingText = false
        draftText = nil
        draftRedactedCount = 0
        explainText = nil
        askAnswer = nil
        askInput = ""
        conversation = []
        translatedSummary = nil
        selectedLanguage = VoiceLanguage.all[0]
        statusText = "Running on-device BM25 RAG + hybrid decode…"

        Task {
            defer { isDecoding = false }
            do {
                let res = try await aiService.decodeDocument(rawText: trimmed, mode: selectedMode, state: selectedState.isEmpty ? nil : selectedState)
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
                draftRedactedCount = output.redactedCount
                statusText = output.redactedCount > 0
                    ? "Draft ready. Masked \(output.redactedCount) identifier(s) locally before sending."
                    : "Draft ready via \(output.telemetry.modelName)."
            } catch {
                statusText = "Draft failed: \(error.localizedDescription)"
            }
        }
    }

    private func runAsk(_ result: DecodedResult, speakReply: Bool = false) {
        let q = askInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        let prior = conversation
        conversation.append((role: "You", text: q))
        askInput = ""
        isAsking = true
        statusText = scrubPii ? "Scrubbing PII locally before answering…" : "Answering from document…"

        Task {
            defer { isAsking = false }
            do {
                let output = try await aiService.askQuestion(
                    rawText: result.rawText,
                    decoded: result,
                    question: q,
                    conversationHistory: prior,
                    state: selectedState.isEmpty ? nil : selectedState,
                    scrubPii: scrubPii
                )
                askAnswer = output.text
                askTelemetry = output.telemetry
                conversation.append((role: "Navigator", text: output.text))
                if speakReply {
                    speech.speak(output.text, languageCode: selectedLanguage.langCode)
                }
                statusText = output.redactedCount > 0
                    ? "Answered. Masked \(output.redactedCount) identifier(s) locally before sending."
                    : "Answered via \(output.telemetry.modelName)."
            } catch {
                statusText = "Ask failed: \(error.localizedDescription)"
            }
        }
    }

    private func handlePdfImport(_ result: Result<[URL], Error>) {
        guard case .success(let urls) = result, let url = urls.first else { return }
        statusText = "Extracting PDF text locally via PDFKit…"
        isDecoding = true
        Task {
            defer { isDecoding = false }
            do {
                let text = try await PdfExtractor.extractText(from: url)
                documentText = text
                isReviewingText = true
                statusText = "Review the extracted text below, then confirm to decode."
            } catch {
                statusText = error.localizedDescription
            }
        }
    }

    private func handlePhotoSelection(_ item: PhotosPickerItem) {
        statusText = "Checking scan borders & running Vision OCR…"
        scanWarningReport = nil
        scanWarningImage = nil
        isDecoding = true
        Task {
            defer { isDecoding = false }
            do {
                guard let data = try await item.loadTransferable(type: Data.self),
                      let image = UIImage(data: data) else { return }
                let analysis = await PdfExtractor.analyzeAndRectifyScan(image)
                if analysis.report.needsRetake {
                    scanWarningImage = analysis.image
                    scanWarningReport = analysis.report
                    scanWarningOcrText = analysis.ocr?.text
                    statusText = analysis.report.guidanceMessage ?? "Low scan quality detected."
                    return
                }
                if let ocrText = analysis.ocr?.text, !ocrText.isEmpty {
                    // OCR correction loop (feature #1): show the Vision OCR
                    // text for review/edit before ever calling decode, instead
                    // of decoding the instant text is read off the photo.
                    documentText = ocrText
                    isReviewingText = true
                    statusText = "Review the transcribed text below, then confirm to decode."
                } else {
                    // No OCR text to review -- fall back to the combined
                    // cloud multimodal transcribe+decode call.
                    let outcome = try await aiService.decodeImageWithConfidence(image: analysis.image, mode: selectedMode)
                    documentText = outcome.extractedText
                    decoded = outcome.result
                    statusText = "Decoded via cloud multimodal fallback."
                }
            } catch {
                statusText = "Could not read photo: \(error.localizedDescription)"
            }
        }
    }

    private func runCloudMultimodalDecode(_ image: UIImage) {
        statusText = "Redacting PII regions & transcribing via cloud multimodal…"
        isDecoding = true
        Task {
            defer { isDecoding = false }
            do {
                let text = try await aiService.transcribeImageCloud(image: image)
                documentText = text
                isReviewingText = true
                statusText = "Review the transcribed text below, then confirm to decode."
            } catch {
                statusText = "Could not read image: \(error.localizedDescription)"
            }
        }
    }

    private func handleIncomingURL(_ url: URL) {
        statusText = "Opening shared document…"
        Task {
            let didAccess = url.startAccessingSecurityScopedResource()
            defer { if didAccess { url.stopAccessingSecurityScopedResource() } }
            do {
                if url.pathExtension.lowercased() == "pdf" {
                    isDecoding = true
                    defer { isDecoding = false }
                    let text = try await PdfExtractor.extractText(from: url)
                    documentText = text
                    isReviewingText = true
                    statusText = "Review the extracted text below, then confirm to decode."
                } else if let data = try? Data(contentsOf: url), let image = UIImage(data: data) {
                    isDecoding = true
                    defer { isDecoding = false }
                    let text = try await aiService.transcribeImageCloud(image: image)
                    documentText = text
                    isReviewingText = true
                    statusText = "Review the transcribed text below, then confirm to decode."
                }
            } catch {
                statusText = "Could not open shared file: \(error.localizedDescription)"
            }
        }
    }

    private func runTranslation(_ summary: String, to language: VoiceLanguage) {
        speech.stop()
        if language.langCode == "en-US" {
            translatedSummary = nil
            return
        }
        isTranslating = true
        statusText = "Translating summary to \(language.name)…"
        Task {
            defer { isTranslating = false }
            do {
                let outcome = try await aiService.translateText(summary, to: language)
                translatedSummary = outcome.text
                statusText = outcome.isLocal
                    ? "Translated on-device to \(language.name)."
                    : "Translated via Firebase AI Logic to \(language.name)."
            } catch {
                statusText = "Translation failed: \(error.localizedDescription)"
            }
        }
    }

    private func handleScannedPages(_ images: [UIImage]) {
        guard !images.isEmpty else { return }
        statusText = "Running on-device Apple Vision OCR on \(images.count) scanned page(s)…"
        Task {
            do {
                var pageTexts: [String] = []
                for image in images {
                    if let text = try? await PdfExtractor.recognizeText(in: image), !text.isEmpty {
                        pageTexts.append(text)
                    }
                }
                let combined = pageTexts.joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
                guard !combined.isEmpty else {
                    throw PdfExtractor.ExtractError.noTextFound
                }
                documentText = combined
                runDecode()
            } catch {
                statusText = "Could not read scan: \(error.localizedDescription)"
            }
        }
    }
}

// MARK: - History Tab

private struct HistoryView: View {
    @EnvironmentObject private var aiService: HybridAIService
    @State private var search = ""
    @State private var isCompareMode = false
    @State private var selectedIds: Set<String> = []
    @State private var compareMismatch: String?
    @State private var comparePair: (HistoryEntry, HistoryEntry)?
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
            VStack(spacing: 0) {
                accountSection
                    .padding(.horizontal)
                    .padding(.top, 8)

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
                                if isCompareMode {
                                    toggleSelection(entry)
                                } else {
                                    onLoadText(entry.rawText.isEmpty ? entry.summary : entry.rawText)
                                }
                            } label: {
                                HStack(alignment: .top, spacing: 10) {
                                    if isCompareMode {
                                        Image(systemName: selectedIds.contains(entry.id) ? "checkmark.circle.fill" : "circle")
                                            .foregroundStyle(selectedIds.contains(entry.id) ? DesignTokens.accent : Color.secondary)
                                            .padding(.top, 2)
                                    }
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

                            if !isCompareMode {
                            HStack(spacing: 8) {
                                Button(entry.outcome == "worked" ? "✓ Worked" : "This worked") {
                                    Task { await aiService.updateEntryOutcome(entry, outcome: entry.outcome == "worked" ? nil : "worked") }
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                                .tint(entry.outcome == "worked" ? .green : nil)

                                Button(entry.outcome == "did_not_work" ? "✓ Didn't work" : "Didn't work") {
                                    Task { await aiService.updateEntryOutcome(entry, outcome: entry.outcome == "did_not_work" ? nil : "did_not_work") }
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                                .tint(entry.outcome == "did_not_work" ? .red : nil)

                                if let deadlineDate = entry.deadlineDate, deadlineDate > Date() {
                                    Button("Remind me") {
                                        Task {
                                            try? await CalendarHelper.scheduleDeadlineNotification(
                                                title: "\(entry.docType.displayName) deadline",
                                                date: deadlineDate
                                            )
                                        }
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                    .tint(DesignTokens.accent)
                                }
                            }
                            }
                        }
                    }
                }
                }
            }
            .navigationTitle("History")
            .searchable(text: $search, prompt: "Search decoded documents")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button(isCompareMode ? "Cancel" : "Compare") {
                        isCompareMode.toggle()
                        if !isCompareMode { selectedIds.removeAll() }
                    }
                }
                if isCompareMode {
                    ToolbarItem(placement: .navigationBarTrailing) {
                        Button("Compare (\(selectedIds.count)/2)") {
                            attemptCompare()
                        }
                        .disabled(selectedIds.count != 2)
                    }
                }
            }
            .alert("Can't compare", isPresented: Binding(
                get: { compareMismatch != nil },
                set: { if !$0 { compareMismatch = nil } }
            )) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(compareMismatch ?? "")
            }
            .sheet(isPresented: Binding(
                get: { comparePair != nil },
                set: { if !$0 { comparePair = nil } }
            )) {
                if let pair = comparePair {
                    CompareResultView(entryA: pair.0, entryB: pair.1)
                }
            }
        }
    }

    private func toggleSelection(_ entry: HistoryEntry) {
        if selectedIds.contains(entry.id) {
            selectedIds.remove(entry.id)
        } else if selectedIds.count < 2 {
            selectedIds.insert(entry.id)
        }
    }

    private func attemptCompare() {
        let selected = aiService.history.filter { selectedIds.contains($0.id) }
        guard selected.count == 2 else { return }
        let a = selected[0]
        let b = selected[1]
        guard a.docType == b.docType else {
            compareMismatch = "These two documents are different types (\(a.docType.displayName) vs. \(b.docType.displayName)). Pick two of the same type to compare."
            return
        }
        comparePair = (a, b)
    }

    @ViewBuilder
    private var accountSection: some View {
        if aiService.isAnonymous {
            AccountSignInCard()
        } else {
            HStack(spacing: 10) {
                Circle()
                    .fill(DesignTokens.onDevice)
                    .frame(width: 8, height: 8)
                Text("Signed in as \(aiService.userEmail ?? "your account")")
                    .font(AppFont.body)
                    .foregroundStyle(DesignTokens.textSecondary)
                Spacer()
                SignOutButton()
            }
            .padding(12)
            .background(DesignTokens.panel)
            .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusM))
        }
    }
}

// MARK: - Compare two saved documents of the same docType

private struct CompareResultView: View {
    @EnvironmentObject private var aiService: HybridAIService
    @Environment(\.dismiss) private var dismiss
    let entryA: HistoryEntry
    let entryB: HistoryEntry

    @State private var isLoading = true
    @State private var discrepancies: [String] = []
    @State private var note = ""
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView("Comparing documents…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let errorMessage {
                    ContentUnavailableView(
                        "Could Not Compare",
                        systemImage: "exclamationmark.triangle",
                        description: Text(errorMessage)
                    )
                } else {
                    List {
                        if !note.isEmpty {
                            Section {
                                Text(note)
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        Section(discrepancies.isEmpty ? "No discrepancies found" : "Discrepancies") {
                            ForEach(discrepancies, id: \.self) { item in
                                HStack(alignment: .top, spacing: 8) {
                                    Text("•")
                                    Text(item)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Compare \(entryA.docType.displayName)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .task {
            await runCompare()
        }
    }

    private func runCompare() async {
        isLoading = true
        errorMessage = nil
        do {
            let result = try await aiService.compareDocuments(entryA: entryA, entryB: entryB)
            discrepancies = result.discrepancies
            note = result.note
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }
}

// MARK: - Account sign-in (optional; mirrors web's historyPage.js account card)

private struct SignOutButton: View {
    @EnvironmentObject private var aiService: HybridAIService
    @State private var isWorking = false

    var body: some View {
        Button {
            isWorking = true
            Task {
                defer { isWorking = false }
                try? await aiService.signOutToAnonymous()
            }
        } label: {
            if isWorking {
                ProgressView().controlSize(.small)
            } else {
                Text("Sign out")
            }
        }
        .buttonStyle(.bordered)
        .controlSize(.small)
        .disabled(isWorking)
    }
}

private struct AccountSignInCard: View {
    @EnvironmentObject private var aiService: HybridAIService
    @State private var mode: Mode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var isWorking = false
    @State private var statusText = ""
    @State private var isError = false
    @State private var didSucceed = false

    private enum Mode: String, CaseIterable {
        case signIn = "Sign in"
        case signUp = "Sign up"
    }

    private var isEmailValid: Bool {
        email.contains("@") && email.contains(".") && email.count >= 5
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Sign in to sync your history across web and iOS — optional, you can keep using this anonymously.")
                .font(AppFont.caption)
                .foregroundStyle(DesignTokens.muted)

            Picker("", selection: $mode) {
                ForEach(Mode.allCases, id: \.self) { m in
                    Text(m.rawValue).tag(m)
                }
            }
            .pickerStyle(.segmented)
            .onChange(of: mode) { _, _ in
                statusText = ""
            }

            TextField("Email", text: $email)
                .textFieldStyle(.roundedBorder)
                .textContentType(.username)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()

            SecureField("Password", text: $password)
                .textFieldStyle(.roundedBorder)
                .textContentType(mode == .signUp ? .newPassword : .password)

            Button {
                submit()
            } label: {
                HStack {
                    if isWorking {
                        ProgressView().controlSize(.small)
                    } else if didSucceed {
                        Image(systemName: "checkmark")
                    }
                    Text(didSucceed ? "Signed in" : (isWorking ? "\(mode.rawValue)…" : mode.rawValue))
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .disabled(isWorking || email.isEmpty || password.isEmpty)

            Button("Forgot password?") {
                forgotPassword()
            }
            .font(AppFont.caption)
            .buttonStyle(.plain)
            .foregroundStyle(DesignTokens.accent)

            if !statusText.isEmpty {
                Text(statusText)
                    .font(AppFont.caption)
                    .foregroundStyle(isError ? DesignTokens.danger : DesignTokens.onDevice)
            }
        }
        .padding(12)
        .background(DesignTokens.panel)
        .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusM))
    }

    private func submit() {
        guard isEmailValid else {
            statusText = "Enter a valid email address."
            isError = true
            return
        }
        guard password.count >= 6 else {
            statusText = "Password must be at least 6 characters."
            isError = true
            return
        }
        isWorking = true
        statusText = ""
        isError = false
        Task {
            do {
                if mode == .signUp {
                    try await aiService.signUp(email: email, password: password)
                } else {
                    try await aiService.signIn(email: email, password: password)
                }
                isWorking = false
                didSucceed = true
                statusText = "Signed in — syncing your history…"
                isError = false
                // aiService's auth listener updates isAnonymous/userEmail and
                // re-subscribes history; this card is replaced by the
                // signed-in view once that happens.
            } catch {
                isWorking = false
                didSucceed = false
                statusText = error.localizedDescription
                isError = true
            }
        }
    }

    private func forgotPassword() {
        guard isEmailValid else {
            statusText = "Type your email above first, then tap \"Forgot password?\" again."
            isError = true
            return
        }
        Task {
            do {
                try await aiService.resetPassword(email: email)
                statusText = "Password reset email sent to \(email)."
                isError = false
            } catch {
                statusText = error.localizedDescription
                isError = true
            }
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
                        Text("Only when you request a formal letter does gemini-3.5-flash-lite run, gated by Remote Config and scrubbed by our local PII redactor first.")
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

                Section("Privacy & Terms") {
                    NavigationLink("Privacy & Terms") {
                        PrivacyTermsView()
                    }
                    Text("Not legal, medical, tax, or immigration advice. Always verify deadlines against your original notice.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }

                Section("About & Contact") {
                    Text("Built by Eyobel Gebre for Google & Firebase's #BuildHybridAI 2026 hackathon to help people decode high-stakes notices without giving up privacy by default.")
                        .font(.subheadline)
                    if let mailURL = URL(string: "mailto:eyobelassefa@gmail.com") {
                        Link("Email: eyobelassefa@gmail.com", destination: mailURL)
                    }
                    if let repoURL = URL(string: "https://github.com/EyobelG/paperwork-navigator") {
                        Link("GitHub Repository", destination: repoURL)
                    }
                    HStack(spacing: 6) {
                        Text("Eyobel Gebre")
                            .font(.custom("Snell Roundhand", size: 17))
                            .foregroundStyle(DesignTokens.accentBright)
                        Text("© 2026 · Open source under the Apache License.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("How It Works")
        }
    }
}

private struct PrivacyTermsView: View {
    var body: some View {
        List {
            Section {
                Text("What happens to your data, where it goes, and how long it stays.")
                    .font(.subheadline)
                Text("Last updated: November 2026")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Section("What's stored, and where") {
                Text("When you decode a document, the summary, red flags, deadline, document type, and any drafted letter are saved to Cloud Firestore. Before anything is written to Cloud Firestore or sent to cloud fallback, PiiScrubber masks SSNs, EINs, emails, phone numbers, and account IDs on-device, and sensitive ID regions on scanned images are automatically redacted before multimodal cloud fallback.")
                    .font(.subheadline)
                Text("We do not collect your name, email, or sign-up details. Your history is scoped to an anonymous session ID created by Firebase Anonymous Auth and stored in the iOS Keychain. Reinstalling the app or resetting simulator/device Keychain storage creates a new session with no access to previous history.")
                    .font(.subheadline)
                Text("Records remain in Cloud Firestore until you delete them in the History tab or until the hackathon demo database is reset. Third-party services that handle data are Google Cloud / Firebase (for Cloud Firestore hosting, Anonymous Auth, and app infrastructure) and the Google Gemini API (for cloud inference).")
                    .font(.subheadline)
            }

            Section("What actually leaves your device") {
                Text("The decode step prefers to run on-device using Apple Foundation Models, and BM25 reference retrieval (RAG), PDFKit extraction, and Vision OCR always run 100% locally. When Apple Foundation Models is unavailable or fails, decoding falls back to the Google Gemini API via Firebase AI Logic.")
                    .font(.subheadline)
                Text("Drafting formal response letters and generating deeper cloud explanations are cloud-only features and only run when you explicitly request them (with optional local PII scrubbing enabled by default).")
                    .font(.subheadline)
            }

            Section("Your controls") {
                Text("You can delete any entry from the History tab at any time. Deletions take effect immediately. We do not sell, rent, or use your document contents for anything other than displaying your history back to you.")
                    .font(.subheadline)
            }

            Section("This is a hackathon project") {
                Text("Paperwork Navigator was built for Google and Firebase's #BuildHybridAI 2026 hackathon. It is a demo, not a production service with enterprise security guarantees or SOC 2 compliance. Avoid pasting sensitive personal information (such as full account numbers or Social Security numbers) and use redacted or sample text whenever possible.")
                    .font(.subheadline)
            }

            Section("Terms of use") {
                Text("Paperwork Navigator is not a law firm, accounting firm, medical provider, immigration consultancy, or financial advisor. Nothing it generates (summaries, red flags, or drafted letters) is legal, financial, medical, or immigration advice. Always verify everything against your original document.")
                    .font(.subheadline)
                HStack(spacing: 6) {
                    Text("Eyobel Gebre")
                        .font(.custom("Snell Roundhand", size: 17))
                        .foregroundStyle(DesignTokens.accentBright)
                    Text("© 2026 · Open source under the Apache License.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Privacy & Terms")
    }
}

private struct BrandMarkView: View {
    var isActive: Bool = false
    @State private var pulse = false

    var body: some View {
        Canvas { context, size in
            let sx = size.width / 24.0
            let sy = size.height / 24.0

            var top = Path()
            top.move(to: CGPoint(x: 3.5 * sx, y: 6.5 * sy))
            for (x, y) in [(6.0, 5.0), (8.0, 7.5), (10.5, 4.5), (13.0, 7.0), (15.5, 5.0), (18.0, 6.5), (20.5, 6.0)] {
                top.addLine(to: CGPoint(x: x * sx, y: y * sy))
            }
            context.stroke(
                top,
                with: .color(DesignTokens.accent.opacity(0.55)),
                style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round)
            )

            var mid = Path()
            mid.move(to: CGPoint(x: 3.5 * sx, y: 12.0 * sy))
            for (x, y) in [(7.0, 11.0), (11.0, 12.5), (14.5, 11.0), (18.0, 12.0), (20.5, 11.5)] {
                mid.addLine(to: CGPoint(x: x * sx, y: y * sy))
            }
            context.stroke(
                mid,
                with: .color(DesignTokens.accent.opacity(0.8)),
                style: StrokeStyle(lineWidth: 1.6, lineCap: .round, lineJoin: .round)
            )

            var bottom = Path()
            bottom.move(to: CGPoint(x: 3.5 * sx, y: 17.5 * sy))
            bottom.addLine(to: CGPoint(x: 20.5 * sx, y: 17.5 * sy))
            context.stroke(
                bottom,
                with: .color(DesignTokens.accentBright),
                style: StrokeStyle(lineWidth: 2.25, lineCap: .round)
            )
        }
        .frame(width: 22, height: 22)
        .padding(7)
        .background(DesignTokens.accentSoft)
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(DesignTokens.accentBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 9))
        .scaleEffect(isActive && pulse ? 1.07 : 1.0)
        .opacity(isActive && pulse ? 0.8 : 1.0)
        .animation(
            isActive ? .easeInOut(duration: 0.75).repeatForever(autoreverses: true) : .easeOut(duration: 0.2),
            value: pulse
        )
        .onChange(of: isActive) { _, active in
            pulse = active
        }
    }
}

private struct AmbientBackgroundView: View {
    @State private var drift = false

    var body: some View {
        ZStack {
            DesignTokens.bg.ignoresSafeArea()
            RadialGradient(
                colors: [DesignTokens.accent.opacity(0.14), .clear],
                center: .center,
                startRadius: 10,
                endRadius: 260
            )
            .frame(width: 480, height: 480)
            .offset(x: drift ? 70 : -70, y: drift ? -120 : -40)
            .blur(radius: 30)

            RadialGradient(
                colors: [DesignTokens.onDevice.opacity(0.08), .clear],
                center: .center,
                startRadius: 10,
                endRadius: 220
            )
            .frame(width: 400, height: 400)
            .offset(x: drift ? -80 : 60, y: drift ? 180 : 100)
            .blur(radius: 35)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .onAppear {
            withAnimation(.easeInOut(duration: 9).repeatForever(autoreverses: true)) {
                drift = true
            }
        }
    }
}
