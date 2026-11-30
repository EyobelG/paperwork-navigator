export const SPEAKER_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`

export const MIC_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>`

export const VOICE_LANGUAGES = [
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

export function pickBestVoice(langCode) {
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

/**
 * Wires a "listen" button that speaks `getText()`'s current value aloud,
 * translating first via `translateText` if a non-English language is
 * selected in the `#voiceLang` select. Toggles a `.speaking` class and an
 * animated label while audio plays, and can be clicked again to stop.
 */
export function wireListenButton(btnId, getText, { translateText, setStatus }) {
  const btn = document.getElementById(btnId)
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

    const select = document.getElementById('voiceLang')
    const option = select.options[select.selectedIndex]
    const code = select.value
    const name = option.dataset.name

    speaking = true
    btn.classList.add('speaking')
    btn.innerHTML = '<span class="sound-bars"><span></span><span></span><span></span><span></span></span> Stop'

    try {
      if (name !== 'English') setStatus?.(`Translating to ${name}…`)
      const spokenText = await translateText(text, name, code)
      if (name !== 'English') setStatus?.(`Speaking in ${name}.`)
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

/**
 * Wires a microphone button that transcribes speech into the textarea
 * `targetTextareaId` via the Web Speech API's SpeechRecognition (prefixed
 * `webkitSpeechRecognition` on Chrome). Only `isFinal` results are
 * committed to the textarea, so interim results don't cause flicker.
 * Hides the button and reports via `setStatus` when the API isn't
 * available at all, and recovers cleanly from no-speech/permission errors.
 */
export function wireVoiceInputButton(btnId, targetTextareaId, { setStatus } = {}) {
  const btn = document.getElementById(btnId)
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition

  if (!SpeechRecognition) {
    btn.hidden = true
    setStatus?.('Voice input is not supported in this browser.')
    return
  }

  const recognition = new SpeechRecognition()
  recognition.continuous = true
  recognition.interimResults = true
  recognition.lang = 'en-US'

  let listening = false
  btn.dataset.idleLabel = btn.innerHTML

  function setIdle() {
    listening = false
    btn.disabled = false
    btn.classList.remove('listening')
    btn.innerHTML = btn.dataset.idleLabel
  }

  function setListening() {
    listening = true
    btn.classList.add('listening')
    btn.innerHTML = `${MIC_ICON} Listening…`
  }

  recognition.onresult = (event) => {
    const textarea = document.getElementById(targetTextareaId)
    let finalText = ''
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i]
      if (result.isFinal) finalText += result[0].transcript
    }
    if (finalText) {
      const sep = textarea.value && !/\s$/.test(textarea.value) ? ' ' : ''
      textarea.value += sep + finalText.trim() + ' '
    }
  }

  recognition.onerror = (event) => {
    if (event.error === 'no-speech') {
      setStatus?.('No speech detected — try again.')
    } else if (event.error === 'not-allowed' || event.error === 'permission-denied') {
      setStatus?.('Microphone access was denied. Allow it to use voice input.')
    } else {
      setStatus?.(`Voice input error: ${event.error}`)
    }
  }

  recognition.onend = setIdle

  btn.addEventListener('click', () => {
    if (listening) {
      recognition.stop()
      return
    }
    try {
      recognition.start()
      setListening()
    } catch (err) {
      console.error(err)
      setStatus?.(`Could not start voice input: ${err.message}`)
      setIdle()
    }
  })
}
