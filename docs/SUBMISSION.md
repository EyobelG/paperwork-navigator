# Paperwork Navigator — Devpost Submission

## What It Does

Paperwork Navigator decodes high-stakes official documents that ordinary people are expected to understand and act on under tight deadlines:
- **Medical bills & insurance Explanations of Benefits (EOBs)**
- **Immigration notices** (such as USCIS Form I-797 Request for Evidence letters)
- **Debt collection letters** (FDCPA validation & dispute rights)
- **Eviction notices** (CFPB/HUD & Fair Housing Act guidance)
- **IRS notices** (CP14, CP2000, CP504, CP91)

Users paste text, upload a photo, or drop a PDF (parsed locally in the browser) and immediately receive a plain-English breakdown: document type, summary, red flags grounded in public-domain reference facts, and any extracted response deadline (with 1-click `.ics` calendar export). They can listen to the summary read aloud or translated on the fly into 10 languages. When ready to act, they can opt in to generate a structured, formal dispute, validation, or response letter—with automatic on-device PII redaction before cloud drafting.

## How Firebase AI Logic Is Used

Paperwork Navigator is a **multi-platform (Web + iOS)** application built around a two-stage **Firebase AI Logic hybrid inference** pipeline paired with an **on-device BM25 RAG layer**:

1. **Step 1 — On-Device-First Triage (`PREFER_ON_DEVICE`):**
   - **Web (Chrome):** Runs Gemini Nano locally via `firebase/ai` (`InferenceMode.PREFER_ON_DEVICE`), with automatic cloud fallback to `gemini-3.5-flash-lite`.
   - **iOS (`ios/PaperworkNavigator`):** Integrates **Apple Foundation Models** (`SystemLanguageModel.default` + `LanguageModelSession`) for on-device execution when available, seamlessly falling back to `gemini-3.5-flash-lite` via `FirebaseAILogic` (`ai.geminiLanguageModel(name:)`).
   - **On-Device RAG & Parsing:** Both platforms share the same 5 public-domain JSON corpora (`src/rag/*.json`) scored locally via an inverted-index Okapi BM25 retriever, plus client-side PDF parsing (`pdfjs-dist` on Web; `PDFKit` + `Vision` OCR on iOS). The UI surfaces live telemetry showing which path ran.
2. **Step 2 — Opt-In Cloud Drafting (`ONLY_IN_CLOUD` with `gemini-3.8-flash`):**
   Drafting a formal insurance appeal, FDCPA debt validation letter, IRS CP2000 response, or USCIS RFE response requires deeper reasoning and stricter structural adherence. Only when the user explicitly opts in—and when enabled by a **Firebase Remote Config** feature flag—does the app invoke `gemini-3.8-flash` in `ONLY_IN_CLOUD` mode, after masking sensitive IDs (SSNs, EINs, phone numbers, account numbers) locally on-device.

Around the AI pipeline:
- **Firebase Anonymous Authentication** creates a zero-friction per-browser session.
- **Cloud Firestore** persists per-user document history (`users/{uid}/documents`, enforced by Firestore security rules), powering both the home widget and the searchable `#/history` dashboard.
- **Firebase App Check** protects backend calls (configured with a debug token for hackathon evaluation, as permitted by the rules).
- **Firebase Remote Config** gates the Step 2 cloud-drafting flow.

## Why It Matters

Confusing official paperwork carries immediate financial and legal consequences. According to a **2026 Pew Research Center** survey, **73% of Americans** say healthcare affordability is a "very big problem" facing the nation—ahead of inflation and the deficit. Unexpected medical bills go unchallenged because patients cannot parse billing codes or spot duplicate charges before collection deadlines pass; debt collectors, eviction notices, IRS CP2000 notices, and USCIS RFEs carry similarly unforgiving deadlines.

By keeping retrieval and initial triage local by default—and reserving cloud inference strictly for explicit, PII-scrubbed formal drafting—Paperwork Navigator turns Firebase AI Logic's hybrid model into a practical privacy and capability boundary for people navigating high-stakes bureaucracy alone.
