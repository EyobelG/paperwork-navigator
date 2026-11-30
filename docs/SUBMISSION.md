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

## How It Was Debugged

Built and verified with Chrome itself as the main debugging tool, not just a target:

- **Privacy claim verified, not assumed.** The "nothing leaves your device for Step 1" claim is checked live: decode a document with Chrome DevTools' Network tab open and cleared, and confirm zero requests fire to any Google API domain while Gemini Nano runs on-device.
- **A real hang diagnosed, not guessed at.** A decode occasionally sat past its timeout with no error. DevTools' Network tab showed *zero requests ever left the browser* for that attempt — proving the hybrid `PREFER_ON_DEVICE` call was stuck locally, not slow over the network. Fix: race the on-device attempt against a delayed, forced cloud call, so a stalled on-device generation degrades to cloud instead of hanging indefinitely.
- **A silent `ReferenceError` caught via the console.** "Could not decode" was actually misreporting a crash in the *Google/Outlook calendar link* builders (`addDaysUtc`/`formatYmd` — called but never defined), which run automatically whenever a deadline is found, not only on click. Chrome's console pinpointed the exact file and line; decode itself had already succeeded.
- **A stale deploy traced to a missing cache header.** After shipping a fix, the same bug kept reproducing — until checking the loaded script's hash in DevTools (`document.querySelector('script').src`) showed the browser was still running the *previous* deploy's bundle. `firebase.json` had no `Cache-Control` config at all; added `no-cache` on `index.html` and long-cache on hashed `/assets/**` so every deploy is picked up on a normal reload, no hard-refresh required.
- **A quota wall identified from the error text itself, not guessed.** A 429 citing `generate_content_free_tier_requests`, `limit: 20`, scoped to one specific model, made clear this was a per-model daily cap, not a transient outage — and that switching between two "full" Flash-tier models wouldn't help, since both shared the same 20/day limit. Confirmed by which model had survived hours of real use without a single quota error.
