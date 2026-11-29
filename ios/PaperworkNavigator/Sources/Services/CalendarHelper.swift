import EventKit
import Foundation
import UserNotifications

enum CalendarHelper {
    // Proactive deadline alerts (feature #6, iOS): a local notification needs
    // no backend, unlike web which has no push-capable service worker here.
    // Fires at 7, 3, and 1 day(s) before the deadline -- one reminder alone
    // means no second chance if it's missed (phone off, notification dismissed
    // without reading); offsets already past at scheduling time are skipped.
    private static let reminderOffsetDays = [7, 3, 1]

    static func scheduleDeadlineNotification(title: String, date: Date) async throws {
        let center = UNUserNotificationCenter.current()
        let granted = try await center.requestAuthorization(options: [.alert, .sound])
        guard granted else {
            throw NSError(domain: "CalendarHelper", code: 2, userInfo: [NSLocalizedDescriptionKey: "Notification permission was denied."])
        }

        var scheduledAny = false
        for offset in reminderOffsetDays {
            guard let fireDate = Calendar.current.date(byAdding: .day, value: -offset, to: date), fireDate > Date() else { continue }

            let content = UNMutableNotificationContent()
            content.title = "Paperwork Navigator"
            content.body = "Reminder: \(title) in \(offset) day\(offset == 1 ? "" : "s")"
            content.sound = .default

            let triggerComponents = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: fireDate)
            let trigger = UNCalendarNotificationTrigger(dateMatching: triggerComponents, repeats: false)
            let request = UNNotificationRequest(identifier: "deadline-\(title)-\(date.timeIntervalSince1970)-\(offset)d", content: content, trigger: trigger)
            try await center.add(request)
            scheduledAny = true
        }

        guard scheduledAny else {
            throw NSError(domain: "CalendarHelper", code: 3, userInfo: [NSLocalizedDescriptionKey: "This deadline is too soon (or past) to schedule any reminder."])
        }
    }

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

    static func googleCalendarURL(title: String, date: Date, notes: String) -> URL? {
        let cal = Calendar.current
        let nextDay = cal.date(byAdding: .day, value: 1, to: date) ?? date
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyyMMdd"
        let dates = "\(fmt.string(from: date))/\(fmt.string(from: nextDay))"

        var components = URLComponents(string: "https://calendar.google.com/calendar/render")
        components?.queryItems = [
            URLQueryItem(name: "action", value: "TEMPLATE"),
            URLQueryItem(name: "text", value: title),
            URLQueryItem(name: "dates", value: dates),
            URLQueryItem(name: "details", value: notes)
        ]
        return components?.url
    }

    static func outlookCalendarURL(title: String, date: Date, notes: String) -> URL? {
        let cal = Calendar.current
        let nextDay = cal.date(byAdding: .day, value: 1, to: date) ?? date
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"

        var components = URLComponents(string: "https://outlook.live.com/calendar/0/deeplink/compose")
        components?.queryItems = [
            URLQueryItem(name: "subject", value: title),
            URLQueryItem(name: "startdt", value: fmt.string(from: date)),
            URLQueryItem(name: "enddt", value: fmt.string(from: nextDay)),
            URLQueryItem(name: "allday", value: "true"),
            URLQueryItem(name: "body", value: notes)
        ]
        return components?.url
    }
}
