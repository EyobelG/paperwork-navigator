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
                    continuation.resume(returning: OcrResult(
                        text: formatted,
                        averageConfidence: avg,
                        observationCount: observations.count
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
