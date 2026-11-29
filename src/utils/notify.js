// Foreground/background-tab deadline reminder (feature #6, web side). There
// is no backend/push server in this project, so true background notification
// (while the browser process itself is fully closed) isn't achievable here
// without new infra disproportionate to this feature. What this upgrades:
// showNotification() via a service worker is a real OS-level notification
// (survives in the notification center, works from a backgrounded tab) --
// a step up from `new Notification()`, which some browsers suppress outright
// once a tab loses focus. The service worker never wakes on its own; it only
// exists so the page (while open) can call registration.showNotification().
const REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000 // 3 days, matching the .ics VALARM convention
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

export async function maybeShowDeadlineReminder(entry) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  if (!entry?.deadlineDate) return

  const deadline = entry.deadlineDate instanceof Date ? entry.deadlineDate : new Date(entry.deadlineDate)
  const msUntil = deadline.getTime() - Date.now()
  if (msUntil < 0 || msUntil > REMINDER_WINDOW_MS) return

  const key = `${entry.id || entry.deadline}:${deadline.toDateString()}`
  if (shownForKey.has(key)) return
  shownForKey.add(key)

  const title = 'Paperwork Navigator — upcoming deadline'
  const options = { body: entry.summary ? entry.summary.slice(0, 120) : `Deadline: ${entry.deadline}` }

  const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.ready.catch(() => null) : null
  if (registration) {
    registration.showNotification(title, options)
  } else {
    new Notification(title, options)
  }
}
