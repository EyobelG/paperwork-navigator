# AGENTS.md

Working notes for any agent (human or AI) picking up this repo. This is a
Firebase hackathon submission (#BuildHybridAI 2026, Devpost) built under a
real deadline — read this before making changes so you don't duplicate work
or break something another agent is mid-edit on.

## What this app is

Paperwork Navigator decodes confusing, high-stakes official documents into
plain English using Firebase AI Logic's hybrid inference: Gemini Nano
on-device (private, instant, `PREFER_ON_DEVICE`) falls back to a small cloud
model automatically when Nano isn't available, plus a fully on-device TF-IDF
RAG layer grounding answers in real public-domain facts. A separate, explicit,
opt-in step calls a larger cloud model (`ONLY_IN_CLOUD`) to draft a formal
response letter.

## Collaboration model (read this if you're an agent)

This project has been built with heavy use of parallel agents:
- **`agy`** (Antigravity CLI) is used for CSS/HTML styling passes. By
  convention it's scoped to `src/style.css` and `index.html` only, and told
  explicitly NOT to touch any `.js` file — unless a specific task explicitly
  lifts that restriction (document it if you do).
- **Isolated worktree subagents** are used for self-contained feature work
  (new RAG corpora + document types) so a long-running task can't corrupt the
  working main checkout. Merge their branch back in once verified; don't just
  trust the subagent's own "build succeeded" claim — re-verify in the main
  checkout after merging, since merges can still produce real conflicts.
- When multiple agents touch `src/main.js`/`src/views/*.js` concurrently,
  coordinate scope narrowly (e.g. one agent per file) to avoid clobbering.

## Document types supported (as of this writing)

Each type has: a sample document (`src/samples.js`), a RAG corpus
(`src/rag/*.json`, wired into `src/rag/retrieve.js`), a `docType` enum value
(`src/ai.js`), draft-letter instructions (`DRAFT_INSTRUCTIONS` in
`src/ai.js`), a sample chip + label (`src/views/home.js`).

1. `medical_bill` — CMS HCPCS Level II codes (public domain; AMA's
   copyrighted CPT codes are deliberately excluded).
2. `immigration_notice` — USCIS Policy Manual + PM-602-0040.
3. `debt_collection` — FDCPA statutory text + CFPB guidance.
4. `eviction_notice` — CFPB/HUD guidance + Fair Housing Act (deliberately no
   state-specific notice-period numbers, since eviction law varies by state).
5. `irs_notice` — **in progress**, being added by a background subagent
   (CP14/CP2000/CP504/CP91 family, sourced from irs.gov's own notice pages).
   Check whether its worktree branch has been merged into `main` before
   assuming this type is live — see `git branch -a` for an unmerged
   `worktree-agent-*` branch if not.

## Architecture

- `src/main.js` — thin entry point: registers routes, calls `ensureSignedIn`,
  starts the router, shows the onboarding modal.
- `src/router.js` — tiny hash-based router (`registerRoute`, `navigate`,
  `startRouter`). No external dependency.
- `src/views/home.js`, `howItWorks.js`, `historyPage.js` — one render function
  per route, each wires its own DOM listeners after setting `innerHTML`.
- `src/state.js` — shared mutable `{ uid }` set once after anonymous sign-in.
- `src/ai.js` — all Firebase AI Logic calls (decode, image decode, draft,
  translate) plus the on-device model warm-up dance.
- `src/rag/` — the retrieval layer: one JSON corpus file per document type,
  `retrieve.js` does TF-IDF scoring and combines them all.
- `src/history.js` — Firestore reads/writes for per-user document history.
- `src/voice.js` — text-to-speech + language picking, shared by views.
- `src/samples.js` — one sample document string per type.
- Tailwind is installed (`@tailwindcss/vite`) and used for grid/layout
  utilities in the newer page templates; a large hand-written `style.css`
  handles everything else (typography, cards, animations, the background
  grain/orb/halftone treatment). If Tailwind classes don't seem to render in
  **dev mode** after adding new ones to a `.js` template literal, check that
  `@source './main.js';` (or the relevant file) is declared in `style.css` —
  Vite's dev-mode scanner needs that explicit hint; `npm run build` scans the
  whole module graph eagerly and doesn't have this problem, which is a good
  way to tell if it's a dev-only artifact before assuming something's broken.

## Known gotcha (already fixed, don't reintroduce)

`initializeDeviceModel()` must be called from a user-gesture handler, with a
bounded timeout (see `warmUpOnDeviceModel` in `src/ai.js`), for **every**
hybrid-mode model instance (decode, image-decode, draft, translate) — not
just the ones that default to on-device. Skipping this on any model instance
causes `generateContent()` to hang indefinitely when Chrome's on-device flag
isn't enabled, instead of falling back to cloud.

## What's done

- Core hybrid pipeline (text + image decode, cloud draft letter), verified
  live in Chrome.
- On-device TF-IDF RAG grounding decode + draft prompts in real data.
- Firestore history: live preview widget on home, full searchable/deletable
  dashboard on `#/history`, `rawText` persisted so entries can be reloaded.
- `#/how-it-works` page: architecture explainer, animated flow diagram
  (CSS-only, no actual GIF file), and a **live interactive RAG demo** — typing
  into it calls the real `retrieveContext()` function, not a simulation.
- Text-to-speech with on-the-fly translation (10 languages), preferring
  Chrome's natural "Google" voices over the robotic default.
- Full editorial UI redesign: custom logo, Public Sans + Source Serif 4 type
  pairing, grain/halftone/gradient-orb background, skeleton loading states,
  folder-style draft output, onboarding modal.
- GitHub repo pushed; **still private** — must flip to public + confirm the
  Apache license shows in the repo's "About" section before submission.
- **iOS app** (`ios/PaperworkNavigator`, SwiftUI + XcodeGen) mirrors the web
  architecture: Apple Foundation Models on-device decode falling back to
  `FirebaseAILogic`, the same on-device BM25 RAG corpora, PDFKit/Vision OCR,
  Firestore history, PII scrubbing, calendar export, and a brand-matched
  SwiftUI redesign (`Sources/Theme/DesignTokens.swift`, tokens pulled
  straight from `src/style.css`). **Known gap:** no iOS app is registered in
  the Firebase project (`firebase apps:list` shows only the Web app) and
  `GoogleService-Info.plist` doesn't exist anywhere — `isFirebaseConfigured`
  guards every Firebase call so nothing crashes, but cloud fallback,
  Firestore history, and drafting have likely never actually run on iOS.
  Fixing this needs `firebase apps:create IOS "Paperwork Navigator iOS"
  --bundle-id com.paperworknavigator.app --project paperwork-navigator-hack`
  run by a human (auto-mode blocks it as a shared-project change), then
  fetching the real plist.
- Feature-gap audit against an 11-item product spec (camera/OCR/on-device
  rewrite/deep-explain/explicit modes/ask-a-question/voice/history/
  offline/share-link/privacy) turned up real gaps, now closed on **web**
  and partially on **iOS**:
  - Explicit explanation-mode selector (tenant/immigrant/student/health/
    auto) reframing the decode prompt — **web + iOS**.
  - "Explain this deeper" general breakdown, distinct from letter drafting
    — **web + iOS**.
  - Ask-a-question about the decoded document — **web only** so far.
  - Shareable summary link (`#/shared?d=...`, no backend storage, excludes
    rawText) — **web only** so far.
  - Language selector now translates the *displayed* summary/red-flags, not
    just spoken audio — **web only** so far.
  - "Student finance" is a prompt-framing lens only — there's no real
    `student_finance` docType or RAG corpus. Tried sourcing one from
    studentaid.gov/consumerfinance.gov and got thin, partly-stale results;
    didn't fabricate a weak corpus just to check the box. A real attempt
    needs reliable fetches from studentaid.gov (timed out via WebFetch) or
    manually-supplied source documents.
  - Camera capture is still the existing file/photo picker, just relabeled
    "Scan a document" with `capture="environment"` so mobile opens the
    camera directly — not real in-app capture + perspective correction.
- Two real bugs found and fixed while testing the above live (worth knowing
  about if similar symptoms resurface): (1) `parseDecodedJson` had zero
  recovery for malformed on-device JSON — a bare unescaped quote in a
  summary/red-flag string broke `JSON.parse` outright; (2) RAG retrieval had
  no doc-type scoping, so BM25's exact-code boost could let an unrelated
  corpus (e.g. IRS notice codes) outscore the genuinely relevant one for a
  document with few code-like tokens — every corpus entry is now tagged with
  its docType and retrieval filters by it once known. Also: translating the
  on-screen summary + red flags concurrently via `Promise.all` threw "model
  execution session has been destroyed" — the on-device translator model
  holds one shared session; must serialize calls to it.

## Next steps (current status)

**Done:**
- Registered iOS app in Firebase (`GoogleService-Info.plist` bundled) + enabled real code signing for Keychain/Anonymous Auth.
- Fixed XcodeGen `resources:` drop so `Assets.xcassets` and all 5 RAG JSON corpora (`src/rag/*.json`) are bundled in `PaperworkNavigator.app`.
- Switched iOS on-device decoding to Apple `FoundationModels` `@Generable` streaming, added `VisionKit` live camera + orientation/row-grouped `Vision` OCR + multimodal confidence routing, `AppIntents` + Open-In, 10-language summary + voice translation, ask-a-question, shareable summary links (`#/shared?d=...`), PDF/Mail export, and Google/Outlook Calendar links alongside Apple Calendar / `.ics`.
- Added zero-collection PII scrubbing before Cloud Firestore and cloud fallback, plus automatic bounding-box image redaction on iOS before multimodal fallback.
- Updated Privacy & Terms (`/legal` + iOS `PrivacyTermsView`), About & Contact, `README.md` hero banner, and automated test suites (`node --test` 2/2, `XCTest` 6/6).
- Flipped GitHub repo **PUBLIC** (`Apache-2.0`) and deployed live Web app to `https://paperwork-navigator-hack.web.app`.

**Remaining (for submission):**
1. **Record the ≤3-minute demo video** and upload to YouTube as **Public** (per `#BuildHybridAI 2026` organizer instructions).
2. **Complete & submit the Devpost form** before Monday, Nov 30 at 2:00 PM PT (`https://github.com/EyobelG/paperwork-navigator`, `https://paperwork-navigator-hack.web.app`, and public YouTube link).

## Post-hackathon feature expansion (added by Claude Code, not yet in a demo/submission)

Six features added across web + iOS, per research into the highest-harm document types for poor/uneducated/incarcerated users:
- **OCR correction loop**: transcribed/extracted text is now shown for review/edit before decode, on both platforms (web: new `transcribeImage` in `src/ai.js`; iOS: `isReviewingText` gate in `ContentView.swift` reusing the existing `TextEditor`).
- **Outcome tracking**: history entries can now be marked "worked"/"didn't work" (`updateEntry` in `src/history.js`, `updateEntryOutcome` in `HybridAIService.swift`).
- **4 new docTypes + RAG corpora**: `snap_notice`, `wage_garnishment`, `parole_probation`, `child_support` — government-sourced facts in `src/rag/*.json`, wired through `retrieve.js`/`RagRetriever.swift`, `ai.js`/`HybridAIService.swift` prompts, and sample chips on both platforms. **These corpora need a legal/domain review before any real submission** — sourced carefully but not reviewed by a human with relevant expertise.
- **State-specific eviction law**: `src/rag/eviction-state-facts.json` adds a `state` filter dimension (CA/TX/NY/FL only so far) alongside the existing federal-only eviction facts, via a new `stateFilter` param on `retrieveContext`/`RagRetriever.retrieve`.
- **Multi-turn conversation**: web's `askQuestion` now takes a capped conversation history and renders an append-only thread (`src/views/home.js`). iOS already had this (`conversationHistory` param existed before this pass — the "ask a question is web only" line above was stale).
- **Proactive deadline alerts**: iOS gets real local notifications (`CalendarHelper.scheduleDeadlineNotification`, `UNUserNotificationCenter`). Web uses a minimal service worker (`public/sw.js`) so reminders are real OS-level notifications (`registration.showNotification`, `src/utils/notify.js`) with a periodic re-check (`src/views/home.js`), not just on page load — but this still requires the browser to be running with the tab open (foreground or background); true background push while the browser is fully closed needs a server to send the push message, which this project doesn't have, so that part is a known, stated ceiling, not a bug.
- **OCR correction loop, closed the remaining gaps**: the low-confidence/multimodal-fallback image path and the Open-In share-sheet paths (image and PDF) on iOS previously skipped the review step by calling a combined cloud transcribe+decode in one shot. Added `HybridAIService.transcribeImageCloud` (mirrors web's `transcribeImage`) so every entry point now shows the transcribed/extracted text for review before decode, on both platforms.
- **Fixed a live production bug on web: decode never worked for anyone without Gemini Nano enabled (most browsers).** `src/ai.js`'s cloud-fallback calls used `generationConfig.schema` instead of the real field name `generationConfig.responseSchema` (confirmed against `@firebase/ai`'s own type definitions) — Google's API rejected every cloud request with a 400. Pre-existing bug, not introduced by anything in this pass; only surfaced via a live smoke test since on-device decode never hits that code path. Also removed a broken `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` init (generated a new random token every page load that could never be pre-registered in Console — harmless to remove since App Check is only in Monitoring mode, not Enforced, for this project) and added a 25s timeout to every `generateContent` call so a stuck request now fails with a clear message instead of hanging the UI forever.

Verified: `npm run build` + `node --test` (4/4 passing) on web; `xcodebuild build` + `xcodebuild test` (8/8 passing) on iOS, after `xcodegen generate` to pick up the new bundled RAG JSON files.
