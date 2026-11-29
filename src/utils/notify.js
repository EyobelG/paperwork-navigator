// Foreground/background-tab deadline reminder (feature #6, web side). There
// is no backend/push server in this project, so true background notification
// (while the browser process itself is fully closed) isn't achievable here
// without new infra disproportionate to this feature. What this upgrades:
// showNotification() via a service worker is a real OS-level notification
// (survives in the notification center, works from a backgrounded tab) --
// a step up from `new Notification()`, which some browsers suppress outright
// once a tab loses focus. The service worker never wakes on its own; it only
// exists so the page (while open) can call registration.showNotification().
// Multiple reminder points, not just one -- a single reminder means no
// second chance if it's missed (tab closed, notification dismissed unread).
const REMINDER_OFFSET_DAYS = [1, 3, 7]
const DAY_MS = 24 * 60 * 60 * 1000
const shownForKey = new Set()

export async function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return false
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('/sw.js')
    } catch (err) {
      console.warn('Service worker registration failed, falling back to plain Notification:', err)
    }
  }
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  const result = await Notification.requestPermission()
  return result === 'granted'
}

// Smallest-sufficient offset: the tightest window already entered. As the
// deadline approaches, daysUntil keeps shrinking, so this naturally steps
// through 1d -> 3d -> 7d thresholds, each a distinct key firing exactly once.
// Pure function, exported for testing without browser globals.
export function reminderOffsetForDaysUntil(daysUntil) {
  if (daysUntil < 0) return undefined
  return REMINDER_OFFSET_DAYS.find((d) => daysUntil <= d)
}

export async function maybeShowDeadlineReminder(entry) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  if (!entry?.deadlineDate) return

  const deadline = entry.deadlineDate instanceof Date ? entry.deadlineDate : new Date(entry.deadlineDate)
  const msUntil = deadline.getTime() - Date.now()
  const daysUntil = msUntil / DAY_MS
  const offset = reminderOffsetForDaysUntil(daysUntil)
  if (offset === undefined) return

  const key = `${entry.id || entry.deadline}:${offset}d`
  if (shownForKey.has(key)) return
  shownForKey.add(key)

  const daysLeft = Math.max(0, Math.ceil(daysUntil))
  const title = `Paperwork Navigator — ${daysLeft} day${daysLeft === 1 ? '' : 's'} until deadline`
  const options = { body: entry.summary ? entry.summary.slice(0, 120) : `Deadline: ${entry.deadline}` }

  const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.ready.catch(() => null) : null
  if (registration) {
    registration.showNotification(title, options)
  } else {
    new Notification(title, options)
  }
}
