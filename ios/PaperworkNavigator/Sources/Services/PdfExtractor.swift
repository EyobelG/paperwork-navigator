import Foundation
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

    /// Runs on-device Apple Vision OCR on an image.
    static func recognizeText(in image: UIImage) async throws -> String {
        guard let cgImage = image.cgImage else { throw ExtractError.noTextFound }
        return try await withCheckedThrowingContinuation { continuation in
            let request = VNRecognizeTextRequest { req, error in
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                let observations = req.results as? [VNRecognizedTextObservation] ?? []
                let lines = observations.compactMap { $0.topCandidates(1).first?.string }
                continuation.resume(returning: lines.joined(separator: "\n"))
            }
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = true

            let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
            do {
                try handler.perform([request])
            } catch {
                continuation.resume(throwing: error)
            }
        }
    }
}
