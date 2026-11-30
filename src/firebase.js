import { initializeApp } from 'firebase/app'
import { getAI, GoogleAIBackend } from 'firebase/ai'
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
} from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getRemoteConfig } from 'firebase/remote-config'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

export const app = initializeApp(firebaseConfig)

// App Check is intentionally NOT initialized here. `self.FIREBASE_APPCHECK_DEBUG_TOKEN
// = true` (the prior setup) generates a new random debug token every page load, which
// can never be pre-registered in the Firebase Console -- token minting always 403s, and
// the client SDK blocks indefinitely waiting for a token that can never successfully
// mint, hanging every decode/draft/ask call with no error. Firebase Console confirms
// App Check is in "Monitoring" mode (not Enforced) for both Firestore and AI Logic, and
// won't auto-enforce AI Logic until Jan 21, 2027 -- so skipping App Check here changes
// nothing about current security posture while fixing a real, live hang. Before AI
// Logic enforcement activates, set this up properly with a real reCAPTCHA v3 site key
// (not debug mode) and register it in Console.

export const ai = getAI(app, { backend: new GoogleAIBackend() })
export const auth = getAuth(app)
export const db = getFirestore(app)
export const remoteConfig = getRemoteConfig(app)

export async function ensureSignedIn() {
  if (!auth.currentUser) {
    await signInAnonymously(auth)
  }
  return auth.currentUser
}

// Notifies on every sign-in/out, not just the initial boot -- lets the app
// react live when a user signs into a real account to sync history across
// devices, without requiring a page reload.
export function watchAuthState(callback) {
  return onAuthStateChanged(auth, callback)
}

export async function signUpWithEmail(email, password) {
  const credential = await createUserWithEmailAndPassword(auth, email, password)
  return credential.user
}

export async function signInWithEmail(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email, password)
  return credential.user
}

// Signs out of the real account and immediately starts a fresh anonymous
// session, so the app is never left with no user at all.
export async function signOutToAnonymous() {
  await signOut(auth)
  const credential = await signInAnonymously(auth)
  return credential.user
}

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email)
}
