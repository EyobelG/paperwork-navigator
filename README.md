# Paperwork Navigator

Paperwork Navigator is a web application built for the **#BuildHybridAI 2026** Firebase hackathon on Devpost. It decodes confusing, high-stakes official documents—specifically **medical bills / insurance Explanations of Benefits (EOBs)** and **immigration notices** (such as USCIS Form I-797 Request for Evidence letters)—and helps users draft formal responses.

Powered by **Firebase AI Logic hybrid inference**, the app splits document analysis into a local, privacy-preserving first pass and an opt-in cloud drafting pass.

---

## How It Works

1. **Step 1 — Instant, Private, On-Device Analysis (`PREFER_ON_DEVICE`)**
   - Runs **Gemini Nano** locally inside Chrome via Firebase AI Logic (`PREFER_ON_DEVICE` mode).
   - Classifies the document type (medical bill/EOB vs. immigration notice).
   - Generates a plain-English summary of what the document says.
   - Flags potential red flags (e.g., duplicate billing line items, missing information, risky or tight deadlines).
   - Extracts any response or payment deadline.
   - **No document data leaves the user's device** during this step.

2. **Step 2 — Opt-In Cloud Letter Drafting (`ONLY_IN_CLOUD`)**
   - When the user chooses to generate a response, Firebase AI Logic calls **`gemini-3.8-flash`** in `ONLY_IN_CLOUD` mode.
   - Drafts a formal medical billing dispute/appeal letter or a formal immigration RFE response letter—tasks that require deeper reasoning and structured formal writing than the on-device model reliably provides.
   - Gated by a **Firebase Remote Config** feature flag so the cloud-drafting step can be controlled remotely.

3. **Supporting Firebase Services**
   - **Firebase Authentication (Anonymous):** Creates a lightweight, zero-friction session per user.
   - **Cloud Firestore:** Stores per-user document analysis history.
   - **Firebase App Check:** Protects backend resources (configured with a debug token for local development and hackathon evaluation, as permitted by the hackathon rules).
   - **Firebase Remote Config:** Controls the feature flag gating the Step 2 cloud-drafting flow.

---

## Prerequisites

- **Node.js** (v18+ recommended) and `npm`
- **Google Chrome** with on-device AI / Gemini Nano enabled for local `PREFER_ON_DEVICE` inference (Chrome Dev/Canary or stable with Prompt API / Gemini Nano flags enabled)
- A **Firebase project** with the Blaze plan or AI Logic enabled

---

## Firebase Setup

1. Create or select a project in the [Firebase Console](https://console.firebase.google.com/).
2. **Enable Firebase AI Logic** for the project (Gemini Developer API or Vertex AI backend).
3. **Register a Web App** in Project Settings and copy the Firebase config values.
4. **Enable Authentication:** Turn on **Anonymous** sign-in under *Authentication → Sign-in method*.
5. **Enable Cloud Firestore:** Create a Firestore database and deploy the rules from `firestore.rules` / indexes from `firestore.indexes.json` (e.g., via `firebase deploy --only firestore`).
6. **Configure App Check:** This app uses App Check's debug-token provider (explicitly permitted for hackathon submissions). On first run, the browser console prints a debug token — register it under *App Check → Apps → Manage debug tokens* in the Firebase Console.
7. **Configure Remote Config:** Add the feature flag parameter that gates the cloud-drafting step and publish the configuration.

---

## Running Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Create your environment file:**
   Copy `.env.example` to `.env` and fill in your Firebase project values:
   ```bash
   cp .env.example .env
   ```

   Required variables in `.env`:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`

3. **Start the development server:**
   ```bash
   npm run dev
   ```
   Open the local Vite URL printed in your terminal in Chrome.

4. **Build for production:**
   ```bash
   npm run build
   ```

---

## Credits

Built with **Firebase AI Logic** hybrid inference (`PREFER_ON_DEVICE` with Gemini Nano in Chrome and `ONLY_IN_CLOUD` with `gemini-3.8-flash`), Cloud Firestore, Firebase Anonymous Authentication, Firebase App Check, and Firebase Remote Config.
