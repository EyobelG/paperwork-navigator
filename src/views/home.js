import aboutIllustration from '../assets/about-illustration.jpg'
import {
  DECODE_MODES,
  askQuestion,
  decodeDocument,
  transcribeImage,
  draftResponse,
  explainDeeper,
  translateText,
  warmUpOnDeviceModel,
  flagText,
  flagConfidence,
  urgencyBand,
} from '../ai.js'
import { saveEntry, watchHistory } from '../history.js'
import { isCloudDraftEnabled } from '../remoteConfig.js'
import {
  SAMPLE_BILL,
  SAMPLE_NOTICE,
  SAMPLE_DEBT_COLLECTION,
  SAMPLE_EVICTION,
  SAMPLE_IRS_NOTICE,
  SAMPLE_SNAP_NOTICE,
  SAMPLE_WAGE_GARNISHMENT,
  SAMPLE_PAROLE_PROBATION,
  SAMPLE_CHILD_SUPPORT,
  SAMPLE_FINANCIAL_AID_AWARD,
  SAMPLE_JOB_OFFER_LETTER,
} from '../samples.js'
import { SPEAKER_ICON, MIC_ICON, VOICE_LANGUAGES, wireListenButton, wireVoiceInputButton } from '../voice.js'
import { state } from '../state.js'
import { downloadDeadlineIcs, parseDeadlineDate, buildGoogleCalendarUrl, buildOutlookCalendarUrl } from '../utils/calendar.js'
import { watchOfflineStatus } from '../utils/offline.js'
import { extractTextFromPdf } from '../utils/pdf.js'
import { scrubPii } from '../utils/pii.js'
import { encodeShareLink } from '../utils/shareLink.js'
import { maybeShowDeadlineReminder, requestNotificationPermission } from '../utils/notify.js'

const US_STATES = [
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
  'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
  'VA','WA','WV','WI','WY',
]

let historyUnsubscribe = null
let offlineUnsubscribe = null
let reminderIntervalId = null

export function renderHome(container) {
  container.innerHTML = `
    <main class="shell">
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        <div class="lg:col-span-5">
          <header>
            <h1>Paperwork Navigator</h1>
            <p class="tag">Decode confusing medical bills and immigration notices — instantly, privately, on your device.</p>
          </header>

          <section class="hybrid-explainer">
            <div class="hybrid-step">
              <span class="hybrid-step-label">On-device</span>
              <p>Gemini Nano reads your document instantly, offline-capable, private by default — nothing leaves your browser for this step.</p>
            </div>
            <div class="hybrid-arrow" aria-hidden="true">↓</div>
            <div class="hybrid-step">
              <span class="hybrid-step-label">Cloud, by choice</span>
              <p>Only when you ask for a drafted response letter does a larger cloud model step in — that's a task worth the extra reasoning power.</p>
            </div>
          </section>
        </div>

        <div class="lg:col-span-7">
          <section class="decoder-card">
            <section class="samples">
              <span>Try a sample:</span>
              <button class="chip" data-sample="bill">Medical bill</button>
              <button class="chip" data-sample="notice">Immigration notice</button>
              <button class="chip" data-sample="debt">Debt collection</button>
              <button class="chip" data-sample="eviction">Eviction notice</button>
              <button class="chip" data-sample="irs">IRS notice</button>
              <button class="chip" data-sample="snap">SNAP/benefits notice</button>
              <button class="chip" data-sample="garnishment">Wage garnishment</button>
              <button class="chip" data-sample="parole">Parole/probation</button>
              <button class="chip" data-sample="childsupport">Child support</button>
              <button class="chip" data-sample="finaid">Financial aid award</button>
              <button class="chip" data-sample="joboffer">Job offer letter</button>
            </section>

            <div class="doc-input-wrap">
              <textarea id="docInput" placeholder="Paste the text of your medical bill, EOB, or immigration notice here..."></textarea>
              <button id="voiceInputBtn" class="mic-btn" type="button" title="Speak instead of typing" aria-label="Speak instead of typing">${MIC_ICON}</button>
            </div>

            <section class="mode-select">
              <span>Explain this as:</span>
              <div id="modeChips" class="mode-chips" role="radiogroup" aria-label="Explanation mode">
                ${Object.entries(DECODE_MODES)
                  .map(
                    ([key, m], i) =>
                      `<button type="button" class="mode-chip${i === 0 ? ' is-active' : ''}" data-mode="${key}" aria-pressed="${i === 0}">${m.label}</button>`,
                  )
                  .join('')}
              </div>
            </section>

            <section id="stateSelectRow" class="state-select-row hidden">
              <label for="stateSelect">This is a tenant rights document — which state? (optional, for state-specific notice-period facts)</label>
              <select id="stateSelect">
                <option value="">Not sure / prefer not to say</option>
                ${US_STATES.map((s) => `<option value="${s}">${s}</option>`).join('')}
              </select>
            </section>

            <div class="actions">
              <button id="decodeBtn" class="primary">Decode instantly (on-device)</button>
              <label class="upload" for="photoInput">Scan a document (camera, photo, or PDF)
                <input type="file" id="photoInput" accept="image/png,image/jpeg,application/pdf" capture="environment" hidden />
              </label>
            </div>
            <p id="photoName" class="muted hidden"></p>
            <div id="pdfProgress" class="pdf-progress hidden">
              <span class="spinner" aria-hidden="true"></span>
              <span id="pdfProgressText">Extracting…</span>
            </div>

            <div id="reviewTextSection" class="review-text-section hidden">
              <p class="muted">Review the text we read from your document before decoding it — fix anything that looks wrong:</p>
              <textarea id="reviewTextArea" class="review-textarea"></textarea>
              <button id="confirmDecodeBtn" class="primary" type="button">Looks good, decode</button>
            </div>

            <div id="offlineBanner" class="offline-banner hidden">
              Offline mode: On-device decoding &amp; RAG remain available when Gemini Nano is enabled; cloud drafting requires internet.
            </div>

            <div id="decodeSkeleton" class="skeleton hidden">
              <div class="skeleton-line skeleton-title"></div>
              <div class="skeleton-line"></div>
              <div class="skeleton-line" style="width: 80%"></div>
              <div class="skeleton-line skeleton-chip"></div>
            </div>

            <section id="result" class="result hidden">
              <p class="not-legal-advice-banner" style="color: var(--danger); background: var(--danger-soft); border: 1px solid var(--danger-border); border-radius: 10px; padding: 10px 14px; font-weight: 700; margin-bottom: 10px;">
                ⚠ Not legal, medical, financial, or immigration advice. This is AI-generated and can be wrong — verify everything against your original document and consult a qualified professional before acting.
              </p>
              <div id="telemetryBar" class="telemetry-bar hidden"></div>
              <div class="result-heading-row">
                <h2 id="resultType"></h2>
                <span id="urgencyBadge" class="urgency-badge"></span>
              </div>
              <p id="resultSummary"></p>
              <ul id="resultFlags"></ul>
              <div id="ragCitations" class="rag-citations hidden">
                <span class="rag-citations-label">Grounded in on-device reference facts</span>
                <div id="ragChipList" class="rag-chip-list"></div>
              </div>
              <div id="deadlineRow" class="deadline-row hidden">
                <p id="resultDeadline" class="deadline"></p>
                <div class="deadline-actions" style="display:flex;flex-wrap:wrap;gap:8px;">
                  <button id="icsBtn" class="ics-btn" type="button">Apple / .ics</button>
                  <a id="gcalLink" class="ics-btn hidden" target="_blank" rel="noopener">Google Calendar</a>
                  <a id="outlookLink" class="ics-btn hidden" target="_blank" rel="noopener">Outlook</a>
                </div>
              </div>

              <div class="voice-row">
                <select id="voiceLang" class="voice-lang">
                  ${VOICE_LANGUAGES.map((l) => `<option value="${l.lang}" data-name="${l.name}">${l.name}</option>`).join('')}
                </select>
                <button id="listenSummaryBtn" class="secondary" type="button">${SPEAKER_ICON} Listen to summary</button>
                <button id="shareSummaryBtn" class="secondary" type="button">Share summary link</button>
                <button id="printSummaryBtn" class="secondary" type="button">Print summary</button>
              </div>

              <label class="pii-toggle">
                <input type="checkbox" id="piiScrubToggle" checked />
                <span>Auto-redact SSNs, emails, phones &amp; account IDs on-device before cloud drafting</span>
              </label>

              <div class="cloud-actions">
                <button id="explainBtn" class="secondary">Explain this deeper (cloud)</button>
                <button id="draftBtn" class="secondary">Draft a response letter (cloud)</button>
              </div>
              <div id="explainFolder" class="draft-folder hidden">
                <div class="draft-folder-tab">
                  <span>Full breakdown</span>
                  <span id="explainTelemetry" class="telemetry-pill is-cloud hidden"></span>
                  <span class="draft-folder-actions">
                    <button id="listenExplainBtn" class="copy-btn" type="button">${SPEAKER_ICON} Listen</button>
                    <button id="copyExplainBtn" class="copy-btn" type="button">Copy</button>
                  </span>
                </div>
                <div id="explainOutput" class="markdown-output"></div>
              </div>
              <div id="draftFolder" class="draft-folder hidden">
                <div class="draft-folder-tab">
                  <span>Drafted letter</span>
                  <span id="draftTelemetry" class="telemetry-pill is-cloud hidden"></span>
                  <span class="draft-folder-actions">
                    <button id="listenDraftBtn" class="copy-btn" type="button">${SPEAKER_ICON} Listen</button>
                    <button id="copyDraftBtn" class="copy-btn" type="button">Copy</button>
                  </span>
                </div>
                <div id="draftOutput" class="markdown-output"></div>
                <p id="draftFactCheck" class="fact-check hidden"></p>
              </div>

              <div id="askThread" class="ask-thread"></div>
              <div class="ask-row">
                <input id="askInput" type="text" placeholder="Ask a question about this document (cloud)…" />
                <button id="askBtn" class="secondary" type="button">Ask</button>
              </div>
            </section>

            <p class="status" id="status"></p>
          </section>
        </div>
      </div>

      <section class="history">
        <div class="history-header">
          <h3>Recent documents</h3>
          <a href="#/history" class="history-toggle">View all</a>
        </div>
        <ul id="historyList" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5"></ul>
      </section>

      <section class="about grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        <div class="about-prose lg:col-span-6 order-2 lg:order-1">
          <h3>Why we built this</h3>
          <p>I opened a bill once and my stomach dropped before I even understood what I owed. A 2026 Pew survey found 73% of Americans now call healthcare costs a "very big problem" facing the country, ahead of inflation, ahead of the deficit. Immigration paperwork does the same thing to people. Miss a deadline on a USCIS notice and you can lose years of progress on a case.</p>
          <p>Neither document was written for the person reading it. They're written for lawyers, billing departments, government reviewers. Not for someone standing in their kitchen trying to figure out if a $3,940 charge is real or a mistake.</p>
          <p>Paperwork Navigator reads it first, on your device, instantly, privately. When you actually need more, a dispute letter or a formal response, it calls in a bigger cloud model for that one step. Not because it can. Because that step is worth it.</p>
        </div>
        <div class="lg:col-span-6 order-1 lg:order-2">
          <div class="about-frame">
            <img src="${aboutIllustration}" alt="Editorial illustration of medical and immigration paperwork" class="about-illustration" />
          </div>
          <aside class="about-stat" aria-label="Pew Research Center statistic">
            <span class="about-stat-num">73%</span>
            <p class="about-stat-caption">of Americans call healthcare costs a &ldquo;very big problem&rdquo; facing the country — ahead of inflation and the deficit (Pew Research Center, 2026).</p>
          </aside>
        </div>
      </section>
    </main>
  `

  wireHome()
}

function wireHome() {
  const el = (id) => document.getElementById(id)
  const statusEl = el('status')
  let currentDecoded = null
  let currentRawText = ''
  let currentMode = 'auto'
  let selectedState = ''
  let askHistory = []
  let pendingReviewMode = null

  function setStatus(msg) {
    statusEl.textContent = msg
  }

  el('modeChips').addEventListener('click', (event) => {
    const btn = event.target.closest('.mode-chip')
    if (!btn) return
    currentMode = btn.dataset.mode
    el('modeChips').querySelectorAll('.mode-chip').forEach((chip) => {
      const active = chip === btn
      chip.classList.toggle('is-active', active)
      chip.setAttribute('aria-pressed', String(active))
    })
    el('stateSelectRow').classList.toggle('hidden', currentMode !== 'tenant')
  })

  el('stateSelect').addEventListener('change', () => {
    selectedState = el('stateSelect').value || ''
  })

  const SAMPLES_BY_KEY = {
    bill: SAMPLE_BILL,
    notice: SAMPLE_NOTICE,
    debt: SAMPLE_DEBT_COLLECTION,
    eviction: SAMPLE_EVICTION,
    irs: SAMPLE_IRS_NOTICE,
    snap: SAMPLE_SNAP_NOTICE,
    garnishment: SAMPLE_WAGE_GARNISHMENT,
    parole: SAMPLE_PAROLE_PROBATION,
    childsupport: SAMPLE_CHILD_SUPPORT,
    finaid: SAMPLE_FINANCIAL_AID_AWARD,
    joboffer: SAMPLE_JOB_OFFER_LETTER,
  }
  document.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      el('docInput').value = SAMPLES_BY_KEY[btn.dataset.sample] || ''
    })
  })

  const pendingLoad = sessionStorage.getItem('pn_pending_load')
  if (pendingLoad) {
    sessionStorage.removeItem('pn_pending_load')
    el('docInput').value = pendingLoad
    setStatus('Loaded document text from history.')
  }

  async function runDecode(decodeFn, busyMessage) {
    setStatus(busyMessage)
    el('decodeBtn').disabled = true
    el('result').classList.add('hidden')
    el('decodeSkeleton').classList.remove('hidden')

    try {
      await warmUpOnDeviceModel()
      const decoded = await decodeFn()
      currentDecoded = decoded
      currentRawText = decoded.rawText || currentRawText
      renderResult(decoded)
      setStatus(
        decoded.telemetry?.isLocal
          ? 'Decoded on-device via Gemini Nano. Nothing was sent to the cloud for this step.'
          : 'Decoded via cloud fallback (Gemini Nano not enabled on this browser).',
      )

      askHistory = []

      if (state.uid) {
        const { docType, summary, redFlags, deadline, rawText } = decoded
        await saveEntry(state.uid, {
          docType,
          summary: scrubPii(summary).scrubbedText,
          redFlags: (redFlags || []).map((f) => ({
            text: scrubPii(flagText(f)).scrubbedText,
            confidence: flagConfidence(f),
          })),
          deadline,
          rawText: scrubPii(rawText).scrubbedText,
          draft: null,
        })
      }
    } catch (err) {
      console.error(err)
      setStatus(`Could not decode: ${err.message}`)
    } finally {
      el('decodeBtn').disabled = false
      el('decodeSkeleton').classList.add('hidden')
    }
  }

  el('decodeBtn').addEventListener('click', () => {
    const text = el('docInput').value.trim()
    if (!text) return setStatus('Paste a document or upload a photo first.')
    requestNotificationPermission()
    currentRawText = text
    runDecode(() => decodeDocument(text, currentMode, selectedState || null), 'Decoding… (instant on-device, or up to ~15s on cloud fallback)')
  })

  // OCR correction loop (feature #1): transcription/extraction is shown to
  // the user for review/edit BEFORE it's ever decoded, instead of decoding
  // automatically the instant text is read off the page/image.
  function showReviewStep(text) {
    el('reviewTextArea').value = text
    el('reviewTextSection').classList.remove('hidden')
  }

  el('confirmDecodeBtn').addEventListener('click', () => {
    const text = el('reviewTextArea').value.trim()
    if (!text) return setStatus('Review text is empty.')
    el('reviewTextSection').classList.add('hidden')
    el('docInput').value = text
    currentRawText = text
    runDecode(
      () => decodeDocument(text, pendingReviewMode || currentMode, selectedState || null),
      'Decoding… (instant on-device, or up to ~15s on cloud fallback)',
    )
  })

  el('photoInput').addEventListener('change', async () => {
    const file = el('photoInput').files[0]
    if (!file) return
    const nameEl = el('photoName')
    nameEl.textContent = `Selected: ${file.name}`
    nameEl.classList.remove('hidden')
    pendingReviewMode = currentMode

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    if (isPdf) {
      setStatus('Extracting text from PDF locally in your browser…')
      const progressEl = el('pdfProgress')
      const progressTextEl = el('pdfProgressText')
      progressTextEl.textContent = 'Extracting… 0%'
      progressEl.classList.remove('hidden')
      try {
        const text = await extractTextFromPdf(file, ({ page, total }) => {
          progressTextEl.textContent = `Extracting… ${Math.round((page / total) * 100)}% (page ${page} of ${total})`
        })
        showReviewStep(text)
        setStatus('Review the extracted text below, then confirm to decode.')
      } catch (err) {
        console.error(err)
        setStatus(err.message || 'Could not read PDF.')
      } finally {
        progressEl.classList.add('hidden')
      }
      return
    }

    setStatus('Reading photo… (up to ~15s on cloud fallback)')
    try {
      await warmUpOnDeviceModel()
      const text = await transcribeImage(file)
      showReviewStep(text)
      setStatus('Review the transcribed text below, then confirm to decode.')
    } catch (err) {
      console.error(err)
      setStatus(err.message || 'Could not read photo.')
    }
  })

  el('explainBtn').addEventListener('click', async () => {
    if (!currentDecoded) return
    if (!navigator.onLine) {
      setStatus('You are offline. The deeper cloud explanation requires an internet connection.')
      return
    }

    const enabled = await isCloudDraftEnabled()
    if (!enabled) {
      setStatus('Cloud features are currently disabled via Remote Config.')
      return
    }

    const shouldScrub = el('piiScrubToggle').checked
    const { scrubbedText, count } = shouldScrub
      ? scrubPii(currentRawText)
      : { scrubbedText: currentRawText, count: 0 }

    setStatus(
      count > 0
        ? `Masked ${count} sensitive identifier(s) locally. Getting a deeper explanation from the cloud…`
        : 'Getting a deeper explanation from the cloud…',
    )
    el('explainBtn').disabled = true

    try {
      await warmUpOnDeviceModel()
      const explainResult = await explainDeeper(scrubbedText, currentDecoded)
      el('explainOutput').innerHTML = renderMarkdownLite(explainResult.text)
      const explainTelemetryEl = el('explainTelemetry')
      if (explainResult.telemetry) {
        explainTelemetryEl.textContent = `${explainResult.telemetry.model} · ${explainResult.telemetry.latencyMs}ms`
        explainTelemetryEl.classList.remove('hidden')
      }
      el('explainFolder').classList.remove('hidden')
      setStatus('Full breakdown ready. This step used the cloud model for deeper reasoning.')
    } catch (err) {
      console.error(err)
      setStatus(`Could not get a deeper explanation: ${err.message}`)
    } finally {
      el('explainBtn').disabled = false
    }
  })

  el('draftBtn').addEventListener('click', async () => {
    if (!currentDecoded) return
    if (!navigator.onLine) {
      setStatus('You are offline. Cloud drafting requires an internet connection.')
      return
    }

    const enabled = await isCloudDraftEnabled()
    if (!enabled) {
      setStatus('Cloud drafting is currently disabled via Remote Config.')
      return
    }

    const shouldScrub = el('piiScrubToggle').checked
    const { scrubbedText, count } = shouldScrub
      ? scrubPii(currentRawText)
      : { scrubbedText: currentRawText, count: 0 }

    setStatus(
      count > 0
        ? `Masked ${count} sensitive identifier(s) locally. Drafting response in the cloud…`
        : 'Drafting response in the cloud…',
    )
    el('draftBtn').disabled = true

    try {
      await warmUpOnDeviceModel()
      const draftResult = await draftResponse(scrubbedText, currentDecoded)
      el('draftOutput').innerHTML = renderMarkdownLite(draftResult.text)
      const draftTelemetryEl = el('draftTelemetry')
      if (draftResult.telemetry) {
        draftTelemetryEl.textContent = `${draftResult.telemetry.model} · ${draftResult.telemetry.latencyMs}ms`
        draftTelemetryEl.classList.remove('hidden')
      }

      const factCheckEl = el('draftFactCheck')
      if (draftResult.unsupportedClaims === null) {
        factCheckEl.classList.add('hidden')
      } else if (draftResult.unsupportedClaims.length === 0) {
        factCheckEl.textContent = '✓ Fact-checked against your sources — no unsupported claims found.'
        factCheckEl.className = 'fact-check is-clean'
      } else {
        factCheckEl.textContent = `⚠ Not directly supported by your sources: ${draftResult.unsupportedClaims.join('; ')}`
        factCheckEl.className = 'fact-check is-flagged'
      }

      el('draftFolder').classList.remove('hidden')
      setStatus(
        count > 0
          ? `Draft ready via ${draftResult.telemetry?.model || 'cloud'}. Masked ${count} identifier(s) locally before sending.`
          : 'Draft ready. This step used the cloud model for deeper reasoning.',
      )

      if (state.uid) {
        const { docType, summary, redFlags, deadline, rawText } = currentDecoded
        await saveEntry(state.uid, { docType, summary, redFlags, deadline, rawText, draft: draftResult.text })
      }
    } catch (err) {
      console.error(err)
      setStatus(`Could not draft a response: ${err.message}`)
    } finally {
      el('draftBtn').disabled = false
    }
  })

  el('askBtn').addEventListener('click', async () => {
    const question = el('askInput').value.trim()
    if (!currentDecoded || !question) return
    if (!navigator.onLine) {
      setStatus('You are offline. Asking a question requires an internet connection.')
      return
    }

    const enabled = await isCloudDraftEnabled()
    if (!enabled) {
      setStatus('Cloud features are currently disabled via Remote Config.')
      return
    }

    const shouldScrub = el('piiScrubToggle').checked
    const { scrubbedText, count } = shouldScrub
      ? scrubPii(currentRawText)
      : { scrubbedText: currentRawText, count: 0 }

    setStatus(count > 0 ? `Masked ${count} sensitive identifier(s) locally. Asking…` : 'Asking…')
    el('askBtn').disabled = true

    try {
      await warmUpOnDeviceModel()
      const askResult = await askQuestion(scrubbedText, currentDecoded, question, askHistory, selectedState || null, {
        uid: state.uid,
        draftText: el('draftOutput').textContent || null,
      })
      askHistory.push({ question, answer: askResult.text })
      renderAskThread(askResult.telemetry)
      el('askInput').value = ''
      setStatus('Answered.')
    } catch (err) {
      console.error(err)
      setStatus(`Could not get an answer: ${err.message}`)
    } finally {
      el('askBtn').disabled = false
    }
  })

  function renderAskThread(latestTelemetry) {
    el('askThread').innerHTML = askHistory
      .map(
        (turn, i) => `
      <div class="ask-turn">
        <p class="ask-turn-q"><strong>Q:</strong> ${escapeHtml(turn.question)}</p>
        <div class="ask-turn-a"><strong>A:</strong> ${renderMarkdownLite(turn.answer)}</div>
        ${i === askHistory.length - 1 && latestTelemetry ? `<span class="telemetry-pill is-cloud">${escapeHtml(latestTelemetry.model)} · ${latestTelemetry.latencyMs}ms</span>` : ''}
      </div>`,
      )
      .join('')
  }

  function renderResult(decoded) {
    el('result').classList.remove('hidden')

    const telemetryBar = el('telemetryBar')
    if (decoded.telemetry) {
      const { isLocal, model, latencyMs, mode } = decoded.telemetry
      const ragCount = decoded.ragMatches?.length || 0
      telemetryBar.innerHTML = `
        <span class="telemetry-pill ${isLocal ? 'is-local' : 'is-cloud'}">${isLocal ? 'On-Device' : 'Cloud Fallback'}: ${escapeHtml(model)}</span>
        <span class="telemetry-pill">${latencyMs}ms · ${escapeHtml(mode)}</span>
        <span class="telemetry-pill">On-Device RAG: ${ragCount} fact${ragCount === 1 ? '' : 's'}</span>
      `
      telemetryBar.classList.remove('hidden')
    } else {
      telemetryBar.classList.add('hidden')
    }

    el('resultType').textContent = describeDocType(decoded.docType)
    const urgency = urgencyBand(decoded)
    const urgencyEl = el('urgencyBadge')
    urgencyEl.textContent = urgency.label
    urgencyEl.className = `urgency-badge is-${urgency.level}`
    el('resultSummary').textContent = decoded.summary
    el('resultFlags').innerHTML = renderFlagsHtml(decoded.redFlags)
    el('voiceLang').value = 'en-US'

    const ragEl = el('ragCitations')
    const ragList = el('ragChipList')
    if (decoded.ragMatches?.length) {
      ragList.innerHTML = decoded.ragMatches
        .map(
          (m) =>
            `<span class="rag-chip" title="${escapeHtml(m.text)}"><strong>${escapeHtml(m.id || m.source || 'Ref')}</strong>${m.title ? ` · ${escapeHtml(m.title)}` : ''}</span>`,
        )
        .join('')
      ragEl.classList.remove('hidden')
    } else {
      ragEl.classList.add('hidden')
    }

    const deadlineRow = el('deadlineRow')
    const deadlineEl = el('resultDeadline')
    const icsBtn = el('icsBtn')
    const gcalLink = el('gcalLink')
    const outlookLink = el('outlookLink')
    if (decoded.deadline) {
      deadlineEl.textContent = `Deadline found: ${decoded.deadline}`
      deadlineRow.classList.remove('hidden')
      const hasValidDate = Boolean(parseDeadlineDate(decoded.deadline))
      icsBtn.classList.toggle('hidden', !hasValidDate)
      const calPayload = {
        title: `${describeDocType(decoded.docType)} Deadline`,
        deadlineText: decoded.deadline,
        summary: decoded.summary,
      }
      const gcalUrl = buildGoogleCalendarUrl(calPayload)
      const outlookUrl = buildOutlookCalendarUrl(calPayload)
      if (gcalUrl) {
        gcalLink.href = gcalUrl
        gcalLink.classList.remove('hidden')
      } else {
        gcalLink.classList.add('hidden')
      }
      if (outlookUrl) {
        outlookLink.href = outlookUrl
        outlookLink.classList.remove('hidden')
      } else {
        outlookLink.classList.add('hidden')
      }
    } else {
      deadlineRow.classList.add('hidden')
    }
    el('draftFolder').classList.add('hidden')
    el('draftTelemetry').classList.add('hidden')
    el('explainFolder').classList.add('hidden')
    el('explainTelemetry').classList.add('hidden')
    el('askThread').innerHTML = ''
    el('askInput').value = ''

    if (decoded.deadline) {
      maybeShowDeadlineReminder({ summary: decoded.summary, deadline: decoded.deadline, deadlineDate: parseDeadlineDate(decoded.deadline) })
    }
  }

  el('icsBtn').addEventListener('click', () => {
    if (!currentDecoded?.deadline) return
    const ok = downloadDeadlineIcs({
      title: `${describeDocType(currentDecoded.docType)} Deadline`,
      deadlineText: currentDecoded.deadline,
      summary: currentDecoded.summary,
    })
    setStatus(ok ? 'Downloaded calendar reminder (.ics).' : 'Could not parse an exact calendar date.')
  })

  if (offlineUnsubscribe) offlineUnsubscribe()
  offlineUnsubscribe = watchOfflineStatus((isOffline) => {
    el('offlineBanner').classList.toggle('hidden', !isOffline)
    el('draftBtn').disabled = isOffline
    el('explainBtn').disabled = isOffline
    el('askBtn').disabled = isOffline
  })

  el('shareSummaryBtn').addEventListener('click', async () => {
    if (!currentDecoded) return
    const link = encodeShareLink(currentDecoded)
    try {
      await navigator.clipboard.writeText(link)
      setStatus('Shareable summary link copied. It contains only the decoded summary, not the original document text.')
    } catch (err) {
      console.error(err)
      setStatus('Could not copy the link to your clipboard.')
    }
  })

  wireListenButton('listenSummaryBtn', () => currentDecoded?.summary, { translateText, setStatus })

  el('printSummaryBtn').addEventListener('click', () => {
    window.print()
  })
  wireListenButton('listenDraftBtn', () => el('draftOutput').textContent, { translateText, setStatus })
  wireListenButton('listenExplainBtn', () => el('explainOutput').textContent, { translateText, setStatus })
  wireVoiceInputButton('voiceInputBtn', 'docInput', { setStatus })

  el('copyDraftBtn').addEventListener('click', async () => {
    const btn = el('copyDraftBtn')
    try {
      await navigator.clipboard.writeText(el('draftOutput').textContent)
      btn.textContent = 'Copied'
      setTimeout(() => {
        btn.textContent = 'Copy'
      }, 1500)
    } catch (err) {
      console.error(err)
      setStatus('Could not copy to clipboard.')
    }
  })

  el('copyExplainBtn').addEventListener('click', async () => {
    const btn = el('copyExplainBtn')
    try {
      await navigator.clipboard.writeText(el('explainOutput').textContent)
      btn.textContent = 'Copied'
      setTimeout(() => {
        btn.textContent = 'Copy'
      }, 1500)
    } catch (err) {
      console.error(err)
      setStatus('Could not copy to clipboard.')
    }
  })

  // Feature #3: translate the displayed summary + red flags themselves, not
  // just the spoken audio -- `currentDecoded` always holds the untranslated
  // English originals, so switching back to English just re-renders those.
  el('voiceLang').addEventListener('change', async () => {
    if (!currentDecoded) return
    const select = el('voiceLang')
    const option = select.options[select.selectedIndex]
    const name = option.dataset.name

    if (name === 'English') {
      el('resultSummary').textContent = currentDecoded.summary
      el('resultFlags').innerHTML = renderFlagsHtml(currentDecoded.redFlags)
      return
    }

    setStatus(`Translating summary to ${name}…`)
    try {
      // Sequential, not Promise.all: the on-device translator model holds a
      // single shared session, and concurrent generateContent calls against
      // it throw "model execution session has been destroyed."
      const translatedSummary = await translateText(currentDecoded.summary, name)
      const translatedFlags = []
      for (const flag of currentDecoded.redFlags) {
        translatedFlags.push({ text: await translateText(flagText(flag), name), confidence: flagConfidence(flag) })
      }
      el('resultSummary').textContent = translatedSummary
      el('resultFlags').innerHTML = renderFlagsHtml(translatedFlags)
      setStatus(`Summary translated to ${name}.`)
    } catch (err) {
      console.error(err)
      setStatus(`Could not translate: ${err.message}`)
    }
  })

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }

  // Minimal markdown-lite renderer for model output (bold/italic, numbered
  // and bullet lists, paragraphs) -- the explain/ask/draft responses come
  // back with real markdown syntax that was previously shown as raw
  // asterisks/dashes instead of rendered. Escapes first, then only ever
  // injects tags this function itself builds, so model text can't inject
  // arbitrary HTML. Leaves a literal "\n" text node after each block-level
  // tag so callers reading .textContent (copy/share/mailto) still get
  // readable line breaks between items instead of everything run together.
  function renderMarkdownLite(text) {
    const inline = (s) =>
      s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>')
    const lines = escapeHtml(text).split('\n')
    const html = []
    let listType = null
    let paragraph = []

    const flushParagraph = () => {
      if (paragraph.length) {
        html.push(`<p>${paragraph.join(' ')}</p>\n`)
        paragraph = []
      }
    }
    const closeList = () => {
      if (listType) {
        html.push(`</${listType}>\n`)
        listType = null
      }
    }

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) {
        flushParagraph()
        closeList()
        continue
      }
      const bullet = line.match(/^[-*]\s+(.*)/)
      const numbered = line.match(/^\d+[.)]\s+(.*)/)
      if (bullet) {
        flushParagraph()
        if (listType !== 'ul') {
          closeList()
          html.push('<ul>\n')
          listType = 'ul'
        }
        html.push(`<li>${inline(bullet[1])}</li>\n`)
        continue
      }
      if (numbered) {
        flushParagraph()
        if (listType !== 'ol') {
          closeList()
          html.push('<ol>\n')
          listType = 'ol'
        }
        html.push(`<li>${inline(numbered[1])}</li>\n`)
        continue
      }
      closeList()
      paragraph.push(inline(line))
    }
    flushParagraph()
    closeList()
    return html.join('')
  }

  // Renders the red-flags list, de-emphasizing medium/low-confidence flags
  // with a muted style + small "uncertain" tag instead of the same visual
  // authority as a directly-stated fact. Tolerates both the current
  // {text, confidence} shape and a bare string (older saved history entries).
  function renderFlagsHtml(flags) {
    return (flags || [])
      .map((f) => {
        const text = flagText(f)
        const confidence = flagConfidence(f)
        const uncertain = confidence === 'low' || confidence === 'medium'
        return `<li class="${uncertain ? 'flag-uncertain' : ''}">${escapeHtml(text)}${
          uncertain ? '<span class="flag-uncertain-tag">uncertain</span>' : ''
        }</li>`
      })
      .join('')
  }

  let latestHistory = []
  el('historyList').addEventListener('click', (event) => {
    const card = event.target.closest('.history-card')
    if (!card) return
    const entry = latestHistory[Number(card.dataset.historyIndex)]
    if (!entry) return
    el('docInput').value = entry.rawText || entry.summary || ''
    el('docInput').focus()
    setStatus('Loaded document text from recent history.')
  })

  function renderHistoryWidget(entries) {
    latestHistory = entries
    entries.forEach((e) => maybeShowDeadlineReminder(e))
    el('historyList').innerHTML =
      entries
        .map(
          (e, i) => `
        <li>
          <button type="button" class="history-card" data-history-index="${i}">
            <span class="history-pill">${escapeHtml(describeDocType(e.docType))}</span>
            <p class="history-preview">${escapeHtml(e.summary)}</p>
          </button>
        </li>`,
        )
        .join('') || '<li class="history-empty sm:col-span-2 lg:col-span-3">No documents yet.</li>'
  }

  if (historyUnsubscribe) historyUnsubscribe()
  if (state.uid) {
    historyUnsubscribe = watchHistory(state.uid, renderHistoryWidget, 3)
  }

  // Re-check for a near deadline periodically, not just on initial load --
  // otherwise a reminder due on day 3 is missed if the user hasn't reloaded
  // the page since day 1. Still only fires while this tab is open.
  if (reminderIntervalId) clearInterval(reminderIntervalId)
  reminderIntervalId = setInterval(() => {
    latestHistory.forEach((e) => maybeShowDeadlineReminder(e))
  }, 30 * 60 * 1000)
}

export function describeDocType(docType) {
  const labels = {
    medical_bill: 'Medical bill / EOB',
    immigration_notice: 'Immigration notice',
    debt_collection: 'Debt collection letter',
    eviction_notice: 'Eviction notice',
    irs_notice: 'IRS notice',
    snap_notice: 'SNAP/benefits notice',
    wage_garnishment: 'Wage garnishment notice',
    parole_probation: 'Parole/probation notice',
    child_support: 'Child support notice',
    financial_aid_award: 'Financial aid award letter',
    job_offer_letter: 'Job offer letter',
  }
  return labels[docType] || 'Unrecognized document'
}
