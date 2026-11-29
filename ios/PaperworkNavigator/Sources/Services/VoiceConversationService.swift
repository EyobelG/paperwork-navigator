import AVFoundation
import Foundation
import Speech

@MainActor
final class VoiceConversationService: ObservableObject {
    @Published var isListening = false
    @Published var liveTranscript = ""
    @Published var errorMessage = ""

    private let audioEngine = AVAudioEngine()
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?

    func toggleListening(localeIdentifier: String = "en-US", onFinalTranscript: @escaping (String) -> Void) {
        if isListening {
            let captured = liveTranscript.trimmingCharacters(in: .whitespacesAndNewlines)
            stopListening()
            if !captured.isEmpty {
                onFinalTranscript(captured)
            }
            return
        }
        Task {
            await startListening(localeIdentifier: localeIdentifier)
        }
    }

    func startListening(localeIdentifier: String = "en-US") async {
        errorMessage = ""
        let speechAuth = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { status in
                continuation.resume(returning: status)
            }
        }
        guard speechAuth == .authorized else {
            errorMessage = "Speech recognition permission is required for voice questions."
            return
        }

        let micGranted = await AVAudioApplication.requestRecordPermission()
        guard micGranted else {
            errorMessage = "Microphone permission is required for voice questions."
            return
        }

        stopListening()

        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeIdentifier)),
              recognizer.isAvailable else {
            errorMessage = "Speech recognizer unavailable right now."
            return
        }

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .duckOthers])
            try session.setActive(true, options: .notifyOthersOnDeactivation)

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            self.recognitionRequest = request

            let inputNode = audioEngine.inputNode
            let recordingFormat = inputNode.outputFormat(forBus: 0)
            inputNode.removeTap(onBus: 0)
            inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { [weak request] buffer, _ in
                request?.append(buffer)
            }

            audioEngine.prepare()
            try audioEngine.start()
            isListening = true
            liveTranscript = ""

            recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
                let text = result?.bestTranscription.formattedString
                let isFinal = result?.isFinal ?? false
                let hasError = error != nil
                Task { @MainActor in
                    guard let self else { return }
                    if let text {
                        self.liveTranscript = text
                    }
                    if hasError || isFinal {
                        self.stopListening()
                    }
                }
            }
        } catch {
            errorMessage = "Could not start voice input: \(error.localizedDescription)"
            stopListening()
        }
    }

    func stopListening() {
        if audioEngine.isRunning {
            audioEngine.stop()
            audioEngine.inputNode.removeTap(onBus: 0)
        }
        recognitionRequest?.endAudio()
        recognitionRequest = nil
        recognitionTask?.cancel()
        recognitionTask = nil
        isListening = false
    }
}
