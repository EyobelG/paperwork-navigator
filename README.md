# Paperwork Navigator

![Paperwork Navigator — From confusing official paperwork to clear, on-device-first guidance](docs/hero-banner.jpg)

Paperwork Navigator is a multi-platform (**Web + iOS**) application built for the **#BuildHybridAI 2026** Firebase hackathon on Devpost. It decodes confusing, high-stakes official documents across 11 document types—**medical bills / EOBs**, **immigration notices (USCIS Form I-797)**, **debt collection letters**, **eviction notices** (with state-specific notice periods for CA/TX/NY/FL), **IRS notices (CP14/CP2000/CP504/CP91)**, **SNAP/benefits notices**, **wage garnishment notices**, **parole/probation notices**, **child support notices**, **financial aid award letters**, and **job offer letters**—and helps users draft formal responses.

Powered by **Firebase AI Logic hybrid inference** and an **on-device TF-IDF RAG layer**, the app splits document analysis into an on-device-first triage pass and an opt-in cloud drafting pass.

---

## How It Works

1. **Step 1 — Instant, On-Device-First Analysis (`PREFER_ON_DEVICE`)**
   - Runs **Gemini Nano** locally inside Chrome via Firebase AI Logic (`PREFER_ON_DEVICE` mode), with automatic cloud fallback to `gemini-3.5-flash-lite` when Nano isn't enabled.
   - Grounded by a **100% on-device BM25 retrieval engine** (`src/rag/`) across 12 government-sourced corpora, each fact verified against its cited primary source (CMS HCPCS, USCIS Policy Manual, FDCPA/CFPB, HUD/Fair Housing, state eviction statutes, IRS notice guidance, USDA SNAP regulations, DOL wage garnishment, DOJ/Morrissey due process, HHS child support enforcement, Title IV financial aid regulations, and FLSA classification).
   - Accepts pasted text, uploaded photos, or local PDFs (parsed client-side with `pdfjs-dist`).
   - Generates a plain-English summary, flags red flags with grounded reference chips, and extracts response deadlines (with 1-click `.ics` calendar export).
   - Displays live hybrid telemetry on every result (`On-Device: Gemini Nano` vs. `Cloud Fallback`).
   - Ask-a-question and deep-explain responses are written in a warm, plain-spoken tone — like a friend who's helped with paperwork before, never jargon-heavy or condescending.

2. **Step 2 — Opt-In Cloud Letter Drafting (`ONLY_IN_CLOUD`)**
   - When the user chooses to generate a formal response, an on-device **PII scrubber** masks SSNs, EINs, emails, phone numbers, and account/case IDs locally before calling **`gemini-3.5-flash-lite`** in `ONLY_IN_CLOUD` mode.
   - Gated by a **Firebase Remote Config** feature flag.
   - **Zero-Collection Privacy Guardrails:** High-risk PII (SSNs, EINs, sensitive IDs) is scrubbed on-device **before** saving history to Cloud Firestore and **before** any cloud fallback (`gemini-3.5-flash-lite`); on iOS, OCR-detected sensitive ID regions are also automatically redacted on scanned images prior to multimodal fallback.

3. **Supporting Firebase Services & Pages**
   - **Firebase Authentication (Anonymous):** Zero-friction per-browser session.
   - **Cloud Firestore:** Per-user document history (`#/history`), scoped by `request.auth.uid` security rules.
   - **Firebase App Check:** Protects backend resources (debug token enabled for hackathon evaluation).
   - **Firebase Remote Config:** Gates the Step 2 cloud-drafting flow.
   - **Text-to-Speech & Translation:** Reads summaries or drafted letters aloud in 10 languages (`PREFER_ON_DEVICE`).
   - **`#/how-it-works` & `#/legal`:** Interactive live RAG explorer and an honest, plain-language Privacy & Terms disclosure.

---

## Prerequisites

- **Node.js** (v18+ recommended) and `npm`
- **Google Chrome** with on-device AI / Gemini Nano enabled for local `PREFER_ON_DEVICE` inference (falls back to `gemini-3.5-flash-lite` automatically in other browsers)
- A **Firebase project** with Firebase AI Logic enabled

---

## Firebase Setup

1. Create or select a project in the [Firebase Console](https://console.firebase.google.com/).
2. **Enable Firebase AI Logic** for the project (Gemini Developer API or Vertex AI backend).
3. **Register a Web App** in Project Settings and copy the Firebase config values.
4. **Enable Authentication:** Turn on **Anonymous** sign-in under *Authentication → Sign-in method*.
5. **Enable Cloud Firestore:** Create a Firestore database and deploy the rules from `firestore.rules` / indexes from `firestore.indexes.json` (`firebase deploy --only firestore`).
6. **Configure App Check:** This app uses App Check's debug-token provider (permitted for hackathon submissions). On first run, the browser console prints a debug token — register it under *App Check → Apps → Manage debug tokens* in the Firebase Console.
7. **Configure Remote Config:** Add the feature flag parameter from `remoteconfig.template.json` and publish the configuration.

---

## Running Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Create your environment file:**
   ```bash
   cp .env.example .env
   ```
   Fill in `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, and `VITE_FIREBASE_APP_ID`.

3. **Start the development server:**
   ```bash
   npm run dev
   ```

4. **Build for production:**
   ```bash
   npm run build
   ```

---

## Running the iOS App (`ios/PaperworkNavigator`)

1. Open `ios/PaperworkNavigator/PaperworkNavigator.xcodeproj` in **Xcode 26+** (iOS 26 SDK required for Apple Foundation Models).
2. Register an iOS app in your Firebase project (`com.paperworknavigator.app`) and drop your `GoogleService-Info.plist` into `ios/PaperworkNavigator/` (it is gitignored so secrets are never committed).
3. Build and run on an iOS 26 Simulator or Apple Intelligence–capable iPhone/iPad:
   - Step 1 runs locally via **Apple Foundation Models** (`SystemLanguageModel.default`) when available, falling back to `gemini-3.5-flash-lite` via `FirebaseAILogic`.
   - Step 2 drafts formal letters via `gemini-3.5-flash-lite` (`ONLY_IN_CLOUD`), gated by Remote Config and scrubbed locally by `PiiScrubber.swift`.
   - Uses `PDFKit` + on-device `Vision` OCR, shared BM25 RAG JSON corpora, `EventKit` calendar reminders, and `AVSpeechSynthesizer`.

---

## Development Workflow

Built by solo developer **Eyobel Gebre** using **Antigravity (`agy`)** and **Claude Code**—orchestrated both in parallel across Web/iOS UI, RAG, and Firebase integration, and independently on targeted platform tasks.

---

## License

Apache License 2.0 — see [LICENSE](LICENSE).
