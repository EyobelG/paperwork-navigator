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
  'Respond with ONLY a single JSON object, no markdown fences, no extra text, matching this shape: ' +
  '{"docType": "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "unknown", "summary": string, "redFlags": string[], "deadline": string}'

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
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1) throw new Error('Model did not return JSON')
  const parsed = JSON.parse(text.slice(start, end + 1))
  return {
    docType: parsed.docType || 'unknown',
    summary: parsed.summary || '',
    redFlags: Array.isArray(parsed.redFlags) ? parsed.redFlags : [],
    deadline: parsed.deadline || '',
    rawText: typeof parsed.rawText === 'string' ? parsed.rawText : undefined,
  }
}

const DECODE_TASK = `You are decoding a confusing official document for someone who isn't an expert in medical billing, immigration paperwork, debt collection, eviction notices, or IRS notices.

Identify the document type (medical_bill, immigration_notice, debt_collection, eviction_notice, irs_notice, or unknown), write a plain-English summary in 2-3 sentences (no more), list at most the 3 most concerning red flags (overcharges, duplicate charges, missing information, risky deadlines, questionable collector or landlord conduct, escalating collection threats, incorrect proposed changes), and extract any deadline date mentioned (empty string if none). Also transcribe the full original document text you can read, verbatim, as "rawText" in the JSON.`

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

export async function decodeDocument(rawText) {
  const startedAt = performance.now()
  const ragMatches = retrieveContext(rawText)
  const referenceBlock = formatReferenceBlock(ragMatches)
  const prompt = `${referenceBlock}${DECODE_TASK.replace(' Also transcribe the full original document text you can read, verbatim, as "rawText" in the JSON.', '')}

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

export async function decodeDocumentImage(imageFile) {
  const startedAt = performance.now()
  const imagePart = await fileToGenerativePart(imageFile)
  const prompt = `${DECODE_TASK}

Respond with ONLY a single JSON object, no markdown fences, no extra text, matching this shape:
{"docType": "medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "unknown", "summary": string, "redFlags": string[], "deadline": string, "rawText": string}`

  const result = await imageDecodeModel.generateContent([prompt, imagePart])
  const parsed = parseDecodedJson(result.response.text())
  const rawText = parsed.rawText || parsed.summary
  const ragMatches = retrieveContext(rawText)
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

  const ragMatches = retrieveContext(`${rawText} ${decoded.summary} ${decoded.redFlags.join(' ')}`)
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
