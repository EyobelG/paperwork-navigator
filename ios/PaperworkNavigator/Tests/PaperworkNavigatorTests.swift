import XCTest
@testable import PaperworkNavigator

final class PaperworkNavigatorTests: XCTestCase {
    func testPiiScrubberRedactsSensitiveIdentifiers() {
        let input = "SSN 123-45-6789, email alex@example.com, phone (617) 555-0199"
        let result = PiiScrubber.scrub(input)
        XCTAssertGreaterThanOrEqual(result.count, 3)
        XCTAssertFalse(result.scrubbedText.contains("123-45-6789"))
        XCTAssertFalse(result.scrubbedText.contains("alex@example.com"))
    }

    func testRagRetrieverFiltersByDocType() {
        let hits = RagRetriever.shared.retrieve(query: "CP2000 proposed changes", topK: 3, docTypeFilter: .irsNotice)
        XCTAssertFalse(hits.isEmpty)
    }

    func testCalendarHelperParsesExplicitDeadline() {
        let date = CalendarHelper.parseDate(from: "Response due by January 12, 2027")
        XCTAssertNotNil(date)
        if let date {
            XCTAssertNotNil(CalendarHelper.googleCalendarURL(title: "Test", date: date, notes: "Notes"))
            XCTAssertNotNil(CalendarHelper.outlookCalendarURL(title: "Test", date: date, notes: "Notes"))
        }
    }

    func testLetterExporterProducesNonEmptyPDF() throws {
        let url = try XCTUnwrap(LetterExporter.exportPDF(text: "Dear Billing Department,\nPlease review invoice #1029.", title: "test_letter"))
        let data = try Data(contentsOf: url)
        XCTAssertGreaterThan(data.count, 500)
    }

    func testImageRedactionPreservesDimensions() {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 200, height: 100))
        let img = renderer.image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 200, height: 100))
        }
        let redacted = PdfExtractor.redactSensitiveRegions(in: img, sensitiveBoxes: [CGRect(x: 0.1, y: 0.4, width: 0.5, height: 0.15)])
        XCTAssertEqual(redacted.size, img.size)
    }

    func testShareSummaryURLOmitsRawText() {
        let res = DecodedResult(
            docType: .medicalBill,
            summary: "Hospital bill summary.",
            redFlags: [RedFlag(text: "Duplicate facility fee", confidence: "high")],
            deadline: "December 15, 2026",
            rawText: "SECRET_SSN_123_45_6789",
            ragMatches: [],
            telemetry: InferenceTelemetry(isLocal: true, modelName: "Apple", modeLabel: "PREFER_ON_DEVICE", latencyMs: 100)
        )
        let url = LetterExporter.shareSummaryURL(for: res)
        XCTAssertNotNil(url)
        XCTAssertFalse(url?.absoluteString.contains("SECRET_SSN") ?? true)
    }

    func testFactVerifierFlagsUngroundedAmount() {
        let ok = FactVerifier.verifyAmounts(in: ["Duplicate $340.00 facility fee"], against: "Facility Fee: $340.00")
        XCTAssertTrue(ok.isClean)
        let bad = FactVerifier.verifyAmounts(in: ["Overcharged $999.00"], against: "Facility Fee: $340.00")
        XCTAssertFalse(bad.isClean)
        XCTAssertEqual(bad.ungroundedAmounts, ["$999.00"])
    }

    func testScanQualityAgentFlagsBlankImageAsNeedsRetake() async {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 200, height: 100))
        let blank = renderer.image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 200, height: 100))
        }
        let analysis = await PdfExtractor.analyzeAndRectifyScan(blank)
        XCTAssertTrue(analysis.report.needsRetake)
    }
}
