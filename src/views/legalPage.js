export function renderLegalPage(container) {
  container.innerHTML = `
    <main class="shell page-shell">
      <header class="page-header">
        <span class="eyebrow">Legal</span>
        <h1>Privacy &amp; terms</h1>
        <p class="tag">Plain-language, and as accurate as we can make it about what actually happens to your data.</p>
      </header>

      <section class="doc-section">
        <h2>What's stored, and where</h2>
        <p>When you decode a document, the decoded summary, red flags, deadline, document type, the original document text, and any drafted letter are saved to Cloud Firestore, scoped to an anonymous session ID that's created automatically the first time you visit. We don't collect your name, email, or any other identifying information — there's no sign-up.</p>
        <p>That anonymous session is tied to your browser. If you clear your browser's storage or use a different browser or device, it becomes a new, separate session with no access to your old history.</p>
      </section>

      <section class="doc-section">
        <h2>What actually leaves your device</h2>
        <p>This is the part we want to be precise about, not just reassuring. The decode step prefers to run entirely on your device (Chrome's built-in Gemini Nano) — when that's available, your document text never leaves your browser for that step. But most browsers today don't have Gemini Nano enabled, and in that case the same decode call <strong>automatically falls back to Google's cloud Gemini API</strong>, meaning your document text is sent there for processing. The retrieval step (matching your document against our small reference knowledge base) always runs on-device, regardless.</p>
        <p>Two steps are cloud-only by design, every time, because they need more reasoning power than an on-device model reliably gives: drafting a formal response letter, and translating text for the "Listen in another language" feature. Both only run when you explicitly ask for them.</p>
        <p>In short: assume that anything you paste could be sent to Google's Gemini API, even though the app tries to keep the common case local. If you wouldn't want a piece of information to ever touch a cloud API, don't paste it here.</p>
      </section>

      <section class="doc-section">
        <h2>Your controls</h2>
        <p>You can delete any single document from your history, or wipe everything, at any time from the <a href="#/history">History page</a> — no waiting period, no support ticket. We don't sell, share, or use your document contents for anything other than showing it back to you.</p>
      </section>

      <section class="doc-section">
        <h2>This is a hackathon project</h2>
        <p>Paperwork Navigator was built for Google and Firebase's #BuildHybridAI 2026 hackathon. It isn't a production service with enterprise security guarantees, SOC 2 compliance, or a dedicated security team — it's a demo built to show what Firebase AI Logic's hybrid inference can do. Please don't paste real, highly sensitive personal information (full account numbers, Social Security numbers, etc.) — use redacted or sample data where you can, the same way we do in our own demo samples.</p>
      </section>

      <section class="doc-section">
        <h2>Terms of use</h2>
        <p>Paperwork Navigator is not a law firm, accounting firm, immigration consultancy, or financial advisor, and nothing it generates — summaries, red flags, or drafted letters — is legal, financial, medical, or immigration advice. Decoded summaries and drafted letters can be wrong or incomplete. Always read and verify anything before you rely on it or send it, and independently confirm any deadline the app reports against the original document.</p>
        <p>The app is provided as-is, without warranty of any kind. The source code is open and available at the link in the site header, under an open-source license.</p>
      </section>

      <p class="page-back"><a href="#/">← Back to the decoder</a></p>
    </main>
  `
}
