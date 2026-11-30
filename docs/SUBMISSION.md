# Paperwork Navigator — Devpost Submission

## What It Does

Paperwork Navigator decodes high-stakes official documents that ordinary people are expected to understand and act on under tight deadlines, across 11 document types:
- **Medical bills & insurance Explanations of Benefits (EOBs)**
- **Immigration notices** (such as USCIS Form I-797 Request for Evidence letters)
- **Debt collection letters** (FDCPA validation & dispute rights)
- **Eviction notices** (CFPB/HUD & Fair Housing Act guidance, plus state-specific notice-period statutes for CA/TX/NY/FL)
- **IRS notices** (CP14, CP2000, CP504, CP91)
- **SNAP/benefits notices** (fair hearing rights, continued benefits, overpayment appeals)
- **Wage garnishment notices** (federal exemption caps, protected benefit income)
- **Parole/probation notices** (due-process minimums for revocation hearings)
- **Child support notices** (passport denial thresholds, order modification, contesting income withholding)
- **Financial aid award letters** (grant vs. loan clarity, Satisfactory Academic Progress appeals)
- **Job offer letters** (FLSA exempt/nonexempt classification)

Users paste text, upload a photo, or drop a PDF (parsed locally in the browser) and immediately receive a plain-English breakdown: document type, summary, red flags grounded in public-domain reference facts, and any extracted response deadline (with 1-click `.ics` calendar export, plus 7/3/1-day-ahead reminders). An OCR correction loop lets the user review and edit transcribed/extracted text before it's ever decoded, so a misread character never silently feeds the AI. Responses to follow-up questions use a warm, plain-spoken tone that adapts to the document's real urgency (a near deadline or multiple red flags reads more direct and serious), and a prominent red disclaimer makes clear none of this is legal, medical, financial, or immigration advice. Every result can be read aloud or translated on the fly into 10 languages, and past documents can be marked "worked" or "didn't work" to track real outcomes. When ready to act, users can opt in to generate a structured, formal dispute, validation, or response letter—with automatic on-device PII redaction before cloud drafting.

## How Firebase AI Logic Is Used

Paperwork Navigator is a **multi-platform (Web + iOS)** application built around a two-stage **Firebase AI Logic hybrid inference** pipeline paired with an **on-device BM25 RAG layer**:

1. **Step 1 — On-Device-First Triage (`PREFER_ON_DEVICE`):**
   - **Web (Chrome):** Runs Gemini Nano locally via `firebase/ai` (`InferenceMode.PREFER_ON_DEVICE`), with automatic cloud fallback to `gemini-3.5-flash-lite`.
   - **iOS (`ios/PaperworkNavigator`):** Integrates **Apple Foundation Models** (`SystemLanguageModel.default` + `LanguageModelSession`) for on-device execution when available, seamlessly falling back to `gemini-3.5-flash-lite` via `FirebaseAILogic` (`ai.geminiLanguageModel(name:)`).
   - **On-Device RAG & Parsing:** Both platforms share the same 12 public-domain/government-sourced JSON corpora (`src/rag/*.json`, each fact verified against its cited primary source) scored locally via an inverted-index Okapi BM25 retriever with an optional state-jurisdiction filter (eviction law), plus client-side PDF parsing (`pdfjs-dist` on Web; `PDFKit` + `Vision` OCR on iOS). The UI surfaces live telemetry showing which path ran.
2. **Step 2 — Opt-In Cloud Drafting (`ONLY_IN_CLOUD` with `gemini-3.5-flash-lite`):**
   Drafting a formal insurance appeal, FDCPA debt validation letter, IRS CP2000 response, or USCIS RFE response requires deeper reasoning and stricter structural adherence. Only when the user explicitly opts in—and when enabled by a **Firebase Remote Config** feature flag—does the app invoke `gemini-3.5-flash-lite` in `ONLY_IN_CLOUD` mode, after masking sensitive IDs (SSNs, EINs, phone numbers, account numbers) locally on-device.

Around the AI pipeline:
- **Firebase Anonymous Authentication** creates a zero-friction per-browser session.
- **Cloud Firestore** persists per-user document history (`users/{uid}/documents`, enforced by Firestore security rules), powering both the home widget and the searchable `#/history` dashboard.
- **Firebase App Check** protects backend calls (configured with a debug token for hackathon evaluation, as permitted by the rules).
- **Firebase Remote Config** gates the Step 2 cloud-drafting flow.

## Why It Matters

Confusing official paperwork carries immediate financial and legal consequences. According to a **2026 Pew Research Center** survey, **73% of Americans** say healthcare affordability is a "very big problem" facing the nation—ahead of inflation and the deficit. Unexpected medical bills go unchallenged because patients cannot parse billing codes or spot duplicate charges before collection deadlines pass; debt collectors, eviction notices, IRS CP2000 notices, and USCIS RFEs carry similarly unforgiving deadlines.

By keeping retrieval and initial triage local by default—and reserving cloud inference strictly for explicit, PII-scrubbed formal drafting—Paperwork Navigator turns Firebase AI Logic's hybrid model into a practical privacy and capability boundary for people navigating high-stakes bureaucracy alone. A prominent red disclaimer on every result and on the legal page makes clear this is AI-generated information, not a substitute for a licensed professional—honesty that matters most for the document types (benefits, garnishment, parole/probation, child support) where getting it wrong carries real consequences.
