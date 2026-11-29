import { getGenerativeModel, InferenceMode, InferenceSource, Schema } from 'firebase/ai'
import { ai } from './firebase.js'
import { retrieveContext, formatReferenceBlock } from './rag/retrieve.js'

const CLOUD_DECODE_MODEL = 'gemini-3.5-flash-lite'
const CLOUD_DRAFT_MODEL = 'gemini-3.8-flash'

const decodeSchema = Schema.object({
  properties: {
    docType: Schema.string(), // "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "unknown"
    summary: Schema.string(),
    redFlags: Schema.array({ items: Schema.string() }),
    deadline: Schema.string(), // empty string if none found
  },
})

const DECODE_JSON_INSTRUCTIONS =
  'Respond with ONLY a single valid JSON object, no markdown fences, no extra text, matching this shape: ' +
  '{"docType": "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "unknown", "summary": string, "redFlags": string[], "deadline": string}. ' +
  'Do not use double-quote characters inside string values (e.g. when quoting a notice or form name) — rephrase without quotes instead, since an unescaped quote breaks JSON parsing.'

// Step 1: instant, private, on-device-first decode. Falls back to the cloud
// model automatically if Gemini Nano isn't available on this device/browser.
const decodeModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: {
    model: CLOUD_DECODE_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      schema: decodeSchema,
      maxOutputTokens: 2048,
    },
  },
})

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))])
}

// Must be called from a user-gesture handler (e.g. a button click), before
// the first generateContent call, so the SDK can check/download Gemini Nano.
// Bounded with a timeout: if Chrome's on-device model never becomes available
// (flag disabled, unsupported browser), this must not block the cloud fallback.
let warmUpPromise = null

export function warmUpOnDeviceModel() {
  if (warmUpPromise) return warmUpPromise
  warmUpPromise = doWarmUp()
  return warmUpPromise
}

async function doWarmUp() {
  try {
    await withTimeout(
      Promise.all([
        decodeModel.initializeDeviceModel(),
        imageDecodeModel.initializeDeviceModel(),
        draftModel.initializeDeviceModel(),
        translateModel.initializeDeviceModel(),
      ]),
      4000,
    )
  } catch (err) {
    console.warn('On-device model unavailable, will use cloud fallback:', err)
  }
}

function parseDecodedJson(text) {
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end === -1) throw new Error('Model did not return JSON')
  let parsed
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1))
  } catch (err) {
    throw new Error('Model returned malformed JSON (often a one-off on-device hiccup) — try decoding again.')
  }
  return {
    docType: parsed.docType || 'unknown',
    summary: parsed.summary || '',
    redFlags: Array.isArray(parsed.redFlags) ? parsed.redFlags : [],
    deadline: parsed.deadline || '',
    rawText: typeof parsed.rawText === 'string' ? parsed.rawText : undefined,
  }
}

const DECODE_TASK = `You are decoding a confusing official document for someone who isn't an expert in medical billing, immigration paperwork, debt collection, eviction notices, or IRS notices.

Identify the document type (medical_bill, immigration_notice, debt_collection, eviction_notice, irs_notice, or unknown), write a plain-English summary in 2-3 sentences (no more), and extract any deadline date mentioned (empty string if none).

For red flags, list at most the 3 most concerning issues you actually find IN THIS SPECIFIC DOCUMENT — for example an overcharge, a duplicate charge, missing information, a risky deadline, questionable collector or landlord conduct, an escalating collection threat, or an incorrect proposed change. Those are example categories only: each red flag you output must describe the specific detail you found (e.g. "The $340 facility fee on line 4 is billed twice"), never the bare category name itself (never output something generic like "Risky deadlines" with no specifics). If you find fewer than 3 real issues, return fewer — do not pad the list.`

// Only the image-decode path needs this: it's OCR-ing the document itself, so
// it has to hand back the text it read. The plain-text decode path already
// has rawText from the user's input and must not be asked to re-transcribe it.
const TRANSCRIBE_RAWTEXT_INSTRUCTION = ' Also transcribe the full original document text you can read, verbatim, as "rawText" in the JSON.'

const decodeSchemaWithRawText = Schema.object({
  properties: {
    docType: Schema.string(),
    summary: Schema.string(),
    redFlags: Schema.array({ items: Schema.string() }),
    deadline: Schema.string(),
    rawText: Schema.string(),
  },
})

const imageDecodeModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: {
    model: CLOUD_DECODE_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      schema: decodeSchemaWithRawText,
      maxOutputTokens: 4096,
    },
  },
})

function buildTelemetry(response, fallbackModel, mode, startedAt) {
  const source = response?.inferenceSource || InferenceSource.IN_CLOUD
  const isLocal = source === InferenceSource.ON_DEVICE
  return {
    source,
    isLocal,
    mode,
    model: isLocal ? 'Gemini Nano (on-device)' : fallbackModel,
    latencyMs: Math.round(performance.now() - startedAt),
  }
}

// Explicit user-facing framing modes (feature #5): the model already infers
// docType silently, but letting the user pick a lens changes which details
// it leads with and flags as urgent, instead of one generic tone for everyone.
export const DECODE_MODES = {
  auto: { label: 'Auto-detect', framing: '', docTypeHint: null },
  tenant: {
    label: 'Tenant rights',
    framing:
      ' Read this specifically as someone facing a possible eviction or landlord dispute: lead with any eviction/notice-to-vacate language, deadlines to respond or move out, and any landlord conduct that may violate tenant protections.',
    docTypeHint: 'eviction_notice',
  },
  immigrant: {
    label: 'Immigration',
    framing:
      ' Read this specifically as someone navigating an immigration case: lead with what the government notice is requesting, the response/filing deadline, and the consequence of missing it.',
    docTypeHint: 'immigration_notice',
  },
  student: {
    label: 'Student finance',
    framing:
      ' Read this specifically as a student or family handling financial aid or loan paperwork: lead with what is owed or offered, enrollment/payment deadlines, and anything that looks like a change in aid status.',
    // No dedicated corpus/docType exists yet for student finance (see AGENTS.md) — leave
    // retrieval unfiltered rather than silently pulling unrelated facts into the prompt.
    docTypeHint: null,
  },
  health: {
    label: 'Medical / health',
    framing:
      ' Read this specifically as a patient handling a medical bill or insurance notice: lead with what is actually owed vs. billed, possible overcharges or duplicate charges, and appeal deadlines.',
    docTypeHint: 'medical_bill',
  },
}

export async function decodeDocument(rawText, mode = 'auto') {
  const startedAt = performance.now()
  const ragMatches = retrieveContext(rawText, 3, DECODE_MODES[mode]?.docTypeHint)
  const referenceBlock = formatReferenceBlock(ragMatches)
  const framing = DECODE_MODES[mode]?.framing || ''
  const prompt = `${referenceBlock}${DECODE_TASK}${framing}

Document text:
"""
${rawText}
"""

${DECODE_JSON_INSTRUCTIONS}`

  const result = await decodeModel.generateContent(prompt)
  return {
    ...parseDecodedJson(result.response.text()),
    rawText,
    ragMatches,
    telemetry: buildTelemetry(result.response, CLOUD_DECODE_MODEL, 'PREFER_ON_DEVICE', startedAt),
  }
}

async function fileToGenerativePart(file) {
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => resolve(reader.result.split(',')[1])
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  return { inlineData: { data: base64, mimeType: file.type } }
}

export async function decodeDocumentImage(imageFile, mode = 'auto') {
  const startedAt = performance.now()
  const imagePart = await fileToGenerativePart(imageFile)
  const framing = DECODE_MODES[mode]?.framing || ''
  const prompt = `${DECODE_TASK}${framing}${TRANSCRIBE_RAWTEXT_INSTRUCTION}

Respond with ONLY a single valid JSON object, no markdown fences, no extra text, matching this shape:
{"docType": "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "unknown", "summary": string, "redFlags": string[], "deadline": string, "rawText": string}
Do not use double-quote characters inside string values — rephrase without quotes instead, since an unescaped quote breaks JSON parsing.`

  const result = await imageDecodeModel.generateContent([prompt, imagePart])
  const parsed = parseDecodedJson(result.response.text())
  const rawText = parsed.rawText || parsed.summary
  const ragMatches = retrieveContext(rawText, 3, parsed.docType !== 'unknown' ? parsed.docType : null)
  return {
    ...parsed,
    rawText,
    ragMatches,
    telemetry: buildTelemetry(result.response, CLOUD_DECODE_MODEL, 'PREFER_ON_DEVICE', startedAt),
  }
}

// Step 2: user-initiated, cloud-only — drafting a formal letter needs deeper
// reasoning than the on-device model reliably provides.
const draftModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_DRAFT_MODEL,
    generationConfig: {
      maxOutputTokens: 800,
    },
  },
})

const DRAFT_INSTRUCTIONS = {
  medical_bill:
    'Draft a formal, polite dispute/appeal letter to the insurer or provider addressing the red flags found. Reference specific line items where possible.',
  immigration_notice:
    'Draft a formal, polite response letter addressing the immigration notice, acknowledging any deadline and what the recipient intends to do next.',
  debt_collection:
    'Draft a formal written debt validation request letter to the collector, invoking the right to request validation and disputing any inaccuracies found in the red flags.',
  eviction_notice:
    'Draft a formal, polite response letter to the landlord addressing the notice, acknowledging any deadline and stating the recipient intends to resolve the matter or seek local tenant assistance.',
  irs_notice:
    'Draft a formal written response to the IRS addressing the specific notice number (e.g. CP14, CP2000, CP504, CP91) referenced in the document. If it is a balance-due or proposed-changes notice, either dispute the inaccuracies found in the red flags with supporting reasoning, or acknowledge the balance and request an installment payment plan; ask for written clarification of anything unclear and reference any deadline found.',
}

export async function draftResponse(rawText, decoded) {
  const startedAt = performance.now()
  const instructions =
    DRAFT_INSTRUCTIONS[decoded.docType] ||
    'Draft a formal, polite response letter addressing the document, acknowledging any deadline and what the recipient intends to do next.'

  const ragMatches = retrieveContext(
    `${rawText} ${decoded.summary} ${decoded.redFlags.join(' ')}`,
    3,
    decoded.docType !== 'unknown' ? decoded.docType : null,
  )
  const referenceBlock = formatReferenceBlock(ragMatches)

  const prompt = `${referenceBlock}Original document:
"""
${rawText}
"""

Decoded summary: ${decoded.summary}
Red flags: ${decoded.redFlags.join('; ') || 'none'}
Deadline: ${decoded.deadline || 'none found'}

${instructions}
Keep it under 300 words. Leave [Your Name] and [Date] as placeholders for the user to fill in.`

  const result = await draftModel.generateContent(prompt)
  return {
    text: result.response.text(),
    telemetry: buildTelemetry(result.response, CLOUD_DRAFT_MODEL, 'ONLY_IN_CLOUD', startedAt),
    ragMatches,
  }
}

// Step 2b: user-initiated, cloud-only — a full breakdown + next-steps
// explanation, for when the on-device summary isn't enough but the user
// doesn't want a drafted letter (feature #4, generalized from "draft only").
const explainModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_DRAFT_MODEL,
    generationConfig: {
      maxOutputTokens: 1024,
    },
  },
})

export async function explainDeeper(rawText, decoded) {
  const startedAt = performance.now()
  const ragMatches = retrieveContext(
    `${rawText} ${decoded.summary} ${decoded.redFlags.join(' ')}`,
    3,
    decoded.docType !== 'unknown' ? decoded.docType : null,
  )
  const referenceBlock = formatReferenceBlock(ragMatches)

  const prompt = `${referenceBlock}Original document:
"""
${rawText}
"""

Decoded summary: ${decoded.summary}
Red flags: ${decoded.redFlags.join('; ') || 'none'}
Deadline: ${decoded.deadline || 'none found'}

Give the recipient a full plain-English breakdown of this document, going deeper than the summary above: explain exactly what it means for them, why each red flag matters, and a numbered list of concrete next steps they should take and in what order (including who to contact and any deadline to respect). This is not a letter to send — it is an explanation for the recipient themselves. Keep it under 400 words.`

  const result = await explainModel.generateContent(prompt)
  return {
    text: result.response.text(),
    telemetry: buildTelemetry(result.response, CLOUD_DRAFT_MODEL, 'ONLY_IN_CLOUD', startedAt),
    ragMatches,
  }
}

// Step 2c: user-initiated, cloud-only — ask a specific question about the
// document in plain words (feature #6, "ask a question" mode).
const askModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_DRAFT_MODEL,
    generationConfig: {
      maxOutputTokens: 500,
    },
  },
})

export async function askQuestion(rawText, decoded, question) {
  const startedAt = performance.now()
  const ragMatches = retrieveContext(
    `${question} ${decoded.summary}`,
    3,
    decoded.docType !== 'unknown' ? decoded.docType : null,
  )
  const referenceBlock = formatReferenceBlock(ragMatches)

  const prompt = `${referenceBlock}Original document:
"""
${rawText}
"""

Decoded summary: ${decoded.summary}
Red flags: ${decoded.redFlags.join('; ') || 'none'}
Deadline: ${decoded.deadline || 'none found'}

The recipient has a specific question about this document: "${question}"

Answer it directly, in plain words, using only what is in the document and the reference facts above. If the document doesn't contain enough information to answer, say so plainly rather than guessing. Keep it under 150 words.`

  const result = await askModel.generateContent(prompt)
  return {
    text: result.response.text(),
    telemetry: buildTelemetry(result.response, CLOUD_DRAFT_MODEL, 'ONLY_IN_CLOUD', startedAt),
    ragMatches,
  }
}

// Used only for the "listen in another language" feature:
// 1. Bounded LRU memoization cache (instant repeat playback)
// 2. Chrome's dedicated on-device Translator API when available
// 3. Firebase AI Logic PREFER_ON_DEVICE -> cloud fallback
const translateModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: { model: CLOUD_DECODE_MODEL },
})

const TRANSLATION_CACHE_LIMIT = 40
const translationCache = new Map()
const inFlightTranslations = new Map()

async function tryChromeTranslator(text, targetLangCode) {
  if (!targetLangCode || typeof self.Translator?.create !== 'function') return null
  const shortCode = targetLangCode.split('-')[0].toLowerCase()
  if (shortCode === 'en') return text
  try {
    if (typeof self.Translator.availability === 'function') {
      const status = await self.Translator.availability({ sourceLanguage: 'en', targetLanguage: shortCode })
      if (status === 'unavailable') return null
    }
    const translator = await withTimeout(
      self.Translator.create({ sourceLanguage: 'en', targetLanguage: shortCode }),
      3000,
    )
    if (!translator) return null
    const out = await translator.translate(text)
    translator.destroy?.()
    return out?.trim() || null
  } catch {
    return null
  }
}

export async function translateText(text, targetLanguageName, targetLangCode = '') {
  if (!text || targetLanguageName === 'English') return text

  const cacheKey = `${targetLanguageName}:${text}`
  const cached = translationCache.get(cacheKey)
  if (cached) {
    translationCache.delete(cacheKey)
    translationCache.set(cacheKey, cached)
    return cached
  }

  if (inFlightTranslations.has(cacheKey)) {
    return inFlightTranslations.get(cacheKey)
  }

  const job = (async () => {
    const nativeTranslation = await tryChromeTranslator(text, targetLangCode)
    let translated = nativeTranslation

    if (!translated) {
      await warmUpOnDeviceModel()
      const prompt = `Translate the following text into ${targetLanguageName}. Respond with ONLY the translation, no notes, no quotes.

"""
${text}
"""`
      const result = await translateModel.generateContent(prompt)
      translated = result.response.text().trim()
    }

    if (translationCache.size >= TRANSLATION_CACHE_LIMIT) {
      const oldestKey = translationCache.keys().next().value
      translationCache.delete(oldestKey)
    }
    translationCache.set(cacheKey, translated)
    return translated
  })()

  inFlightTranslations.set(cacheKey, job)
  try {
    return await job
  } finally {
    inFlightTranslations.delete(cacheKey)
  }
}
