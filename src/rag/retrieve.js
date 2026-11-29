// Lightweight, fully on-device sparse retrieval (TF-IDF cosine scoring) over
// a small curated knowledge base of CMS HCPCS Level II codes and USCIS
// policy facts. No network call, no embeddings API -- this keeps retrieval
// private and consistent with the app's on-device-first story.
import hcpcs from './hcpcs.json'
import uscis from './uscis.json'
import debtCollection from './debt-collection.json'
import eviction from './eviction.json'
import irsNotices from './irs-notices.json'

const CORPUS = [...hcpcs, ...uscis, ...debtCollection, ...eviction, ...irsNotices]

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'is', 'on', 'that',
  'this', 'with', 'as', 'by', 'at', 'from', 'be', 'are', 'was', 'were', 'it',
  'you', 'your', 'i', 'we', 'per', 'into', 'their', 'has', 'have', 'if', 'not',
])

function tokenize(text) {
  return (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  )
}

// Build document frequency + per-doc term frequency once at module load.
const docTokens = CORPUS.map((doc) => tokenize(doc.text))
const docFreq = new Map()
for (const tokens of docTokens) {
  for (const term of new Set(tokens)) {
    docFreq.set(term, (docFreq.get(term) || 0) + 1)
  }
}
const N = CORPUS.length

function idf(term) {
  const df = docFreq.get(term) || 0
  return Math.log((N + 1) / (df + 1)) + 1
}

function tfidfVector(tokens) {
  const tf = new Map()
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1)
  const vec = new Map()
  for (const [term, count] of tf) {
    vec.set(term, (count / tokens.length) * idf(term))
  }
  return vec
}

const docVectors = docTokens.map(tfidfVector)
const docNorms = docVectors.map((vec) => Math.sqrt([...vec.values()].reduce((s, v) => s + v * v, 0)) || 1)

function cosineSim(queryVec, queryNorm, docVec, docNorm) {
  let dot = 0
  for (const [term, qv] of queryVec) {
    const dv = docVec.get(term)
    if (dv) dot += qv * dv
  }
  return dot / (queryNorm * docNorm || 1)
}

/**
 * Retrieve the topK most relevant reference facts from the curated
 * HCPCS/USCIS knowledge base for the given document text. Pure keyword
 * (TF-IDF) scoring, runs entirely on-device, no network call.
 */
export function retrieveContext(queryText, topK = 3) {
  const queryTokens = tokenize(queryText)
  if (queryTokens.length === 0) return []
  const queryVec = tfidfVector(queryTokens)
  const queryNorm = Math.sqrt([...queryVec.values()].reduce((s, v) => s + v * v, 0)) || 1

  const scored = CORPUS.map((doc, i) => ({
    doc,
    score: cosineSim(queryVec, queryNorm, docVectors[i], docNorms[i]),
  }))

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((s) => s.doc)
}

/** Format retrieved chunks as a labeled block to prepend to a prompt. */
export function formatReferenceBlock(chunks) {
  if (!chunks || chunks.length === 0) return ''
  const lines = chunks.map((c) => `- ${c.text} (source: ${c.source})`)
  return `Reference facts that may be relevant (use them to ground your answer if applicable, ignore if not relevant):\n${lines.join('\n')}\n\n`
}
