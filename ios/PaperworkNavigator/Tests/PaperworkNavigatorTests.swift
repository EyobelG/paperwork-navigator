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
}
