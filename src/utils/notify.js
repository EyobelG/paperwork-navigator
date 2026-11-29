// Foreground-only deadline reminder (feature #6, web side). There is no
// backend/push server in this project, so true background notifications
// aren't achievable here without new infra disproportionate to this feature
// — this only shows a Notification while the tab is open, near a deadline.
const REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000 // 3 days, matching the .ics VALARM convention
const shownForKey = new Set()

export async function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  const result = await Notification.requestPermission()
  return result === 'granted'
}

export function maybeShowDeadlineReminder(entry) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  if (!entry?.deadlineDate) return

  const deadline = entry.deadlineDate instanceof Date ? entry.deadlineDate : new Date(entry.deadlineDate)
  const msUntil = deadline.getTime() - Date.now()
  if (msUntil < 0 || msUntil > REMINDER_WINDOW_MS) return

  const key = `${entry.id || entry.deadline}:${deadline.toDateString()}`
  if (shownForKey.has(key)) return
  shownForKey.add(key)

  new Notification('Paperwork Navigator — upcoming deadline', {
    body: entry.summary ? entry.summary.slice(0, 120) : `Deadline: ${entry.deadline}`,
  })
}
