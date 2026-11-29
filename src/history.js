import { collection, addDoc, query, orderBy, limit, onSnapshot, serverTimestamp } from 'firebase/firestore'
import { db } from './firebase.js'

export function saveEntry(uid, { docType, summary, redFlags, deadline, draft }) {
  return addDoc(collection(db, 'users', uid, 'documents'), {
    docType,
    summary,
    redFlags,
    deadline,
    draft: draft || null,
    createdAt: serverTimestamp(),
  })
}

export function watchHistory(uid, onChange) {
  const q = query(collection(db, 'users', uid, 'documents'), orderBy('createdAt', 'desc'), limit(10))
  return onSnapshot(q, (snap) => {
    onChange(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
  })
}
