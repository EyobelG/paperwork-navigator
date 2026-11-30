export function renderLegalPage(container) {
  container.innerHTML = `
    <main class="shell page-shell">
      <header class="page-header">
        <span class="eyebrow">Legal</span>
        <h1>Privacy &amp; Terms</h1>
        <p class="tag">What happens to your data, where it goes, and how long it stays.</p>
        <p class="tag">Last updated: November 2026</p>
      </header>

      <p style="color: var(--danger); background: var(--danger-soft); border: 1px solid var(--danger-border); border-radius: 10px; padding: 12px 16px; font-weight: 700;">
        ⚠ Not legal, medical, financial, or immigration advice. Nothing this app generates is a substitute for a licensed professional. AI outputs can be wrong or incomplete — always verify against your original document.
      </p>

      <section class="doc-section">
        <h2>What's stored, and where</h2>
        <p>When you decode a document, the summary, red flags, deadline, document type, original document text, and any drafted letter are saved to <strong>Cloud Firestore</strong>. Before anything is written to Cloud Firestore, our local PII scrubber automatically masks sensitive identifiers (such as Social Security numbers, EINs, emails, phone numbers, and account IDs) on-device so raw SSNs are never collected or stored in the database.</p>
        <p>We do not collect your name, email, or any sign-up details. Instead, your history is scoped to an anonymous session ID created by <strong>Firebase Anonymous Auth</strong> and persisted in your browser's storage (<code>localStorage</code> / IndexedDB). Clearing browser storage or switching browsers or devices creates a new session with no access to previous history.</p>
        <p>Records remain in Cloud Firestore until you delete them on the <a href="#/history">History page</a> or until the hackathon demo database is reset. Third-party services that handle data are <strong>Google Cloud / Firebase</strong> (for Cloud Firestore hosting, Anonymous Auth, and app infrastructure) and the <strong>Google Gemini API</strong> (for cloud inference).</p>
      </section>

      <section class="doc-section">
        <h2>What actually leaves your device</h2>
        <p>The decode step prefers to run on your device using Chrome's built-in <strong>Gemini Nano</strong>. When Gemini Nano is available, your document text does not leave your browser during inference. Our reference knowledge base retrieval (RAG) also runs 100% locally on-device.</p>
        <p>Most browsers do not have Gemini Nano enabled yet. When it is unavailable, the decode call automatically falls back to the cloud <strong>Google Gemini API</strong>, which sends your document text to Google's servers for processing.</p>
        <p>Two features are cloud-only by design and only run when you explicitly request them: drafting a formal response letter, and translating text for audio playback ("Listen in another language").</p>
        <p>In short: assume anything you paste could be sent to Google's Gemini API and saved to Cloud Firestore. Do not paste anything you would not want leaving your device.</p>
      </section>

      <section class="doc-section">
        <h2>Your controls</h2>
        <p>You can delete any individual entry or wipe your entire history at any time from the <a href="#/history">History page</a>. Deletions take effect immediately with no waiting period or support ticket. We do not sell, rent, or use your document contents for anything other than displaying your history back to you.</p>
      </section>

      <section class="doc-section">
        <h2>This is a hackathon project</h2>
        <p>Paperwork Navigator was built for Google and Firebase's #BuildHybridAI 2026 hackathon. It is a demo showing Firebase AI Logic's hybrid inference, not a production service with enterprise security guarantees, SOC 2 compliance, or a dedicated security team. Please avoid pasting sensitive personal information (such as full account numbers or Social Security numbers) and use redacted or sample text whenever possible.</p>
      </section>

      <section class="doc-section">
        <h2>Terms of use</h2>
        <p>Paperwork Navigator is not a law firm, accounting firm, medical provider, immigration consultancy, or financial advisor. Nothing it generates (summaries, red flags, or drafted letters) is legal, financial, medical, or immigration advice. AI outputs can be wrong or incomplete. Always review everything before relying on it or sending it, and verify all deadlines directly against your original document.</p>
        <p>The app is provided as-is, without warranty of any kind. The source code is open and available from the link in the site header under an open-source license.</p>
      </section>

      <p class="page-back"><a href="#/">← Back to the decoder</a></p>
      <p class="tag"><span style="font-family: 'Snell Roundhand', 'Brush Script MT', cursive; font-size: 1.15em;">Eyobel Gebre</span> &copy; 2026. Open source under the Apache License. Questions or issues — <a href="https://github.com/EyobelG" target="_blank" rel="noopener">github.com/EyobelG</a>.</p>
    </main>
  `
}
