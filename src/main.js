import './style.css'
import { ensureSignedIn, watchAuthState } from './firebase.js'
import { registerRoute, startRouter } from './router.js'
import { state } from './state.js'
import { renderHome } from './views/home.js'
import { renderHowItWorks } from './views/howItWorks.js'
import { renderHistoryPage } from './views/historyPage.js'
import { renderLegalPage } from './views/legalPage.js'
import { renderSharedPage } from './views/sharedPage.js'
import { maybeShowOnboarding } from './onboarding.js'

registerRoute('/', renderHome)
registerRoute('/how-it-works', renderHowItWorks)
registerRoute('/history', renderHistoryPage)
registerRoute('/legal', renderLegalPage)
registerRoute('/shared', renderSharedPage)

const app = document.querySelector('#app')

let started = false

ensureSignedIn().catch((err) => {
  app.innerHTML = `<main class="shell"><p class="status">Sign-in failed: ${err.message}</p></main>`
})

// Fires on the initial anonymous sign-in and again on every later sign-in/
// sign-out (e.g. a tester signing into a real account to sync history
// across devices) -- keeps `state` current without requiring a reload.
watchAuthState((user) => {
  if (!user) return
  state.uid = user.uid
  state.isAnonymous = user.isAnonymous
  state.email = user.email || null

  if (!started) {
    started = true
    startRouter(app)
    maybeShowOnboarding()
  } else {
    window.dispatchEvent(new CustomEvent('pn:auth-changed'))
  }
})
