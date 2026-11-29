import './style.css'
import { ensureSignedIn } from './firebase.js'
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

ensureSignedIn()
  .then((user) => {
    state.uid = user.uid
    startRouter(app)
    maybeShowOnboarding()
  })
  .catch((err) => {
    app.innerHTML = `<main class="shell"><p class="status">Sign-in failed: ${err.message}</p></main>`
  })
