# Paperwork Navigator — 3-Minute Demo Video Script & Shot List

**Target Runtime:** 3:00 (180 seconds)
**Format:** Screen recording + crisp voiceover (no background music overpowering speech; keep DevTools Network tab visible during Step 1 to prove zero cloud calls).

---

## 0:00 – 0:25 | The Problem (25s)
- **Visual:** Split-screen or quick cuts of two real-looking sample documents: a dense hospital EOB with CPT codes/duplicate line items, and a USCIS Form I-797 Request for Evidence (RFE) letter. Overlay a clean callout: *"73% of Americans call healthcare-cost affordability a 'very big problem' (Pew Research, 2026)."*
- **Voiceover:** "Every year, millions of people are handed documents they can't afford to misunderstand: surprise medical bills, insurance EOBs, and immigration notices like USCIS Form I-797 RFEs. They're dense, time-sensitive, and full of high-stakes jargon—and most people have no one to explain them. Paperwork Navigator fixes that using Firebase AI Logic hybrid inference."

---

## 0:25 – 0:55 | Architecture & Privacy Boundary (30s)
- **Visual:** Clean architecture diagram or app landing screen showing the two-step flow:
  - Step 1: On-Device (`PREFER_ON_DEVICE` / Gemini Nano in Chrome)
  - Step 2: Opt-In Cloud (`ONLY_IN_CLOUD` / `gemini-4-hydrogen`, gated by Remote Config)
- **Voiceover:** "Medical and immigration records are deeply personal. So instead of sending everything straight to the cloud, Paperwork Navigator splits the work across two modes in Firebase AI Logic. Step 1 runs locally on Gemini Nano in Chrome with `PREFER_ON_DEVICE`—nothing leaves the machine. Step 2 only runs in the cloud with `gemini-4-hydrogen` when the user explicitly opts in to draft a formal response."

---

## 0:55 – 1:45 | Live Demo — Medical Bill / EOB & On-Device Triage (50s)
- **Visual:**
  - Open Paperwork Navigator in Chrome with DevTools **Network tab open and cleared**.
  - Paste or load a sample medical bill / EOB containing a duplicate charge and a 30-day appeal window.
  - Click **Analyze**. Show the classification (`Medical Bill / EOB`), plain-English summary, extracted deadline, and red-flag alert highlighting the duplicate line item.
  - Pan briefly to the DevTools Network tab showing **zero AI API requests** made for Step 1.
- **Voiceover:** "Let's test a medical EOB. I've got Chrome DevTools open on the Network tab. When I run the initial analysis, Gemini Nano runs locally via `PREFER_ON_DEVICE`. In seconds, it classifies the document, writes a plain-English summary, extracts the appeal deadline, and flags a duplicate billing line item. Look at the Network tab: zero document data left the device."

---

## 1:45 – 2:30 | Live Demo — Opt-In Cloud Drafting & Immigration RFE (45s)
- **Visual:**
  - Switch to a sample **USCIS Form I-797 RFE** notice (or click **Draft Response** on the medical EOB, then show the RFE flow—keep transitions tight).
  - Show the Remote Config-gated **Draft Formal Letter** button. Click it to opt in.
  - Show the Network tab firing the Firebase AI Logic `ONLY_IN_CLOUD` call (`gemini-4-hydrogen`) protected by App Check.
  - Scroll through the generated formal response letter (clear structure, references the flagged missing evidence / billing dispute points and deadline).
- **Voiceover:** "Spotting the issue is only half the job—writing a formal insurance appeal or a USCIS RFE response requires deeper reasoning. When the user opts in—and when the Remote Config feature flag is enabled—Paperwork Navigator calls `gemini-4-hydrogen` using `ONLY_IN_CLOUD` mode, protected by Firebase App Check. Here, it turns a confusing Form I-797 RFE into a structured, ready-to-review response letter."

---

## 2:30 – 3:00 | Persistence, Stack & Close (30s)
- **Visual:**
  - Open the **History** panel showing saved analyses in **Cloud Firestore** under the user's **Anonymous Auth** session.
  - End on the app's clean summary screen / title card: *Paperwork Navigator — #BuildHybridAI 2026*.
- **Voiceover:** "Each session is backed by Firebase Anonymous Auth so users don't hit a signup wall, with their document history saved to Cloud Firestore. By pairing on-device Gemini Nano for private triage with `gemini-4-hydrogen` for opt-in formal drafting, Paperwork Navigator turns Firebase AI Logic into a practical tool for navigating high-stakes paperwork. Thanks for watching."
