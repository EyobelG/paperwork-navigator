import EventKit
import Foundation

enum CalendarHelper {
    static func parseDate(from text: String) -> Date? {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.date.rawValue) else {
            return nil
        }
        let range = NSRange(text.startIndex..., in: text)
        return detector.firstMatch(in: text, options: [], range: range)?.date
    }

    static func addDeadlineEvent(title: String, date: Date, notes: String) async throws {
        let store = EKEventStore()
        let granted = try await store.requestFullAccessToEvents()
        guard granted else {
            throw NSError(domain: "CalendarHelper", code: 1, userInfo: [NSLocalizedDescriptionKey: "Calendar access was denied."])
        }

        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = date
        event.endDate = Calendar.current.date(byAdding: .hour, value: 1, to: date) ?? date
        event.isAllDay = true
        event.notes = notes
        event.calendar = store.defaultCalendarForNewEvents
        // 3-day-before reminder
        event.addAlarm(EKAlarm(relativeOffset: -3 * 24 * 60 * 60))
        try store.save(event, span: .thisEvent)
    }
}
