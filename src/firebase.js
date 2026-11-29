import { initializeApp } from 'firebase/app'
import { getAI, GoogleAIBackend } from 'firebase/ai'
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check'
import { getAuth, signInAnonymously } from 'firebase/auth'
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

// App Check debug token — explicitly accepted in hackathon submissions per the
// contest rules, and avoids needing a production reCAPTCHA Enterprise site key
// for a short-lived hackathon build. Register the printed token in the
// Firebase Console under App Check > Manage debug tokens.
self.FIREBASE_APPCHECK_DEBUG_TOKEN = true

export const appCheck = initializeAppCheck(app, {
  provider: new ReCaptchaV3Provider('unused-in-debug-mode'),
  isTokenAutoRefreshEnabled: true,
})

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
