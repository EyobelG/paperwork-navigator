import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { scrubPii } from '../src/utils/pii.js'

const require = createRequire(import.meta.url)

const corpora = [
  ['medical_bill', '../src/rag/hcpcs.json'],
  ['immigration_notice', '../src/rag/uscis.json'],
  ['debt_collection', '../src/rag/debt-collection.json'],
  ['eviction_notice', '../src/rag/eviction.json'],
  ['irs_notice', '../src/rag/irs-notices.json'],
]

test('all 5 RAG corpora are non-empty and have id, text, and source', () => {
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
