# Paperwork Navigator — Devpost Submission

## What It Does

Paperwork Navigator decodes high-stakes official documents that ordinary people are expected to understand and act on under tight deadlines: **medical bills and insurance Explanations of Benefits (EOBs)**, and **immigration notices** such as USCIS Form I-797 Request for Evidence (RFE) letters.

Users paste text or upload a photo of a document and immediately receive a plain-English breakdown: what the document is, what it is asking for, any red flags (such as duplicate billing line items, missing required details, or urgent deadlines), and the exact response deadline. They can have the summary read aloud, translated on the fly into one of ten languages, using the browser's own text-to-speech. When they are ready to act, they can opt in to generate a structured, formal dispute/appeal letter (for medical billing) or response letter (for immigration notices), which can also be copied or read aloud.

## How Firebase AI Logic Is Used

Paperwork Navigator is built around a two-stage **Firebase AI Logic hybrid inference** pipeline that matches the model to the privacy and reasoning requirements of each step:

1. **Step 1 — On-Device Triage (`PREFER_ON_DEVICE` with Gemini Nano via Chrome):**
   Document classification, plain-English summarization, red-flag detection, and deadline extraction run locally on the user's device using Chrome's built-in Gemini Nano. Sensitive medical and immigration records do not leave the device during initial analysis, and results appear immediately without a network round-trip.

2. **Step 2 — Opt-In Cloud Drafting (`ONLY_IN_CLOUD` with `gemini-3.8-flash`):**
   Drafting a formal insurance appeal or USCIS RFE response requires deeper reasoning and stricter structural adherence than an on-device model reliably provides. Only when the user explicitly opts in—and when enabled by a **Firebase Remote Config** feature flag—does the app invoke `gemini-3.8-flash` in `ONLY_IN_CLOUD` mode to generate the formal letter.

Around the AI pipeline, **Firebase Anonymous Authentication** gives users a zero-friction session, **Cloud Firestore** persists per-user document history, and **Firebase App Check** (configured with a debug token for evaluation) protects backend calls.

## Why It Matters

Confusing official paperwork is not a minor inconvenience—it carries direct financial and legal consequences. According to a **2026 Pew Research Center** survey, **73% of Americans** say the affordability of healthcare costs is a "very big problem" facing the nation, making it the single most-cited concern. Unexpected medical bills and opaque EOBs routinely go unchallenged because patients cannot parse billing codes or spot duplicate charges before collection deadlines pass. Immigration notices carry similarly severe stakes: a missed deadline or incomplete response to a Form I-797 RFE can jeopardize a person's legal status.

By keeping sensitive document inspection local by default and reserving cloud inference strictly for opt-in formal drafting, Paperwork Navigator turns Firebase AI Logic's hybrid model into a practical privacy and capability boundary for people navigating high-stakes bureaucracy alone.
