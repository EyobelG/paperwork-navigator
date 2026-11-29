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

Paperwork Navigator is built around a two-stage **Firebase AI Logic hybrid inference** pipeline paired with an **on-device TF-IDF RAG layer**:

1. **Step 1 — On-Device-First Triage (`PREFER_ON_DEVICE` with Gemini Nano in Chrome, `gemini-3.5-flash-lite` fallback):**
   Document classification, plain-English summarization, red-flag detection, and deadline extraction run locally on-device via Chrome's built-in Gemini Nano when available, grounded by a pure-JS on-device TF-IDF retrieval engine (`src/rag/`) across 5 public-domain corpora (CMS HCPCS Level II, USCIS Policy Manual, FDCPA/CFPB, HUD/Fair Housing, and IRS notice guidance). When Gemini Nano is unavailable on a device/browser, Firebase AI Logic automatically falls back to `gemini-3.5-flash-lite` in the cloud—and the UI surfaces live telemetry showing which path ran.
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
