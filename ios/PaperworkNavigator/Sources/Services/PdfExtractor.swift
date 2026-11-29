import CoreImage
import Foundation
import ImageIO
import PDFKit
import UIKit
import Vision

enum PdfExtractor {
    enum ExtractError: LocalizedError {
        case unreadableFile
        case noTextFound

        var errorDescription: String? {
            switch self {
            case .unreadableFile: return "Could not open this PDF file."
            case .noTextFound: return "No readable text found in this document."
            }
        }
    }

    /// Extracts text locally using PDFKit; if the PDF is scanned/image-only,
    /// renders pages and runs on-device Vision OCR automatically.
    static func extractText(from url: URL) async throws -> String {
        let didAccess = url.startAccessingSecurityScopedResource()
        defer { if didAccess { url.stopAccessingSecurityScopedResource() } }

        guard let doc = PDFDocument(url: url) else {
            throw ExtractError.unreadableFile
        }

        var pages: [String] = []
        for i in 0..<doc.pageCount {
            if let page = doc.page(at: i), let text = page.string?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                pages.append(text)
            }
        }

        if !pages.isEmpty {
            return pages.joined(separator: "\n\n")
        }

        // Scanned PDF fallback: render up to first 3 pages and run on-device Vision OCR.
        var ocrPages: [String] = []
        for i in 0..<min(doc.pageCount, 3) {
            guard let page = doc.page(at: i) else { continue }
            let bounds = page.bounds(for: .mediaBox)
            let scale: CGFloat = 2.0
            let size = CGSize(width: bounds.width * scale, height: bounds.height * scale)
            let renderer = UIGraphicsImageRenderer(size: size)
            let image = renderer.image { ctx in
                UIColor.white.setFill()
                ctx.fill(CGRect(origin: .zero, size: size))
                ctx.cgContext.translateBy(x: 0, y: size.height)
                ctx.cgContext.scaleBy(x: scale, y: -scale)
                page.draw(with: .mediaBox, to: ctx.cgContext)
            }
            if let text = try? await recognizeText(in: image), !text.isEmpty {
                ocrPages.append(text)
            }
        }

        let combined = ocrPages.joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !combined.isEmpty else { throw ExtractError.noTextFound }
        return combined
    }

    struct OcrResult: Sendable {
        let text: String
        let averageConfidence: Float
        let observationCount: Int
        let sensitiveBoxes: [CGRect]
    }

    struct ScanQualityReport: Sendable {
        let hasDetectedBorders: Bool
        let bordersClipped: Bool
        let ocrConfidence: Float
        let observationCount: Int
        let needsRetake: Bool
        let guidanceMessage: String?
    }

    /// Runs on-device Apple Vision OCR on an image, preserving camera orientation
    /// and grouping multi-column / table cells by horizontal row.
    static func recognizeText(in image: UIImage) async throws -> String {
        try await recognizeTextWithConfidence(in: image).text
    }

    /// Runs on-device Apple Vision OCR and returns both formatted text and
    /// mean recognition confidence so callers can route low-confidence scans.
    static func recognizeTextWithConfidence(in image: UIImage) async throws -> OcrResult {
        guard let cgImage = image.cgImage else { throw ExtractError.noTextFound }
        let orientation = cgImageOrientation(for: image.imageOrientation)
        return try await withCheckedThrowingContinuation { continuation in
            let request = VNRecognizeTextRequest { req, error in
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                let observations = req.results as? [VNRecognizedTextObservation] ?? []
                let formatted = formatObservationsByRow(observations)
                if formatted.isEmpty {
                    continuation.resume(throwing: ExtractError.noTextFound)
                } else {
                    let confidences = observations.compactMap { $0.topCandidates(1).first?.confidence }
                    let avg = confidences.isEmpty ? 0 : confidences.reduce(0, +) / Float(confidences.count)
                    let sensitiveBoxes: [CGRect] = observations.compactMap { obs in
                        guard let line = obs.topCandidates(1).first?.string,
                              PiiScrubber.scrub(line).count > 0 else { return nil }
                        return obs.boundingBox
                    }
                    continuation.resume(returning: OcrResult(
                        text: formatted,
                        averageConfidence: avg,
                        observationCount: observations.count,
                        sensitiveBoxes: sensitiveBoxes
                    ))
                }
            }
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = true

            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:])
            do {
                try handler.perform([request])
            } catch {
                continuation.resume(throwing: error)
            }
        }
    }

    private static func formatObservationsByRow(_ observations: [VNRecognizedTextObservation]) -> String {
        struct BoxedLine {
            let text: String
            let box: CGRect
        }

        let items: [BoxedLine] = observations.compactMap { obs in
            guard let text = obs.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.isEmpty else { return nil }
            return BoxedLine(text: text, box: obs.boundingBox)
        }
        guard !items.isEmpty else { return "" }

        // Vision boundingBox uses bottom-left origin, so higher midY is higher on the page.
        let sortedTopToBottom = items.sorted { $0.box.midY > $1.box.midY }
        var rows: [[BoxedLine]] = []

        for item in sortedTopToBottom {
            let rowTolerance = max(0.012, item.box.height * 0.55)
            if var lastRow = rows.last,
               let anchor = lastRow.first,
               abs(anchor.box.midY - item.box.midY) <= rowTolerance {
                lastRow.append(item)
                rows[rows.count - 1] = lastRow
            } else {
                rows.append([item])
            }
        }

        return rows
            .map { row in
                row.sorted { $0.box.minX < $1.box.minX }
                    .map(\.text)
                    .joined(separator: " | ")
            }
            .joined(separator: "\n")
    }

    /// Masks detected SSN/EIN/sensitive-ID bounding boxes on a UIImage before
    /// any multimodal cloud fallback leaves the device.
    static func redactSensitiveRegions(in image: UIImage, sensitiveBoxes: [CGRect]) -> UIImage {
        guard !sensitiveBoxes.isEmpty else { return image }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = image.scale
        let size = image.size
        let renderer = UIGraphicsImageRenderer(size: size, format: format)
        return renderer.image { ctx in
            image.draw(in: CGRect(origin: .zero, size: size))
            UIColor(white: 0.06, alpha: 0.98).setFill()
            for box in sensitiveBoxes {
                // Vision boundingBox uses bottom-left origin; UIKit uses top-left origin.
                let rect = CGRect(
                    x: box.minX * size.width,
                    y: (1.0 - box.maxY) * size.height,
                    width: box.width * size.width,
                    height: box.height * size.height
                ).insetBy(dx: -4, dy: -3)
                ctx.fill(rect)
            }
        }
    }

    /// Scan Quality & Border Agent: detects document corners via Vision,
    /// checks for clipped edges, applies perspective correction when clean
    /// borders are found, and scores OCR readability.
    static func analyzeAndRectifyScan(_ image: UIImage) async -> (image: UIImage, ocr: OcrResult?, report: ScanQualityReport) {
        var workingImage = image
        var hasBorders = false
        var clipped = false

        if let cgImage = image.cgImage {
            let orientation = cgImageOrientation(for: image.imageOrientation)
            let rectRequest = VNDetectRectanglesRequest()
            rectRequest.maximumObservations = 1
            rectRequest.minimumAspectRatio = 0.4
            rectRequest.minimumConfidence = 0.6

            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:])
            if (try? handler.perform([rectRequest])) != nil,
               let rect = rectRequest.results?.first {
                hasBorders = true
                let pts = [rect.topLeft, rect.topRight, rect.bottomLeft, rect.bottomRight]
                clipped = pts.contains { $0.x < 0.015 || $0.x > 0.985 || $0.y < 0.015 || $0.y > 0.985 }

                if !clipped, let rectified = perspectiveCorrect(image: image, observation: rect) {
                    workingImage = rectified
                }
            }
        }

        let ocr = try? await recognizeTextWithConfidence(in: workingImage)
        let confidence = ocr?.averageConfidence ?? 0
        let count = ocr?.observationCount ?? 0

        var guidance: String?
        var needsRetake = false
        if ocr == nil || count == 0 {
            needsRetake = true
            guidance = "No readable text found. Try brighter lighting or hold the camera steady."
        } else if clipped {
            needsRetake = true
            guidance = "Document borders look cut off at the edge. Step back slightly so all 4 corners fit."
        } else if confidence < 0.65 {
            needsRetake = true
            let pct = Int(confidence * 100)
            guidance = "Text looks blurry (\(pct)% confidence). Retake in brighter light or use Cloud Multimodal."
        }

        let report = ScanQualityReport(
            hasDetectedBorders: hasBorders,
            bordersClipped: clipped,
            ocrConfidence: confidence,
            observationCount: count,
            needsRetake: needsRetake,
            guidanceMessage: guidance
        )
        return (workingImage, ocr, report)
    }

    private static func perspectiveCorrect(image: UIImage, observation: VNRectangleObservation) -> UIImage? {
        guard let ciImage = CIImage(image: image) else { return nil }
        let w = ciImage.extent.width
        let h = ciImage.extent.height
        let filter = CIFilter(name: "CIPerspectiveCorrection")
        filter?.setValue(ciImage, forKey: kCIInputImageKey)
        filter?.setValue(CIVector(x: observation.topLeft.x * w, y: observation.topLeft.y * h), forKey: "inputTopLeft")
        filter?.setValue(CIVector(x: observation.topRight.x * w, y: observation.topRight.y * h), forKey: "inputTopRight")
        filter?.setValue(CIVector(x: observation.bottomLeft.x * w, y: observation.bottomLeft.y * h), forKey: "inputBottomLeft")
        filter?.setValue(CIVector(x: observation.bottomRight.x * w, y: observation.bottomRight.y * h), forKey: "inputBottomRight")
        guard let output = filter?.outputImage else { return nil }
        let context = CIContext()
        guard let cgOut = context.createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cgOut)
    }

    private static func cgImageOrientation(for uiOrientation: UIImage.Orientation) -> CGImagePropertyOrientation {
        switch uiOrientation {
        case .up: return .up
        case .down: return .down
        case .left: return .left
        case .right: return .right
        case .upMirrored: return .upMirrored
        case .downMirrored: return .downMirrored
        case .leftMirrored: return .leftMirrored
        case .rightMirrored: return .rightMirrored
        @unknown default: return .up
        }
    }
}
