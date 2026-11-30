# Paperwork Navigator — 3-Minute Demo Video Script & Shot List

**Target Runtime:** 3:00 (180 seconds)
**Format:** Screen recording (web in Chrome DevTools open on Network tab; iOS Simulator or device) + crisp voiceover (no background music overpowering speech).

---

## 0:00 – 0:20 | The Problem (20s)
- **Visual:** Quick cuts across a few real-looking sample documents: a dense hospital EOB, an eviction notice, a USCIS RFE letter. Overlay: *"73% of Americans call healthcare-cost affordability a 'very big problem' (Pew Research, 2026)."*
- **Voiceover:** "Every year, millions of people get handed documents they can't afford to misunderstand — medical bills, eviction notices, immigration paperwork. Dense, time-sensitive, and written for lawyers, not for the person standing in their kitchen trying to figure out if a charge is real. Paperwork Navigator fixes that, on Web and iOS, using Firebase AI Logic hybrid inference."

---

## 0:20 – 0:45 | Architecture & Privacy Boundary (25s)
- **Visual:** App landing screen / a clean two-step diagram:
  - Step 1: On-Device First (`PREFER_ON_DEVICE` — Gemini Nano in Chrome, Apple Foundation Models on iOS)
  - Step 2: Opt-In Cloud (`ONLY_IN_CLOUD` / `gemini-3.5-flash-lite`, gated by Firebase Remote Config)
- **Voiceover:** "Medical and immigration records are deeply personal, so the work is split across two modes in Firebase AI Logic. Step 1 runs entirely on-device — Gemini Nano in Chrome, Apple Foundation Models on iOS — nothing leaves the device. Step 2 only calls the cloud when the user explicitly opts in to draft a formal response, after on-device PII scrubbing."

---

## 0:45 – 1:25 | Live Demo — Web: Decode, Confidence, Draft, Self-Critique (40s)
- **Visual:**
  - Chrome, DevTools Network tab open and cleared. Paste a sample medical bill with a duplicate charge and a close deadline.
  - Click **Decode instantly**. Show: document type, summary, red flags — point out the **urgency badge** ("Urgent — 2 days left") next to the heading, and a red flag tagged **"uncertain"** in muted color next to the ones stated with full confidence.
  - Pan to the Network tab: zero AI API requests for this step.
  - Click **Draft a response letter**. Show the drafted letter appear, then the **fact-check line beneath it** ("✓ Fact-checked against your sources" or a flagged unsupported claim) — call this out explicitly as a second, independent model pass re-checking the draft against the retrieved reference facts.
- **Voiceover:** "Decoding a medical bill: Gemini Nano runs locally, classifies it, writes a plain-English summary, and flags red flags — each one tagged with how confident the model actually is, so an uncertain inference never reads with the same authority as a stated fact. Notice the urgency badge: a qualitative read on how time-sensitive this is, computed locally, not another AI call. Zero data left the device for this step. When I ask for a drafted letter, the cloud model steps in — and a second, independent call re-checks that exact draft against the same grounded facts, flagging anything it can't support. That's a real critique loop, not just one model talking to itself."

---

## 1:25 – 1:55 | Live Demo — iOS: Apple Foundation Models + Voice Input (30s)
- **Visual:**
  - iOS Simulator or device. Open the app, switch to an eviction notice sample.
  - Tap the mic button on the document field, speak a short description of the problem, show the live transcript filling the text editor.
  - Tap decode — show the same confidence-tagged red flags and urgency badge rendering natively in SwiftUI, sourced from Apple Foundation Models on-device.
- **Voiceover:** "The same hybrid pipeline runs natively on iOS with Apple Foundation Models, falling back to Firebase AI Logic in the cloud when needed. And since a lot of the people this app is actually for are more comfortable speaking than typing, you can describe the problem by voice instead."

---

## 1:55 – 2:20 | Cross-Platform Account Sync (25s)
- **Visual:**
  - On web, open the History page, sign in with a real account (not anonymous).
  - On iOS, sign into the *same* account.
  - Show the same decoded history entries appearing on both — the eviction notice just decoded on iOS now visible in the web history list.
- **Voiceover:** "By default, everything stays anonymous and private to one device — zero sign-up. But sign into an optional account, on either platform, and your history syncs across both — same Firebase project, same security rule, no new backend. This is what makes a single hybrid SDK across Web and iOS actually worth building."

---

## 2:20 – 2:45 | Cross-Document Comparison (25s)
- **Visual:** History page/tab, select two saved documents of the same type (e.g. two monthly medical bills), tap **Compare**. Show the discrepancy list appear — a new charge, a changed amount.
- **Voiceover:** "And because this app remembers your history, it can compare two documents directly — this month's bill against last month's — and call out exactly what changed, grounded in both documents, not a guess."

---

## 2:45 – 3:00 | Close (15s)
- **Visual:** App's clean summary screen / title card: *Paperwork Navigator — #BuildHybridAI 2026*.
- **Voiceover:** "On-device Gemini Nano and Apple Foundation Models for private, instant triage. Cloud Gemini, opt-in, fact-checked, for the one step that's worth it. Firestore, Auth, App Check, and Remote Config tying it together — on Web and iOS alike. Thanks for watching."
