import { getGenerativeModel, InferenceMode, InferenceSource, Schema } from 'firebase/ai'
import { ai } from './firebase.js'
import { retrieveContext, formatReferenceBlock } from './rag/retrieve.js'
import { parseDeadlineDate, downloadDeadlineIcs } from './utils/calendar.js'
import { fetchAllHistory } from './history.js'

const CLOUD_DECODE_MODEL = 'gemini-3.5-flash-lite'
const CLOUD_DRAFT_MODEL = 'gemini-3.5-flash-lite'

const DOC_TYPES =
  '"medical_bill" | "immigration_notice" | "debt_collection" | "eviction_notice" | "irs_notice" | "snap_notice" | "wage_garnishment" | "parole_probation" | "child_support" | "financial_aid_award" | "job_offer_letter" | "unknown"'

const decodeSchema = Schema.object({
  properties: {
    docType: Schema.string(), // see DOC_TYPES above
    summary: Schema.string(),
    redFlags: Schema.array({
      items: Schema.object({
        properties: {
          text: Schema.string(),
          // "high" | "medium" | "low" -- see DECODE_JSON_INSTRUCTIONS for
          // when to use medium/low instead of the high default.
          confidence: Schema.string(),
        },
      }),
    }),
    deadline: Schema.string(), // empty string if none found
  },
})

const factCheckSchema = Schema.object({
  properties: {
    unsupportedClaims: Schema.array({ items: Schema.string() }),
  },
})

const compareSchema = Schema.object({
  properties: {
    discrepancies: Schema.array({ items: Schema.string() }),
    note: Schema.string(),
  },
})

// Pure, local, no AI call: a qualitative urgency band computed from data
// already in hand (deadline proximity + how many red flags the model was
// actually confident about), not a fabricated numeric "score" -- a fake-
// precise number would be the exact overconfidence this app's confidence
// flagging exists to avoid.
export function urgencyBand(decoded) {
  const deadlineDate = parseDeadlineDate(decoded?.deadline)
  const flags = decoded?.redFlags || []
  const highConfidenceFlags = flags.filter((f) => flagConfidence(f) === 'high').length

  if (deadlineDate) {
    const daysUntil = Math.ceil((deadlineDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
    if (daysUntil <= 3) {
      return {
        level: 'urgent',
        label: daysUntil <= 0 ? 'Urgent — deadline passed or today' : `Urgent — ${daysUntil} day${daysUntil === 1 ? '' : 's'} left`,
      }
    }
    if (daysUntil <= 10) {
      return { level: 'soon', label: `Due soon — ${daysUntil} days left` }
    }
  }
  if (highConfidenceFlags >= 2) {
    return { level: 'urgent', label: 'Urgent — multiple confirmed red flags' }
  }
  if (flags.length >= 1) {
    return { level: 'soon', label: 'Worth addressing soon' }
  }
  return { level: 'routine', label: 'Routine' }
}

// Persona for the parts of the app that talk TO the user (ask-a-question
// answers, the deep-explain breakdown) -- not the decode step's factual
// extraction, and not the drafted letter, which is addressed to a third
// party and should stay neutral/formal regardless of persona.
const RESPONDER_PERSONA = `Respond as a calm, plain-spoken friend who's helped people through paperwork like this before — not a lawyer, not a cheerleader. Warm and direct, no jargon, never condescending. If something is genuinely risky, say so plainly instead of being falsely reassuring. Match your tone's gravity to how serious the document actually is — stay calm, direct, and serious for high-stakes situations (eviction, deportation, garnishment, a near deadline), rather than staying falsely light or casual.`

// Adaptive layer on top of the base persona: a near deadline or multiple red
// flags means the situation is genuinely urgent, so the tone should lean
// more direct/serious -- not an extra personality, just less warmth-first
// framing when the stakes are high. Empty string for routine documents.
function urgencyClause(decoded) {
  const deadlineDate = parseDeadlineDate(decoded?.deadline)
  if (deadlineDate) {
    const daysUntil = Math.ceil((deadlineDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
    if (daysUntil <= 3) {
      return ` The deadline here is only ${daysUntil <= 0 ? 'today or already past' : `${daysUntil} day${daysUntil === 1 ? '' : 's'} away`} — be direct and serious about the urgency, not casual.`
    }
  }
  if ((decoded?.redFlags?.length || 0) >= 2) {
    return ' This document has multiple real red flags — stay direct and serious about what is at stake, not casual.'
  }
  return ''
}

const DECODE_JSON_INSTRUCTIONS =
  'Respond with ONLY a single valid JSON object, no markdown fences, no extra text, matching this shape: ' +
  `{"docType": ${DOC_TYPES}, "summary": string, "redFlags": {"text": string, "confidence": "high" | "medium" | "low"}[], "deadline": string}. ` +
  'For each red flag, set "confidence" to "high" by default -- use "high" whenever the document directly states the fact (an exact charge, an exact deadline, explicit wording). ' +
  'Only use "medium" or "low" when the document\'s wording is genuinely ambiguous, or the red flag required you to infer something beyond what is literally stated. Do not be falsely humble: most red flags drawn straight from the text should be "high".' +
  ' Do not use double-quote characters inside string values (e.g. when quoting a notice or form name) — rephrase without quotes instead, since an unescaped quote breaks JSON parsing.'

// Step 1: instant, private, on-device-first decode. Falls back to the cloud
// model automatically if Gemini Nano isn't available on this device/browser.
const decodeModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: {
    model: CLOUD_DECODE_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: decodeSchema,
      maxOutputTokens: 2048,
    },
  },
})

// Forced-cloud fallback instance: PREFER_ON_DEVICE has no built-in recovery
// if the on-device model gets stuck mid-generation (the documented gotcha --
// see warmUpOnDeviceModel below -- covers hangs from a missing warm-up call,
// not a model that warmed up fine but stalls partway through a real
// generation). If the hybrid call doesn't resolve within DECODE_RACE_MS, we
// race it against this plain ONLY_IN_CLOUD model instead of just failing.
const decodeModelCloudOnly = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_DECODE_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: decodeSchema,
      maxOutputTokens: 2048,
    },
  },
})

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))])
}

// Unlike warmUpOnDeviceModel's withTimeout (which resolves silently so a
// warmup stall just falls through), a stalled generateContent call must
// fail loudly -- otherwise the UI's decode button stays disabled forever
// with no error, which is exactly what happens if App Check token retrieval
// hangs (e.g. an unregistered debug token in a fresh deploy) instead of
// failing fast. 30s gives real cloud fallback (documented as ~15s) margin,
// including for longer documents now capped at MAX_PROMPT_CHARS rather
// than sent uncapped.
const GENERATE_TIMEOUT_MS = 30000

function withDeadline(promise, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), GENERATE_TIMEOUT_MS)),
  ])
}

// No prompt builder anywhere previously capped how much of a document's raw
// text it sent -- fine for pasted text, but a multi-page PDF's extracted
// text could be tens of thousands of characters, and that larger prompt is
// exactly what pushes a cloud call past GENERATE_TIMEOUT_MS. 18k characters
// is far more than any real bill/notice/letter needs for a summary, red
// flags, and a deadline; this only clips genuinely oversized input.
const MAX_PROMPT_CHARS = 18000

function truncateForPrompt(text, maxChars = MAX_PROMPT_CHARS) {
  if (!text || text.length <= maxChars) return text || ''
  return `${text.slice(0, maxChars)}\n\n[...document truncated for length...]`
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
        transcribeModel.initializeDeviceModel(),
        draftModel.initializeDeviceModel(),
        translateModel.initializeDeviceModel(),
        compareModel.initializeDeviceModel(),
      ]),
      4000,
    )
  } catch (err) {
    console.warn('On-device model unavailable, will use cloud fallback:', err)
  }
}

// Red flags are {text, confidence} objects (confidence: "high"|"medium"|"low",
// defaulting to "high"), but anything reading a red flag must tolerate a bare
// string too -- documents saved before this change have redFlags as plain
// string arrays in Firestore, and the model can in principle still return a
// bare string despite the schema.
export function flagText(f) {
  return typeof f === 'string' ? f : f?.text || ''
}

export function flagConfidence(f) {
  return typeof f === 'string' ? 'high' : f?.confidence || 'high'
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
    redFlags: Array.isArray(parsed.redFlags)
      ? parsed.redFlags.map((f) => ({ text: flagText(f), confidence: flagConfidence(f) }))
      : [],
    deadline: parsed.deadline || '',
    rawText: typeof parsed.rawText === 'string' ? parsed.rawText : undefined,
  }
}

const DECODE_TASK = `You are decoding a confusing official document for someone who isn't an expert in medical billing, immigration paperwork, debt collection, eviction notices, IRS notices, benefits notices, wage garnishment, parole/probation conditions, or child support enforcement.

Identify the document type (${DOC_TYPES.replace(/"/g, '')}), write a plain-English summary in 2-3 sentences (no more), and extract any deadline date mentioned (empty string if none).

For red flags, list at most the 3 most concerning issues you actually find IN THIS SPECIFIC DOCUMENT — for example an overcharge, a duplicate charge, missing information, a risky deadline, questionable collector or landlord conduct, an escalating collection threat, or an incorrect proposed change. Those are example categories only: each red flag you output must describe the specific detail you found (e.g. "The $340 facility fee on line 4 is billed twice"), never the bare category name itself (never output something generic like "Risky deadlines" with no specifics). If you find fewer than 3 real issues, return fewer — do not pad the list.`

// Transcribe-only schema/model for the OCR correction loop (feature #1): a
// scanned image is transcribed in isolation, with no decode happening yet,
// so the user can review/edit the raw text before it's ever decoded.
const transcribeSchema = Schema.object({
  properties: { rawText: Schema.string() },
})

const transcribeModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: {
    model: CLOUD_DECODE_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: transcribeSchema,
      maxOutputTokens: 4096,
    },
  },
})

export async function transcribeImage(imageFile) {
  const imagePart = await fileToGenerativePart(imageFile)
  const prompt = `Transcribe the full text of this document image, verbatim, exactly as it reads. Respond with ONLY a single valid JSON object, no markdown fences, no extra text, matching this shape: {"rawText": string}. Do not use double-quote characters inside the string value — rephrase without quotes instead, since an unescaped quote breaks JSON parsing.`
  const result = await withDeadline(
    transcribeModel.generateContent([prompt, imagePart]),
    'Transcribing timed out — check your connection and try again.',
  )
  const parsed = parseDecodedJson(result.response.text())
  return parsed.rawText || ''
}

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
    docTypeHint: 'financial_aid_award',
  },
  health: {
    label: 'Medical / health',
    framing:
      ' Read this specifically as a patient handling a medical bill or insurance notice: lead with what is actually owed vs. billed, possible overcharges or duplicate charges, and appeal deadlines.',
    docTypeHint: 'medical_bill',
  },
}

export async function decodeDocument(rawText, mode = 'auto', state = null) {
  const startedAt = performance.now()
  const ragMatches = retrieveContext(rawText, 3, DECODE_MODES[mode]?.docTypeHint, state)
  const referenceBlock = formatReferenceBlock(ragMatches)
  const framing = DECODE_MODES[mode]?.framing || ''
  const prompt = `${referenceBlock}${DECODE_TASK}${framing}

Document text:
"""
${truncateForPrompt(rawText)}
"""

${DECODE_JSON_INSTRUCTIONS}`

  const result = await withDeadline(decodeWithForcedFallback(prompt), 'Decoding timed out — check your connection and try again.')
  return {
    ...parseDecodedJson(result.response.text()),
    rawText,
    ragMatches,
    telemetry: buildTelemetry(result.response, CLOUD_DECODE_MODEL, 'PREFER_ON_DEVICE', startedAt),
  }
}

// If the hybrid PREFER_ON_DEVICE call hasn't resolved within DECODE_RACE_MS
// (well under the overall deadline), start a forced ONLY_IN_CLOUD attempt
// in parallel and take whichever finishes first -- rather than just waiting
// out the full deadline with nothing to fall back to if on-device stalls
// mid-generation after already warming up successfully.
const DECODE_RACE_MS = 12000

async function decodeWithForcedFallback(prompt) {
  const primary = decodeModel.generateContent(prompt)
  const delayedForcedCloud = new Promise((resolve) => setTimeout(resolve, DECODE_RACE_MS)).then(() =>
    decodeModelCloudOnly.generateContent(prompt),
  )
  // Promise.any (not .race): takes whichever of the two actually succeeds,
  // so a late rejection from one branch never clobbers a successful result
  // from the other -- only rejects if both fail.
  try {
    return await Promise.any([primary, delayedForcedCloud])
  } catch (err) {
    throw err?.errors?.[0] || err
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

// Step 2: user-initiated, cloud-only — drafting a formal letter needs deeper
// reasoning than the on-device model reliably provides.
const draftModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_DRAFT_MODEL,
    generationConfig: {
      maxOutputTokens: 800,
      thinkingConfig: { thinkingBudget: 0 },
    },
  },
})

// Self-critique pass: a second, independent call that re-examines the
// drafted letter already produced above against the same retrieved RAG
// facts — not a one-shot "draft and check yourself" prompt, since a model
// is far more likely to catch its own unsupported claims when critiquing
// fixed output than when asked to self-police mid-generation.
const factCheckModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_DRAFT_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: factCheckSchema,
      maxOutputTokens: 400,
      thinkingConfig: { thinkingBudget: 0 },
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
  snap_notice:
    'Draft a formal written request for a fair hearing (or a plain request for clarification if no denial/reduction is at issue) addressing the specific reason given in the notice, and ask that benefits continue unchanged pending the hearing if the request is made before the effective date.',
  wage_garnishment:
    'Draft a formal written response disputing any inaccuracy found in the red flags, asserting any applicable exemption (e.g. the federal 25%-of-disposable-earnings cap, or exempt benefit income), and requesting documentation verifying the underlying debt.',
  parole_probation:
    'Draft a formal, respectful written response acknowledging the notice, addressing any alleged violation found in the red flags factually, and requesting a hearing or clarification of the specific condition in question, referencing any deadline found.',
  child_support:
    'Draft a formal written response addressing the notice — if it concerns an income withholding order, note any factual dispute found in the red flags (e.g. wrong amount or wrong person); if it concerns an existing order, ask about the process to request a review and adjustment given a change in circumstances.',
  financial_aid_award:
    'Draft a formal written request to the financial aid office — either asking for clarification on which amounts are grants, work-study, or loans if that is unclear from the red flags, or submitting an appeal if a Satisfactory Academic Progress issue or aid reduction is at issue, referencing any deadline found.',
  job_offer_letter:
    'Draft a formal, professional written response to the employer — not a dispute, since an offer letter is not adversarial — either accepting the offer, asking a clarifying question about a term found in the red flags (e.g. an unclear classification, start date, or deadline), or requesting a short extension to decide. Keep the tone collaborative.',
}

export async function draftResponse(rawText, decoded) {
  const startedAt = performance.now()
  const instructions =
    DRAFT_INSTRUCTIONS[decoded.docType] ||
    'Draft a formal, polite response letter addressing the document, acknowledging any deadline and what the recipient intends to do next.'

  const ragMatches = retrieveContext(
    `${rawText} ${decoded.summary} ${decoded.redFlags.map(flagText).join(' ')}`,
    3,
    decoded.docType !== 'unknown' ? decoded.docType : null,
  )
  const referenceBlock = formatReferenceBlock(ragMatches)

  const prompt = `${referenceBlock}Original document:
"""
${truncateForPrompt(rawText)}
"""

Decoded summary: ${decoded.summary}
Red flags: ${decoded.redFlags.map(flagText).join('; ') || 'none'}
Deadline: ${decoded.deadline || 'none found'}

${instructions}
Keep it under 300 words. Leave [Your Name] and [Date] as placeholders for the user to fill in.`

  const result = await withDeadline(draftModel.generateContent(prompt), 'Drafting timed out — check your connection and try again.')
  const draftText = result.response.text()

  const unsupportedClaims = await factCheckDraft(draftText, referenceBlock, rawText)

  return {
    text: draftText,
    telemetry: buildTelemetry(result.response, CLOUD_DRAFT_MODEL, 'ONLY_IN_CLOUD', startedAt),
    ragMatches,
    unsupportedClaims,
  }
}

// Returns an array of unsupported claims (empty = nothing flagged), or null
// if the check itself failed — distinct states, since "null" must not render
// as a false "all clear."
async function factCheckDraft(draftText, referenceBlock, rawText) {
  const prompt = `${referenceBlock}Original document:
"""
${truncateForPrompt(rawText)}
"""

Drafted letter to fact-check:
"""
${draftText}
"""

List any specific factual claims in the drafted letter (amounts, dates, deadlines, legal rights, exemptions, or citations) that are NOT directly supported by either the reference facts above or the original document. Keep each item short (under 15 words). Return an empty array if every claim is supported.`

  try {
    const result = await withDeadline(factCheckModel.generateContent(prompt), 'Fact-check timed out.')
    const parsed = JSON.parse(result.response.text())
    return Array.isArray(parsed.unsupportedClaims) ? parsed.unsupportedClaims : []
  } catch (err) {
    console.warn('Draft fact-check failed, skipping:', err)
    return null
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
      thinkingConfig: { thinkingBudget: 0 },
    },
  },
})

export async function explainDeeper(rawText, decoded) {
  const startedAt = performance.now()
  const ragMatches = retrieveContext(
    `${rawText} ${decoded.summary} ${decoded.redFlags.map(flagText).join(' ')}`,
    3,
    decoded.docType !== 'unknown' ? decoded.docType : null,
  )
  const referenceBlock = formatReferenceBlock(ragMatches)

  const prompt = `${RESPONDER_PERSONA}${urgencyClause(decoded)}

${referenceBlock}Original document:
"""
${truncateForPrompt(rawText)}
"""

Decoded summary: ${decoded.summary}
Red flags: ${decoded.redFlags.map(flagText).join('; ') || 'none'}
Deadline: ${decoded.deadline || 'none found'}

Give the recipient a full plain-English breakdown of this document, going deeper than the summary above: explain exactly what it means for them, why each red flag matters, and a numbered list of concrete next steps they should take and in what order (including who to contact and any deadline to respect). This is not a letter to send — it is an explanation for the recipient themselves. Keep it under 400 words.`

  const result = await withDeadline(explainModel.generateContent(prompt), 'Getting a deeper explanation timed out — check your connection and try again.')
  return {
    text: result.response.text(),
    telemetry: buildTelemetry(result.response, CLOUD_DRAFT_MODEL, 'ONLY_IN_CLOUD', startedAt),
    ragMatches,
  }
}

// Step 2d: user-initiated, cloud-only — compare two saved history entries of
// the same docType (e.g. this month's medical EOB vs. last month's) and list
// concrete discrepancies between them. Needs real cross-document reasoning,
// so this is ONLY_IN_CLOUD like explainModel/draftModel, never on-device.
const compareModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_DRAFT_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: compareSchema,
      maxOutputTokens: 800,
      thinkingConfig: { thinkingBudget: 0 },
    },
  },
})

function formatCompareBlock(label, entry) {
  return `${label}:
Summary: ${entry.summary || 'none'}
Red flags: ${(entry.redFlags || []).map(flagText).join('; ') || 'none'}
Deadline: ${entry.deadline || 'none found'}
Raw text:
"""
${truncateForPrompt(entry.rawText, MAX_PROMPT_CHARS / 2)}
"""`
}

// entryA/entryB: { summary, redFlags, deadline, rawText } for two saved
// history entries of the SAME docType — callers are responsible for that
// restriction and for scrubbing PII before calling this, same as
// draftResponse/explainDeeper.
export async function compareDocuments(entryA, entryB) {
  const startedAt = performance.now()
  const prompt = `${RESPONDER_PERSONA}

You are comparing two documents of the same type, belonging to the same person (e.g. this month's bill vs. last month's), to find concrete discrepancies between them. Only report things that are actually different between the two documents — new or missing charges/line items, amounts that changed, a deadline that moved, or any inconsistency between what the two documents state. Do not give generic advice, and do not repeat things that are the same in both.

${formatCompareBlock('Document A', entryA)}

${formatCompareBlock('Document B', entryB)}

List each concrete discrepancy as a short separate string (e.g. "The $120 lab fee on Document B does not appear on Document A" or "The deadline moved from March 1 to March 15"). If there are no real discrepancies, return an empty array. Respond with ONLY a single valid JSON object matching {"discrepancies": string[], "note": string} — no markdown fences, no extra text. "note" is one short sentence of overall context (e.g. "Document B appears to be a follow-up bill for the same visit with one new charge.").`

  const result = await withDeadline(compareModel.generateContent(prompt), 'Comparing timed out — check your connection and try again.')
  let parsed
  try {
    parsed = JSON.parse(result.response.text())
  } catch (err) {
    throw new Error('Model returned malformed JSON while comparing — try again.')
  }
  return {
    discrepancies: Array.isArray(parsed.discrepancies) ? parsed.discrepancies : [],
    note: parsed.note || '',
    telemetry: buildTelemetry(result.response, CLOUD_DRAFT_MODEL, 'ONLY_IN_CLOUD', startedAt),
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
      thinkingConfig: { thinkingBudget: 0 },
    },
  },
})

// `history` is the prior turns of this conversation, [{question, answer}, ...],
// oldest first. Each turn rebuilds the full prompt (no persistent session
// object — neither ask path here has ever used one), capped to the last 6
// turns so a long thread doesn't grow the prompt unboundedly.
const ASK_HISTORY_LIMIT = 6

// Real tool-calling, not a one-shot text answer: the model can act on the
// conversation instead of only describing what the user should do. Uses the
// SDK's automatic function-calling (a `functionReference` on a declaration
// gets called and looped by the SDK itself -- no manual call/response
// round-trip needed here), so `askModel.generateContent()`'s final
// `response.text()` is already the post-tool-call answer.
function buildAskTools(context) {
  return [
    {
      functionDeclarations: [
        {
          name: 'create_reminder',
          description:
            "Creates a downloadable calendar reminder (.ics file) for a deadline the user needs to act on. Use this when the user asks to be reminded, or asks when something is due and would benefit from a calendar entry.",
          parameters: Schema.object({
            properties: {
              date: Schema.string(),
              title: Schema.string(),
            },
          }),
          functionReference: async ({ date, title }) => {
            downloadDeadlineIcs({ title, deadlineText: date, summary: title })
            return { status: 'A calendar reminder file was downloaded for the user.' }
          },
        },
        {
          name: 'get_history_entry',
          description:
            "Searches the user's saved document history for a prior document matching a description (e.g. \"last month's bill\"), to compare against the current one. Use this when the user asks whether this document differs from a previous one.",
          parameters: Schema.object({
            properties: { query: Schema.string() },
          }),
          functionReference: async ({ query }) => {
            if (!context.uid) return { status: 'No saved history is available.' }
            const all = await fetchAllHistory(context.uid)
            const q = (query || '').toLowerCase()
            const match = all.find(
              (e) => (e.summary || '').toLowerCase().includes(q) || (e.docType || '').toLowerCase().includes(q),
            )
            if (!match) return { status: 'No matching past document was found in history.' }
            return {
              summary: match.summary || '',
              redFlags: (match.redFlags || []).map(flagText),
              deadline: match.deadline || '',
            }
          },
        },
        {
          name: 'send_draft',
          description:
            "Opens an email draft or the device share sheet, pre-filled with the already-drafted response letter. Use this only when the user asks to send, email, or share the drafted letter, and only if one has actually been drafted.",
          parameters: Schema.object({
            properties: { method: Schema.string() },
          }),
          functionReference: async ({ method }) => {
            if (!context.draftText) return { status: 'No drafted letter exists yet to send.' }
            if (method === 'share' && navigator.share) {
              await navigator.share({ text: context.draftText })
              return { status: 'The share sheet was opened with the drafted letter.' }
            }
            const url = `mailto:?subject=${encodeURIComponent('Response letter')}&body=${encodeURIComponent(context.draftText)}`
            window.open(url, '_blank')
            return { status: 'An email draft was opened with the drafted letter.' }
          },
        },
      ],
    },
  ]
}

export async function askQuestion(rawText, decoded, question, history = [], state = null, context = {}) {
  const startedAt = performance.now()
  const ragMatches = retrieveContext(
    `${question} ${decoded.summary}`,
    3,
    decoded.docType !== 'unknown' ? decoded.docType : null,
    state,
  )
  const referenceBlock = formatReferenceBlock(ragMatches)

  const recentHistory = history.slice(-ASK_HISTORY_LIMIT)
  const historyBlock = recentHistory.length
    ? `Conversation so far:\n${recentHistory.map((t) => `Q: ${t.question}\nA: ${t.answer}`).join('\n')}\n\n`
    : ''

  const prompt = `${RESPONDER_PERSONA}${urgencyClause(decoded)}

${referenceBlock}Original document:
"""
${truncateForPrompt(rawText)}
"""

Decoded summary: ${decoded.summary}
Red flags: ${decoded.redFlags.map(flagText).join('; ') || 'none'}
Deadline: ${decoded.deadline || 'none found'}

${historyBlock}The recipient has a specific question about this document: "${question}"

Answer it directly, in plain words, using only what is in the document and the reference facts above. If the document doesn't contain enough information to answer, say so plainly rather than guessing. Keep it under 150 words. If the question asks to be reminded of the deadline, to compare against a past document, or to send/email the drafted letter, use the matching tool instead of just describing what to do.`

  const contents = [{ role: 'user', parts: [{ text: prompt }] }]
  const result = await withDeadline(askWithToolFallback(contents, context), 'Asking timed out — check your connection and try again.')
  return {
    text: result.response.text(),
    telemetry: buildTelemetry(result.response, CLOUD_DRAFT_MODEL, 'ONLY_IN_CLOUD', startedAt),
    ragMatches,
  }
}

// Tool-calling adds real failure modes a plain text call doesn't have (the
// automatic function-calling loop waiting on one of our own functionReference
// callbacks, e.g. a Firestore read in get_history_entry, that's slow or
// stalls). Same race-then-forced-fallback pattern as decodeWithForcedFallback:
// if the tools-enabled call hasn't resolved within ASK_RACE_MS, also try a
// plain no-tools call in parallel and take whichever actually succeeds, so a
// stuck tool call degrades to a normal answer instead of failing outright.
const ASK_RACE_MS = 10000

async function askWithToolFallback(contents, context) {
  const withTools = askModel.generateContent({ contents, tools: buildAskTools(context) })
  const delayedPlain = new Promise((resolve) => setTimeout(resolve, ASK_RACE_MS)).then(() =>
    askModel.generateContent({ contents }),
  )
  try {
    return await Promise.any([withTools, delayedPlain])
  } catch (err) {
    throw err?.errors?.[0] || err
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
      const result = await withDeadline(translateModel.generateContent(prompt), 'Translation timed out — check your connection and try again.')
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
