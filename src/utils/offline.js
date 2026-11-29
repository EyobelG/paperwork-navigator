/**
 * Immediately invokes `onChange(!navigator.onLine)`, subscribes to window
 * `online` and `offline` events, and returns an unsubscribe function.
 */
export function watchOfflineStatus(onChange) {
  const notify = () => onChange(!navigator.onLine);
  notify();

  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);

  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}
