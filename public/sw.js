// Minimal service worker: its only job is to let the page show real OS-level
// notifications via registration.showNotification() instead of `new
// Notification()`, which some browsers suppress for backgrounded tabs. This
// does NOT add background/closed-browser push -- there is no backend in this
// project to send a push message, so this worker never wakes up on its own.
self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
