import { retrieveContext } from '../rag/retrieve.js'

export function renderHowItWorks(container) {
  container.innerHTML = `
    <main class="shell page-shell">
      <header class="page-header">
        <span class="eyebrow">How it works</span>
        <h1>What actually happens when you decode a document</h1>
        <p class="tag">The full architecture — what runs on your device, what runs in the cloud, and why each fact the app tells you is real.</p>
      </header>

      <section class="doc-section">
        <h2>1. On-device decode (Gemini Nano, Firebase AI Logic hybrid inference)</h2>
        <p>When you paste text or upload a photo, Paperwork Navigator calls Firebase AI Logic in <code>PREFER_ON_DEVICE</code> mode. If your browser has Chrome's built-in Gemini Nano available, the document is classified, summarized, and checked for red flags entirely on your device — no network request, no data leaving your browser. If Nano isn't available (most browsers today don't have it enabled by default), the same call transparently falls back to a small cloud model instead, so the feature still works everywhere.</p>

        <div class="flow-diagram" aria-hidden="true">
          <div class="flow-node flow-node-device">
            <span class="flow-node-label">Your device</span>
          </div>
          <div class="flow-track flow-track-local">
            <span class="flow-packet flow-packet-1"></span>
            <span class="flow-packet flow-packet-2"></span>
            <span class="flow-packet flow-packet-3"></span>
          </div>
          <div class="flow-node flow-node-decode">
            <span class="flow-node-label">Decode + RAG</span>
          </div>
          <div class="flow-track flow-track-cloud">
            <span class="flow-packet flow-packet-cloud-1"></span>
          </div>
          <div class="flow-node flow-node-cloud">
            <span class="flow-node-label">Cloud (opt-in only)</span>
          </div>
        </div>
        <p class="flow-caption">Most traffic (the dots on the left) never leaves your device. Only the occasional opt-in request (the dot on the right) reaches the cloud.</p>
      </section>

      <section class="doc-section">
        <h2>2. On-device retrieval (RAG, no network call)</h2>
        <p>Before the model writes anything, the app searches four small curated knowledge bases — real facts about medical billing, immigration procedure, debt collection law, and eviction/tenant rights — using classic TF-IDF keyword scoring, running entirely in your browser's JavaScript. The most relevant facts are added to the prompt so the model grounds its answer in them instead of inventing specifics. This retrieval step never touches the network, matching the same privacy story as the decode step.</p>
        <ul class="doc-list">
          <li><strong>Medical billing facts</strong> — sourced from the Centers for Medicare &amp; Medicaid Services' public HCPCS Level II code set (U.S. government, public domain). We deliberately excluded the AMA's copyrighted CPT code descriptions.</li>
          <li><strong>Immigration procedure facts</strong> — sourced from the USCIS Policy Manual and USCIS Policy Memorandum PM-602-0040 on RFE/NOID timeframes (both U.S. government works, public domain).</li>
          <li><strong>Debt collection facts</strong> — sourced from the statutory text of the Fair Debt Collection Practices Act (15 U.S.C. § 1692) and public CFPB consumer guidance.</li>
          <li><strong>Eviction &amp; tenant rights facts</strong> — sourced from public CFPB and HUD guidance and the Fair Housing Act. We deliberately left out state-specific notice-period numbers, since eviction law varies by state and we'd rather say nothing than state a number that isn't universally true.</li>
        </ul>

        <div class="rag-demo">
          <span class="eyebrow">Try it live</span>
          <p class="rag-demo-intro">Type or paste a snippet below — this runs the real retrieval function against the real knowledge base, right now, in your browser.</p>
          <textarea id="ragDemoInput" class="rag-demo-input" placeholder="e.g. &quot;unless you dispute this debt within 30 days...&quot;"></textarea>
          <div id="ragDemoResults" class="rag-demo-results"></div>
        </div>
      </section>

      <section class="doc-section">
        <h2>3. Cloud drafting, only when you ask (gemini-3.8-flash, ONLY_IN_CLOUD)</h2>
        <p>Decoding is automatic and private. Drafting a formal dispute letter or response is a separate, explicit action — a heavier reasoning task that a small on-device model doesn't handle as reliably. Only when you click "Draft a response letter" does the app call the cloud model, using the same retrieved reference facts plus your decoded summary and red flags as context.</p>
      </section>

      <section class="doc-section">
        <h2>4. Text-to-speech, with on-the-fly translation</h2>
        <p>The "Listen" buttons use your browser's built-in text-to-speech. If you pick a language other than English, the text is translated by the cloud model first (a short, one-off call), then read aloud using the best available voice for that language — Chrome's network-backed "Google" voices are preferred over the more robotic default system voice when available.</p>
      </section>

      <section class="doc-section">
        <h2>Firebase products in use</h2>
        <ul class="doc-list">
          <li><strong>Firebase AI Logic</strong> — the hybrid on-device/cloud inference described above.</li>
          <li><strong>Firebase Authentication (Anonymous)</strong> — every visitor gets a private session automatically, no sign-up required.</li>
          <li><strong>Cloud Firestore</strong> — stores your own document history, scoped to your anonymous user ID by security rules.</li>
          <li><strong>Firebase App Check</strong> — protects the backend from unauthorized clients.</li>
          <li><strong>Firebase Remote Config</strong> — a feature flag gates the cloud-drafting step, so it can be toggled off remotely without a new deploy.</li>
        </ul>
      </section>

      <section class="doc-section">
        <h2>About &amp; contact</h2>
        <p>Paperwork Navigator is built by Eyobel Gebre for Google and Firebase's #BuildHybridAI 2026 hackathon to help people make sense of high-stakes official notices without giving up privacy by default.</p>
        <p>Questions, feedback, or bug reports: email <a href="mailto:eyobelassefa@gmail.com">eyobelassefa@gmail.com</a> or open an issue on <a href="https://github.com/EyobelG/paperwork-navigator/issues" target="_blank" rel="noopener">GitHub</a>.</p>
        <p class="tag"><span style="font-family: 'Snell Roundhand', 'Brush Script MT', cursive; font-size: 1.15em;">Eyobel Gebre</span> &copy; 2026. Open source under the Apache License.</p>
      </section>

      <p class="page-back"><a href="#/">← Back to the decoder</a></p>
    </main>
  `

  wireRagDemo()
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function wireRagDemo() {
  const input = document.getElementById('ragDemoInput')
  const results = document.getElementById('ragDemoResults')
  let debounceId = null

  function render(text) {
    const trimmed = text.trim()
    if (!trimmed) {
      results.innerHTML = '<p class="rag-demo-empty">Start typing to see matched facts appear.</p>'
      return
    }
    const matches = retrieveContext(trimmed, 3)
    if (!matches.length) {
      results.innerHTML = '<p class="rag-demo-empty">No matching facts in the knowledge base yet — try different wording.</p>'
      return
    }
    results.innerHTML = matches
      .map(
        (m) => `
      <div class="rag-demo-hit">
        <p class="rag-demo-hit-text">${escapeHtml(m.text)}</p>
        <span class="rag-demo-hit-source">${escapeHtml(m.source)}</span>
      </div>`,
      )
      .join('')
  }

  render('')
  input.addEventListener('input', () => {
    clearTimeout(debounceId)
    debounceId = setTimeout(() => render(input.value), 150)
  })
}
