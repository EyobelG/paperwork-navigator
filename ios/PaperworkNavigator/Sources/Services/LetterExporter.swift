import Foundation
import UIKit

enum LetterExporter {
    static func exportPDF(text: String, title: String = "Response_Letter") -> URL? {
        let pageRect = CGRect(x: 0, y: 0, width: 612, height: 792) // US Letter
        let margin: CGFloat = 54
        let printableRect = pageRect.insetBy(dx: margin, dy: margin)

        let renderer = UIGraphicsPDFRenderer(bounds: pageRect)
        let data = renderer.pdfData { context in
            context.beginPage()
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineSpacing = 4

            let attributes: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 11.5),
                .foregroundColor: UIColor.black,
                .paragraphStyle: paragraph
            ]
            let attributed = NSAttributedString(string: text, attributes: attributes)
            attributed.draw(in: printableRect)
        }

        let safeName = title.replacingOccurrences(of: "[^A-Za-z0-9_-]", with: "_", options: .regularExpression)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(safeName).pdf")
        do {
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }

    static func mailtoURL(subject: String, body: String) -> URL? {
        var components = URLComponents()
        components.scheme = "mailto"
        components.queryItems = [
            URLQueryItem(name: "subject", value: subject),
            URLQueryItem(name: "body", value: body)
        ]
        return components.url
    }

    /// Generates a shareable web summary URL matching `src/utils/shareLink.js`
    /// (`#/shared?d=...`), deliberately excluding `rawText`.
    static func shareSummaryURL(for decoded: DecodedResult) -> URL? {
        struct SharePayload: Encodable {
            let docType: String
            let summary: String
            let redFlags: [String]
            let deadline: String
        }
        let payload = SharePayload(
            docType: decoded.docType.rawValue,
            summary: decoded.summary,
            redFlags: decoded.redFlags.map(\.text),
            deadline: decoded.deadline
        )
        guard let data = try? JSONEncoder().encode(payload) else { return nil }
        let b64url = data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return URL(string: "https://paperwork-navigator-hack.web.app/#/shared?d=\(b64url)")
    }
}
