const FLAG = 'pn_onboarded'

export function maybeShowOnboarding() {
  if (localStorage.getItem(FLAG)) return

  const overlay = document.createElement('div')
  overlay.className = 'onboarding-overlay'
  overlay.innerHTML = `
    <div class="onboarding-modal" role="dialog" aria-modal="true" aria-labelledby="onboardingTitle">
      <div class="onboarding-header">
        <span class="eyebrow">Before you start</span>
        <button id="onboardingCloseX" class="onboarding-close" type="button" aria-label="Close welcome dialog">&times;</button>
      </div>
      <h2 id="onboardingTitle">Your documents stay on your device by default</h2>
      <p>Decoding runs locally in Chrome with Gemini Nano whenever available (with automatic cloud fallback if Nano isn&rsquo;t enabled). Your PDFs and reference lookups are always processed on-device.</p>
      <p>Cloud drafting only runs when you explicitly ask for a response letter. Sensitive IDs are auto-redacted locally before anything leaves your device.</p>
      <div class="onboarding-pills" aria-hidden="true">
        <span class="onboarding-pill">On-device first</span>
        <span class="onboarding-pill">Local PII scrubber</span>
        <span class="onboarding-pill">Zero sign-up</span>
      </div>
      <div class="onboarding-actions">
        <button id="onboardingDismiss" class="primary" type="button">Got it, let&rsquo;s start</button>
        <a href="#/legal" id="onboardingLegalLink" class="onboarding-link">Privacy &amp; terms</a>
      </div>
    </div>
  `
  document.body.appendChild(overlay)
  const prevOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      overlay.classList.add('is-open')
    })
  })

  const dismissBtn = document.getElementById('onboardingDismiss')
  dismissBtn?.focus()

  let closed = false
  function close() {
    if (closed) return
    closed = true
    localStorage.setItem(FLAG, '1')
    overlay.classList.remove('is-open')
    overlay.classList.add('is-closing')
    document.body.style.overflow = prevOverflow
    document.removeEventListener('keydown', onKeyDown)
    setTimeout(() => overlay.remove(), 260)
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') close()
  }

  document.addEventListener('keydown', onKeyDown)
  dismissBtn?.addEventListener('click', close)
  document.getElementById('onboardingCloseX')?.addEventListener('click', close)
  document.getElementById('onboardingLegalLink')?.addEventListener('click', close)
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close()
  })
}
