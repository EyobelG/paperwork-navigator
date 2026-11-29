import aboutIllustration from '../assets/about-illustration.jpg'
import { decodeDocument, decodeDocumentImage, draftResponse, translateText, warmUpOnDeviceModel } from '../ai.js'
import { saveEntry, watchHistory } from '../history.js'
import { isCloudDraftEnabled } from '../remoteConfig.js'
import { SAMPLE_BILL, SAMPLE_NOTICE, SAMPLE_DEBT_COLLECTION, SAMPLE_EVICTION, SAMPLE_IRS_NOTICE } from '../samples.js'
import { SPEAKER_ICON, VOICE_LANGUAGES, wireListenButton } from '../voice.js'
import { state } from '../state.js'

let historyUnsubscribe = null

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
            </section>

            <textarea id="docInput" placeholder="Paste the text of your medical bill, EOB, or immigration notice here..."></textarea>

            <div class="actions">
              <button id="decodeBtn" class="primary">Decode instantly (on-device)</button>
              <label class="upload" for="photoInput">Or upload a photo
                <input type="file" id="photoInput" accept="image/png,image/jpeg" hidden />
              </label>
            </div>
            <p id="photoName" class="muted hidden"></p>

            <div id="decodeSkeleton" class="skeleton hidden">
              <div class="skeleton-line skeleton-title"></div>
              <div class="skeleton-line"></div>
              <div class="skeleton-line" style="width: 80%"></div>
              <div class="skeleton-line skeleton-chip"></div>
            </div>

            <section id="result" class="result hidden">
              <h2 id="resultType"></h2>
              <p id="resultSummary"></p>
              <ul id="resultFlags"></ul>
              <p id="resultDeadline" class="deadline hidden"></p>

              <div class="voice-row">
                <select id="voiceLang" class="voice-lang">
                  ${VOICE_LANGUAGES.map((l) => `<option value="${l.lang}" data-name="${l.name}">${l.name}</option>`).join('')}
                </select>
                <button id="listenSummaryBtn" class="secondary" type="button">${SPEAKER_ICON} Listen to summary</button>
              </div>

              <button id="draftBtn" class="secondary">Draft a response letter (cloud)</button>
              <div id="draftFolder" class="draft-folder hidden">
                <div class="draft-folder-tab">
                  <span>Drafted letter</span>
                  <span class="draft-folder-actions">
                    <button id="listenDraftBtn" class="copy-btn" type="button">${SPEAKER_ICON} Listen</button>
                    <button id="copyDraftBtn" class="copy-btn" type="button">Copy</button>
                  </span>
                </div>
                <pre id="draftOutput"></pre>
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

  function setStatus(msg) {
    statusEl.textContent = msg
  }

  const SAMPLES_BY_KEY = {
    bill: SAMPLE_BILL,
    notice: SAMPLE_NOTICE,
    debt: SAMPLE_DEBT_COLLECTION,
    eviction: SAMPLE_EVICTION,
    irs: SAMPLE_IRS_NOTICE,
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
      setStatus('Decoded locally. Nothing was sent to the cloud for this step.')

      if (state.uid) {
        await saveEntry(state.uid, { ...decoded, draft: null })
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
    currentRawText = text
    runDecode(() => decodeDocument(text), 'Decoding… (instant on-device, or up to ~15s on cloud fallback)')
  })

  el('photoInput').addEventListener('change', () => {
    const file = el('photoInput').files[0]
    if (!file) return
    const nameEl = el('photoName')
    nameEl.textContent = `Selected: ${file.name}`
    nameEl.classList.remove('hidden')
    runDecode(() => decodeDocumentImage(file), 'Reading photo and decoding… (up to ~15s on cloud fallback)')
  })

  el('draftBtn').addEventListener('click', async () => {
    if (!currentDecoded) return

    const enabled = await isCloudDraftEnabled()
    if (!enabled) {
      setStatus('Cloud drafting is currently disabled via Remote Config.')
      return
    }

    setStatus('Drafting response in the cloud…')
    el('draftBtn').disabled = true

    try {
      await warmUpOnDeviceModel()
      const draft = await draftResponse(currentRawText, currentDecoded)
      el('draftOutput').textContent = draft
      el('draftFolder').classList.remove('hidden')
      setStatus('Draft ready. This step used the cloud model for deeper reasoning.')

      if (state.uid) {
        await saveEntry(state.uid, { ...currentDecoded, draft })
      }
    } catch (err) {
      console.error(err)
      setStatus(`Could not draft a response: ${err.message}`)
    } finally {
      el('draftBtn').disabled = false
    }
  })

  function renderResult(decoded) {
    el('result').classList.remove('hidden')
    el('resultType').textContent = describeDocType(decoded.docType)
    el('resultSummary').textContent = decoded.summary
    el('resultFlags').innerHTML = decoded.redFlags.map((f) => `<li>${f}</li>`).join('')
    const deadlineEl = el('resultDeadline')
    if (decoded.deadline) {
      deadlineEl.textContent = `Deadline found: ${decoded.deadline}`
      deadlineEl.classList.remove('hidden')
    } else {
      deadlineEl.classList.add('hidden')
    }
    el('draftFolder').classList.add('hidden')
  }

  wireListenButton('listenSummaryBtn', () => currentDecoded?.summary, { translateText, setStatus })
  wireListenButton('listenDraftBtn', () => el('draftOutput').textContent, { translateText, setStatus })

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

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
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
}

export function describeDocType(docType) {
  const labels = {
    medical_bill: 'Medical bill / EOB',
    immigration_notice: 'Immigration notice',
    debt_collection: 'Debt collection letter',
    eviction_notice: 'Eviction notice',
    irs_notice: 'IRS notice',
  }
  return labels[docType] || 'Unrecognized document'
}
