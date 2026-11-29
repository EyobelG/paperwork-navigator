// Fast, 100% on-device sparse retrieval using an inverted posting index,
// Okapi BM25 scoring with exact code-token boosting, and bounded LRU memoization.
// Zero network calls, zero external dependencies.
import hcpcs from './hcpcs.json' with { type: 'json' }
import uscis from './uscis.json' with { type: 'json' }
import debtCollection from './debt-collection.json' with { type: 'json' }
import eviction from './eviction.json' with { type: 'json' }
import evictionStateFacts from './eviction-state-facts.json' with { type: 'json' }
import irsNotices from './irs-notices.json' with { type: 'json' }
import snapNotice from './snap-notice.json' with { type: 'json' }
import wageGarnishment from './wage-garnishment.json' with { type: 'json' }
import paroleProbation from './parole-probation.json' with { type: 'json' }
import childSupport from './child-support.json' with { type: 'json' }
import financialAidAward from './financial-aid-award.json' with { type: 'json' }
import jobOfferLetter from './job-offer-letter.json' with { type: 'json' }

// Tag each entry with the docType it belongs to, so retrieval can be scoped
// to the right corpus once a docType is known — otherwise BM25's exact-code
// boost can let an unrelated corpus (e.g. IRS notice codes) outscore the
// actually-relevant one for a document that doesn't use many code-like tokens.
// `state` is an optional second filter dimension (USPS code) for entries that
// only apply to one state, e.g. eviction notice-period statutes; entries with
// no `state` field are treated as federal/general and match any state.
function tag(entries, docType) {
  return entries.map((e) => ({ state: null, ...e, docType }))
}

const CORPUS = [
  ...tag(hcpcs, 'medical_bill'),
  ...tag(uscis, 'immigration_notice'),
  ...tag(debtCollection, 'debt_collection'),
  ...tag(eviction, 'eviction_notice'),
  ...tag(evictionStateFacts, 'eviction_notice'),
  ...tag(irsNotices, 'irs_notice'),
  ...tag(snapNotice, 'snap_notice'),
  ...tag(wageGarnishment, 'wage_garnishment'),
  ...tag(paroleProbation, 'parole_probation'),
  ...tag(childSupport, 'child_support'),
  ...tag(financialAidAward, 'financial_aid_award'),
  ...tag(jobOfferLetter, 'job_offer_letter'),
]

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'is', 'on', 'that',
  'this', 'with', 'as', 'by', 'at', 'from', 'be', 'are', 'was', 'were', 'it',
  'you', 'your', 'i', 'we', 'per', 'into', 'their', 'has', 'have', 'if', 'not',
])

const CODE_TOKEN_RE = /^(?:[a-z]+\d+[a-z0-9]*|\d+[a-z]+[a-z0-9]*)$/
const BM25_K1 = 1.2
const BM25_B = 0.75
const CACHE_LIMIT = 64

function tokenize(text) {
  return (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  )
}

// Build inverted index + BM25 weights once at module load.
const N = CORPUS.length
const docLengths = new Float64Array(N)
const docCodeSets = new Array(N)
const termPostings = new Map() // term -> Array<{ docIndex: number, tf: number }>

let totalLen = 0
for (let i = 0; i < N; i++) {
  const doc = CORPUS[i]
  const combined = `${doc.id || ''} ${doc.title || ''} ${doc.text || ''}`
  const tokens = tokenize(combined)
  docLengths[i] = tokens.length
  totalLen += tokens.length

  const tf = new Map()
  const codes = new Set()
  for (const t of tokens) {
    tf.set(t, (tf.get(t) || 0) + 1)
    if (CODE_TOKEN_RE.test(t)) codes.add(t)
  }
  docCodeSets[i] = codes

  for (const [term, count] of tf) {
    let list = termPostings.get(term)
    if (!list) {
      list = []
      termPostings.set(term, list)
    }
    list.push({ docIndex: i, tf: count })
  }
}

const avgDocLen = totalLen / (N || 1)

// Precompute BM25 contribution per posting so query-time scoring is a single multiply-add.
const weightedPostings = new Map() // term -> Array<{ docIndex: number, weight: number }>
for (const [term, list] of termPostings) {
  const df = list.length
  const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
  const isCode = CODE_TOKEN_RE.test(term)
  const codeBoost = isCode ? 2.2 : 1.0

  weightedPostings.set(
    term,
    list.map(({ docIndex, tf }) => {
      const dl = docLengths[docIndex] || 1
      const normTf = (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + (BM25_B * dl) / avgDocLen))
      return { docIndex, weight: idf * normTf * codeBoost }
    }),
  )
}

// Reusable typed score buffer + bounded LRU query cache.
const scoreBuffer = new Float64Array(N)
const queryCache = new Map()

/**
 * Retrieve the topK most relevant reference facts from the curated
 * knowledge base using inverted-index BM25 + exact code boosting + LRU cache.
 */
export function retrieveContext(queryText, topK = 3, docTypeFilter = null, stateFilter = null) {
  if (!queryText || topK <= 0) return []
  const queryTokens = tokenize(queryText)
  if (queryTokens.length === 0) return []

  // Deduplicate query terms while preserving order for cache key stability.
  const uniqueTerms = [...new Set(queryTokens)]
  const cacheKey = `${topK}:${docTypeFilter || 'all'}:${stateFilter || 'all'}:${uniqueTerms.join(' ')}`
  const cached = queryCache.get(cacheKey)
  if (cached) {
    queryCache.delete(cacheKey)
    queryCache.set(cacheKey, cached)
    return cached
  }

  const touched = []
  for (const term of uniqueTerms) {
    const postings = weightedPostings.get(term)
    if (!postings) continue
    for (let j = 0; j < postings.length; j++) {
      const { docIndex, weight } = postings[j]
      if (docTypeFilter && CORPUS[docIndex].docType !== docTypeFilter) continue
      // A state-scoped fact only applies if it matches the selected state;
      // facts with no state (federal/general) always stay eligible.
      if (stateFilter && CORPUS[docIndex].state && CORPUS[docIndex].state !== stateFilter) continue
      if (scoreBuffer[docIndex] === 0) touched.push(docIndex)
      scoreBuffer[docIndex] += weight
    }
  }

  // Pick topK via partial selection without sorting the whole corpus, then zero out buffer.
  const top = []
  for (let i = 0; i < touched.length; i++) {
    const docIndex = touched[i]
    const score = scoreBuffer[docIndex]
    scoreBuffer[docIndex] = 0

    if (top.length < topK) {
      top.push({ docIndex, score })
      top.sort((a, b) => b.score - a.score)
    } else if (score > top[top.length - 1].score) {
      top[top.length - 1] = { docIndex, score }
      top.sort((a, b) => b.score - a.score)
    }
  }

  const results = top.map((item) => CORPUS[item.docIndex])
  if (queryCache.size >= CACHE_LIMIT) {
    const oldestKey = queryCache.keys().next().value
    queryCache.delete(oldestKey)
  }
  queryCache.set(cacheKey, results)
  return results
}

/** Format retrieved chunks as a labeled block to prepend to a prompt. */
export function formatReferenceBlock(chunks) {
  if (!chunks || chunks.length === 0) return ''
  const lines = chunks.map((c) => `- ${c.text} (source: ${c.source})`)
  return `Reference facts that may be relevant (use them to ground your answer if applicable, ignore if not relevant):\n${lines.join('\n')}\n\n`
}
