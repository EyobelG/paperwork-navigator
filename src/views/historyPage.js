import { fetchAllHistory, deleteEntry, deleteAllHistory, updateEntry } from '../history.js'
import { navigate } from '../router.js'
import { state } from '../state.js'
import { describeDocType } from './home.js'
import { compareDocuments, flagText } from '../ai.js'
import { scrubPii } from '../utils/pii.js'

export function renderHistoryPage(container) {
  container.innerHTML = `
    <main class="shell page-shell">
      <header class="page-header">
        <span class="eyebrow">Your documents</span>
        <h1>History</h1>
        <p class="tag">Everything you've decoded, stored under your private anonymous session. Nothing here is shared with anyone else.</p>
      </header>

      <div class="history-toolbar">
        <input id="historySearch" type="search" placeholder="Search by type or summary…" class="history-search" />
        <button id="compareModeBtn" class="secondary" type="button">Compare two documents</button>
        <button id="deleteAllBtn" class="danger-btn" type="button">Delete all my data</button>
      </div>

      <div id="compareBar" class="history-toolbar hidden">
        <span id="compareCount" class="status"></span>
        <button id="compareBtn" class="secondary" type="button" disabled>Compare selected</button>
      </div>

      <div id="compareResult" class="draft-folder hidden">
        <div class="draft-folder-tab">
          <span>Comparison</span>
        </div>
        <div id="compareOutput"></div>
      </div>

      <p class="status" id="historyStatus"></p>
      <ul id="historyFullList" class="history-full-list"></ul>

      <p class="page-back"><a href="#/">← Back to the decoder</a></p>
    </main>
  `

  wireHistoryPage()
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function wireHistoryPage() {
  const el = (id) => document.getElementById(id)
  const statusEl = el('historyStatus')
  let allEntries = []
  let compareMode = false
  const selectedIds = new Set()

  function setStatus(msg) {
    statusEl.textContent = msg
  }

  function updateCompareBar() {
    el('compareCount').textContent =
      selectedIds.size === 2
        ? '2 selected — ready to compare.'
        : `${selectedIds.size} selected (pick exactly 2 of the same document type).`
    el('compareBtn').disabled = selectedIds.size !== 2
  }

  function render(entries) {
    el('historyFullList').innerHTML =
      entries
        .map(
          (e) => `
      <li class="history-full-card" data-id="${e.id}">
        ${
          compareMode
            ? `<label class="compare-checkbox-label"><input type="checkbox" class="compare-checkbox" data-id="${e.id}" ${selectedIds.has(e.id) ? 'checked' : ''} /></label>`
            : ''
        }
        <div class="history-full-main">
          <span class="history-pill">${escapeHtml(describeDocType(e.docType))}</span>
          <p class="history-full-summary">${escapeHtml(e.summary)}</p>
          ${e.deadline ? `<p class="history-full-deadline">Deadline: ${escapeHtml(e.deadline)}</p>` : ''}
        </div>
        <div class="history-full-outcome">
          <button type="button" class="outcome-btn ${e.outcome === 'worked' ? 'active' : ''}" data-action="outcome-worked">This worked</button>
          <button type="button" class="outcome-btn ${e.outcome === 'did_not_work' ? 'active' : ''}" data-action="outcome-failed">Didn't work</button>
        </div>
        <div class="history-full-actions">
          <button type="button" class="secondary" data-action="load">Load</button>
          <button type="button" class="danger-btn-outline" data-action="delete">Delete</button>
        </div>
      </li>`,
        )
        .join('') || '<li class="history-empty">No documents yet.</li>'
  }

  if (!state.uid) {
    setStatus('Signing in…')
    return
  }

  setStatus('Loading your documents…')
  try {
    allEntries = await fetchAllHistory(state.uid)
    render(allEntries)
    setStatus(allEntries.length ? `${allEntries.length} document${allEntries.length === 1 ? '' : 's'}.` : '')
  } catch (err) {
    console.error(err)
    setStatus(`Could not load history: ${err.message}`)
  }

  el('historySearch').addEventListener('input', (event) => {
    const q = event.target.value.trim().toLowerCase()
    const filtered = q
      ? allEntries.filter(
          (e) => describeDocType(e.docType).toLowerCase().includes(q) || (e.summary || '').toLowerCase().includes(q),
        )
      : allEntries
    render(filtered)
  })

  el('compareModeBtn').addEventListener('click', () => {
    compareMode = !compareMode
    el('compareModeBtn').textContent = compareMode ? 'Cancel compare' : 'Compare two documents'
    el('compareBar').classList.toggle('hidden', !compareMode)
    if (!compareMode) {
      selectedIds.clear()
      el('compareResult').classList.add('hidden')
    }
    updateCompareBar()
    render(allEntries)
  })

  el('historyFullList').addEventListener('change', (event) => {
    if (!event.target.classList.contains('compare-checkbox')) return
    const id = event.target.dataset.id
    if (event.target.checked) {
      selectedIds.add(id)
    } else {
      selectedIds.delete(id)
    }
    updateCompareBar()
  })

  function scrubEntryForCompare(e) {
    return {
      summary: scrubPii(e.summary || '').scrubbedText,
      redFlags: (e.redFlags || []).map((f) => scrubPii(flagText(f)).scrubbedText),
      deadline: scrubPii(e.deadline || '').scrubbedText,
      rawText: scrubPii(e.rawText || '').scrubbedText,
    }
  }

  el('compareBtn').addEventListener('click', async () => {
    if (selectedIds.size !== 2) return
    const [idA, idB] = Array.from(selectedIds)
    const entryA = allEntries.find((e) => e.id === idA)
    const entryB = allEntries.find((e) => e.id === idB)
    if (!entryA || !entryB) return

    const resultEl = el('compareResult')
    const outputEl = el('compareOutput')
    resultEl.classList.remove('hidden')

    if (entryA.docType !== entryB.docType) {
      outputEl.innerHTML = `<p class="status">These are different document types (${escapeHtml(describeDocType(entryA.docType))} vs. ${escapeHtml(describeDocType(entryB.docType))}) — comparison only works between two documents of the same type.</p>`
      return
    }

    outputEl.innerHTML = '<p class="status">Comparing documents in the cloud…</p>'
    el('compareBtn').disabled = true
    try {
      const result = await compareDocuments(scrubEntryForCompare(entryA), scrubEntryForCompare(entryB))
      outputEl.innerHTML = result.discrepancies.length
        ? `<ul class="compare-discrepancies">${result.discrepancies.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>${
            result.note ? `<p class="status">${escapeHtml(result.note)}</p>` : ''
          }`
        : `<p class="status">${escapeHtml(result.note) || 'No discrepancies found between these two documents.'}</p>`
    } catch (err) {
      console.error(err)
      outputEl.innerHTML = `<p class="status">Could not compare documents: ${escapeHtml(err.message)}</p>`
    } finally {
      el('compareBtn').disabled = selectedIds.size !== 2
    }
  })

  el('historyFullList').addEventListener('click', async (event) => {
    const card = event.target.closest('.history-full-card')
    if (!card) return
    const id = card.dataset.id
    const entry = allEntries.find((e) => e.id === id)
    if (!entry) return

    const action = event.target.dataset.action
    if (action === 'load') {
      sessionStorage.setItem('pn_pending_load', entry.rawText || entry.summary || '')
      navigate('/')
      return
    }
    if (action === 'delete') {
      try {
        await deleteEntry(state.uid, id)
        allEntries = allEntries.filter((e) => e.id !== id)
        selectedIds.delete(id)
        updateCompareBar()
        render(allEntries)
        setStatus('Document deleted.')
      } catch (err) {
        console.error(err)
        setStatus(`Could not delete: ${err.message}`)
      }
      return
    }
    if (action === 'outcome-worked' || action === 'outcome-failed') {
      const outcome = action === 'outcome-worked' ? 'worked' : 'did_not_work'
      const nextOutcome = entry.outcome === outcome ? null : outcome
      try {
        await updateEntry(state.uid, id, { outcome: nextOutcome })
        entry.outcome = nextOutcome
        render(allEntries)
      } catch (err) {
        console.error(err)
        setStatus(`Could not update: ${err.message}`)
      }
    }
  })

  let confirmingDeleteAll = false
  const deleteAllBtn = el('deleteAllBtn')
  deleteAllBtn.addEventListener('click', async () => {
    if (!confirmingDeleteAll) {
      confirmingDeleteAll = true
      deleteAllBtn.textContent = 'Click again to permanently delete everything'
      setTimeout(() => {
        confirmingDeleteAll = false
        deleteAllBtn.textContent = 'Delete all my data'
      }, 4000)
      return
    }
    confirmingDeleteAll = false
    deleteAllBtn.disabled = true
    try {
      const count = await deleteAllHistory(state.uid)
      allEntries = []
      selectedIds.clear()
      updateCompareBar()
      render(allEntries)
      setStatus(`Deleted ${count} document${count === 1 ? '' : 's'}.`)
      deleteAllBtn.textContent = 'Delete all my data'
    } catch (err) {
      console.error(err)
      setStatus(`Could not delete all: ${err.message}`)
      deleteAllBtn.textContent = 'Delete all my data'
    } finally {
      deleteAllBtn.disabled = false
    }
  })
}
