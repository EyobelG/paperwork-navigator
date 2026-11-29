import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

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
