import {
  collection,
  addDoc,
  query,
  orderBy,
  limit,
  onSnapshot,
  getDocs,
  deleteDoc,
  doc,
  serverTimestamp,
} from 'firebase/firestore'
import { db } from './firebase.js'

export function saveEntry(uid, { docType, summary, redFlags, deadline, rawText, draft }) {
  return addDoc(collection(db, 'users', uid, 'documents'), {
    docType,
    summary,
    redFlags,
    deadline,
    rawText: rawText || '',
    draft: draft || null,
    createdAt: serverTimestamp(),
  })
}

export function watchHistory(uid, onChange, maxEntries = 10) {
  const q = query(collection(db, 'users', uid, 'documents'), orderBy('createdAt', 'desc'), limit(maxEntries))
  return onSnapshot(q, (snap) => {
    onChange(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
  })
}

export async function fetchAllHistory(uid) {
  const q = query(collection(db, 'users', uid, 'documents'), orderBy('createdAt', 'desc'))
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}

export function deleteEntry(uid, docId) {
  return deleteDoc(doc(db, 'users', uid, 'documents', docId))
}

export async function deleteAllHistory(uid) {
  const entries = await fetchAllHistory(uid)
  await Promise.all(entries.map((e) => deleteEntry(uid, e.id)))
  return entries.length
}
