import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { scrubPii } from '../src/utils/pii.js'
import { retrieveContext } from '../src/rag/retrieve.js'
import { reminderOffsetForDaysUntil } from '../src/utils/notify.js'

const require = createRequire(import.meta.url)

const corpora = [
  ['medical_bill', '../src/rag/hcpcs.json'],
  ['immigration_notice', '../src/rag/uscis.json'],
  ['debt_collection', '../src/rag/debt-collection.json'],
  ['eviction_notice', '../src/rag/eviction.json'],
  ['eviction_notice (state facts)', '../src/rag/eviction-state-facts.json'],
  ['irs_notice', '../src/rag/irs-notices.json'],
  ['snap_notice', '../src/rag/snap-notice.json'],
  ['wage_garnishment', '../src/rag/wage-garnishment.json'],
  ['parole_probation', '../src/rag/parole-probation.json'],
  ['child_support', '../src/rag/child-support.json'],
  ['financial_aid_award', '../src/rag/financial-aid-award.json'],
  ['job_offer_letter', '../src/rag/job-offer-letter.json'],
]

test('all RAG corpora are non-empty and have id, text, and source', () => {
  for (const [docType, path] of corpora) {
    const entries = require(path)
    assert.ok(Array.isArray(entries) && entries.length > 0, `${docType} corpus should be non-empty`)
    for (const entry of entries) {
      assert.ok(typeof entry.id === 'string' && entry.id.length > 0, `${docType} entry missing id`)
      assert.ok(typeof entry.text === 'string' && entry.text.length > 0, `${docType} entry missing text`)
      assert.ok(typeof entry.source === 'string' && entry.source.length > 0, `${docType} entry missing source`)
    }
  }
})

test('scrubPii redacts SSNs, emails, phones, and account numbers', () => {
  const input = 'SSN: 123-45-6789, Email: alex@example.com, Phone: 617-555-0199, Account: 987654321'
  const out = scrubPii(input)
  assert.ok(out.count >= 3)
  assert.ok(!out.scrubbedText.includes('123-45-6789'))
  assert.ok(!out.scrubbedText.includes('alex@example.com'))
})

test('retrieveContext falls back to federal-only eviction facts when no state is given', () => {
  const results = retrieveContext('notice to pay rent or quit', 10, 'eviction_notice')
  assert.ok(results.length > 0)
  assert.ok(results.every((r) => r.docType === 'eviction_notice'))
})

test('retrieveContext scopes eviction facts to the selected state without excluding federal facts', () => {
  const results = retrieveContext('notice to pay rent or quit before eviction', 10, 'eviction_notice', 'CA')
  assert.ok(results.length > 0)
  assert.ok(results.every((r) => !r.state || r.state === 'CA'))
  const caOnly = results.some((r) => r.state === 'CA')
  assert.ok(caOnly, 'expected at least one CA-specific fact to be retrievable')
})

test('reminderOffsetForDaysUntil steps through 1d/3d/7d thresholds exactly once each as a deadline approaches', () => {
  assert.equal(reminderOffsetForDaysUntil(10), undefined, 'too far out, no reminder yet')
  assert.equal(reminderOffsetForDaysUntil(7), 7, 'enters the 7-day window')
  assert.equal(reminderOffsetForDaysUntil(5), 7, 'still in the 7-day window, same bucket')
  assert.equal(reminderOffsetForDaysUntil(3), 3, 'enters the 3-day window')
  assert.equal(reminderOffsetForDaysUntil(1), 1, 'enters the 1-day window')
  assert.equal(reminderOffsetForDaysUntil(0), 1, 'still within 1 day')
  assert.equal(reminderOffsetForDaysUntil(-1), undefined, 'deadline already passed')
})
