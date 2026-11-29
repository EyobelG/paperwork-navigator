import './style.css'
import aboutIllustration from './assets/about-illustration.jpg'
import { ensureSignedIn } from './firebase.js'
import { decodeDocument, decodeDocumentImage, draftResponse, translateText, warmUpOnDeviceModel } from './ai.js'
import { saveEntry, watchHistory } from './history.js'
import { isCloudDraftEnabled } from './remoteConfig.js'

const SAMPLE_BILL = `MERCY GENERAL HOSPITAL - PATIENT STATEMENT
Date of service: 10/14/2026
CPT 99284 Emergency visit, level 4 ................ $1,840.00
CPT 71046 Chest X-ray, 2 views ..................... $420.00
CPT 71046 Chest X-ray, 2 views ..................... $420.00  (duplicate line)
CPT 80053 Comprehensive metabolic panel ............ $310.00
Facility fee ........................................ $950.00
Insurance adjustment ................................ -$0.00
AMOUNT DUE: $3,940.00 — Due within 15 days or sent to collections.`

const SPEAKER_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`

const VOICE_LANGUAGES = [
  { name: 'English', lang: 'en-US' },
  { name: 'Spanish', lang: 'es-ES' },
  { name: 'Mandarin Chinese', lang: 'zh-CN' },
  { name: 'Vietnamese', lang: 'vi-VN' },
  { name: 'Arabic', lang: 'ar-SA' },
  { name: 'Portuguese', lang: 'pt-BR' },
  { name: 'Russian', lang: 'ru-RU' },
  { name: 'Hindi', lang: 'hi-IN' },
  { name: 'Korean', lang: 'ko-KR' },
  { name: 'French', lang: 'fr-FR' },
]

function pickBestVoice(langCode) {
  const voices = window.speechSynthesis.getVoices()
  const prefix = langCode.split('-')[0]
  const matches = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix))
  if (!matches.length) return null
  const exact = matches.filter((v) => v.lang.toLowerCase() === langCode.toLowerCase())
  const pool = exact.length ? exact : matches
  // Chrome's "Google ..." voices are network-backed and sound far less robotic
  // than the default local OS voice, so prefer them when available.
  return pool.find((v) => !v.localService || /google/i.test(v.name)) || pool[0]
}

const SAMPLE_NOTICE = `U.S. CITIZENSHIP AND IMMIGRATION SERVICES
NOTICE OF ACTION — Form I-797
Re: Request for Additional Evidence (RFE)
We require additional evidence to process your Form I-485. Please submit the
requested documents (see enclosed list) within 30 days of this notice, dated
11/20/2026. Failure to respond by the deadline may result in denial of your
application.`

const app = document.querySelector('#app')

app.innerHTML = `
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
        <button id="historyToggle" class="history-toggle hidden" type="button"></button>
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

const el = (id) => document.getElementById(id)
const statusEl = el('status')
let currentUid = null
let currentDecoded = null
let currentRawText = ''

function setStatus(msg) {
  statusEl.textContent = msg
}

document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    el('docInput').value = btn.dataset.sample === 'bill' ? SAMPLE_BILL : SAMPLE_NOTICE
  })
})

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

    if (currentUid) {
      await saveEntry(currentUid, { ...decoded, draft: null })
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

    if (currentUid) {
      await saveEntry(currentUid, { ...currentDecoded, draft })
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
  el('resultType').textContent =
    decoded.docType === 'medical_bill'
      ? 'Medical bill / EOB'
      : decoded.docType === 'immigration_notice'
        ? 'Immigration notice'
        : 'Unrecognized document'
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

function selectedLanguage() {
  const select = el('voiceLang')
  const option = select.options[select.selectedIndex]
  return { code: select.value, name: option.dataset.name }
}

function wireListenButton(btnId, getText) {
  const btn = el(btnId)
  let speaking = false

  function setIdle() {
    speaking = false
    btn.classList.remove('speaking')
    btn.innerHTML = btn.dataset.idleLabel
  }

  btn.dataset.idleLabel = btn.innerHTML
  btn.addEventListener('click', async () => {
    if (speaking) {
      window.speechSynthesis.cancel()
      setIdle()
      return
    }

    const text = getText()
    if (!text) return

    const { code, name } = selectedLanguage()
    speaking = true
    btn.classList.add('speaking')
    btn.innerHTML = '<span class="sound-bars"><span></span><span></span><span></span><span></span></span> Stop'

    try {
      const spokenText = await translateText(text, name)
      const utterance = new SpeechSynthesisUtterance(spokenText)
      utterance.lang = code
      const voice = pickBestVoice(code)
      if (voice) utterance.voice = voice
      utterance.onend = setIdle
      utterance.onerror = setIdle
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(utterance)
    } catch (err) {
      console.error(err)
      setStatus(`Could not read aloud: ${err.message}`)
      setIdle()
    }
  })
}

wireListenButton('listenSummaryBtn', () => currentDecoded?.summary)
wireListenButton('listenDraftBtn', () => el('draftOutput').textContent)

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

let historyExpanded = false
let latestHistory = []

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

el('historyToggle').addEventListener('click', () => {
  historyExpanded = !historyExpanded
  renderHistory(latestHistory)
})

el('historyList').addEventListener('click', (event) => {
  const card = event.target.closest('.history-card')
  if (!card) return
  const entry = latestHistory[Number(card.dataset.historyIndex)]
  if (!entry) return
  el('docInput').value = entry.rawText || entry.summary || ''
  el('docInput').focus()
  setStatus('Loaded document text from recent history.')
})

function renderHistory(entries) {
  latestHistory = entries
  const toggleBtn = el('historyToggle')
  if (entries.length > 3) {
    toggleBtn.textContent = historyExpanded ? 'Show less' : `View all (${entries.length})`
    toggleBtn.classList.remove('hidden')
  } else {
    toggleBtn.classList.add('hidden')
  }

  const visible = historyExpanded ? entries : entries.slice(0, 3)
  el('historyList').innerHTML =
    visible
      .map(
        (e, i) => `
      <li>
        <button type="button" class="history-card" data-history-index="${i}">
          <span class="history-pill">${escapeHtml(e.docType)}</span>
          <p class="history-preview">${escapeHtml(e.summary)}</p>
        </button>
      </li>`,
      )
      .join('') || '<li class="history-empty sm:col-span-2 lg:col-span-3">No documents yet.</li>'
}

ensureSignedIn()
  .then((user) => {
    currentUid = user.uid
    watchHistory(currentUid, renderHistory)
  })
  .catch((err) => setStatus(`Sign-in failed: ${err.message}`))
