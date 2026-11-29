const FLAG = 'pn_onboarded'

export function maybeShowOnboarding() {
  if (localStorage.getItem(FLAG)) return

  const overlay = document.createElement('div')
  overlay.className = 'onboarding-overlay'
  overlay.innerHTML = `
    <div class="onboarding-modal" role="dialog" aria-modal="true" aria-labelledby="onboardingTitle">
      <span class="eyebrow">Before you start</span>
      <h2 id="onboardingTitle">Your documents stay on your device by default</h2>
      <p>Decoding runs locally in your browser — nothing is sent anywhere. The only time anything leaves your device is if you explicitly ask for a drafted response letter, which uses a cloud model for that one step.</p>
      <p>Your decoded history is private to this browser session and visible only to you.</p>
      <button id="onboardingDismiss" class="primary" type="button">Got it</button>
    </div>
  `
  document.body.appendChild(overlay)

  document.getElementById('onboardingDismiss').addEventListener('click', () => {
    localStorage.setItem(FLAG, '1')
    overlay.remove()
  })
}
