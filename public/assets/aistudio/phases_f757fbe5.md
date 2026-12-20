# Build prompts — Z Auto | December 18–19, 2026

## How to use this package
1. Download and unzip. Open Google AI Studio (https://aistudio.google.com/), Build mode, select Web app. Create one project, not a new project per phase.
2. Give the agent the five files as project context. If the current UI doesn't accept arbitrary attachments, paste the Markdown content, and place each JSON file verbatim in the project source (for example seed/repair_cases.json and seed/evidence_templates.json). Verify imported records count and templates IDs with the supplied metadata. Do not let the builder paraphrase the JSON. If AI Studio cannot import these sources reliably, export the project and copy files in VS Code.
3. Paste ONLY the phase prompt below, in order. Keep the existing app. Do not regenerate previous phases. Review output and run gate tests; if failed, use the repair prompt. Save a Git checkpoint or export a ZIP at each gate.
4. If a phase is blocked by AI Studio quota, dependency, or preview persistence, export to your laptop and continue in VS Code. Local runnable demo is mandatory, cloud publish optional. Never put live company/customer data or paid credentials into demo.
5. Do not ask the builder to claim successful tests; require command output or inspect manually. Report actual PASS/FAIL/NOT RUN.
6. Keep a fresh demo data backup after the happy path; never reset automatically at app start.

## Time budget (ambitious target, not a guarantee)
| Day | Timebox | Work |
|---|---:|---|
| Fri Dec 18 | 60 min | Phase 1 runtime checks, skeleton, local storage |
| Fri | 2–3 h | Phase 2 core booking-to-repair workflow |
| Fri | 2–3 h | Phase 3 real semantic retrieval and seed import |
| Sat Dec 19 | 3 h | Phase 4 evidence validation and QC |
| Sat | 1–2 h | Phase 5 billing/release/feedback loop |
| Sat | 2–3 h | Phase 6 regression, local backup/demo rehearsal |
Do not spend more than ~30–45 minutes styling a page until P0 workflow works. If a blocker consumes a timebox, remove P1 decoration, not a required core innovation. Production deployment, hardware, trained detection and payment gateway are excluded.

## Phase 1 — Foundation / runtime gate
Copy this:
```text
Read MASTER_IMPLEMENTATION.md, phases.md, TEST_CASES.md and the supplied JSON files. Scope locked: only Collective Repair Intelligence and Digital Repair Proof. Build a standalone functional original Z Auto MVP in Google AI Studio Web Build mode. Do Phase 1 ONLY. Use React/TypeScript/Vite + Node/Express/TypeScript in one app. Implement actual server demo login, sessions and role/branch guard, schema-validated single-writer atomic JSON persistent store under DATA_DIR + private evidence folder, idempotent initialization, health endpoint, original professional sidebar and minimal dashboard. Use server-generated IDs and real state, no fake success, hardcoded job results or localStorage database. Create source folder structure, README with exact run/test/export instructions, and package-lock. Keep mock UI clearly marked until implemented. Test Node/npm runtime, local file write/restart, and minimal real BGE-small embedding inference via @huggingface/transformers (384 finite values), Tesseract.js sample image OCR, ZXing image decode and Jimp image decoding. Cache models, avoid credentials or mandatory paid API keys. Report actual dependency versions, model downloads and test results; if unavailable, give exact error and local fallback instructions. Do not progress to Phase 2. Do not claim tests were run unless they were.
```
**Gate:** T01–T06 (including runtime probes; T05/06 optional only until relevant phases, blockers recorded). Existing AI Studio shell limitations may require the local exported app. Checkpoint.

## Phase 2 — Core workshop workflow
```text
Continue the existing app, do not rebuild. Implement Phase 2 of MASTER_IMPLEMENTATION.md: Customers/Vehicles CRUD, Bookings, check-in, inspection, job card creation (new unique persisted IDs), editable diagnosis, versioned estimate, recorded customer approval, technician/bay assignment, parts reservation/issue with stock validation, repair task updates. Add job timeline and tabs in existing theme; each authorized role can perform only its permitted action, state transitions validated server-side. Use repair type IDs and evidence template snapshot on approved tasks. Prevent duplicate records and stage jumps; support approval decline and revised estimate. Include at least two branches, seven role accounts, demo stock matching supplied template guidance, and an explicit no-parts flow. Keep QC/billing/delivery locked until later phases. Do not implement voice or unrelated modules. Test against T07–T15 and demonstrate the new job journey, return actual results and errors. Stop after Phase 2.
```
**Gate:** T07–T15. New records survive full reload and server restart. Checkpoint.

## Phase 3 — Innovation 1: Collective Repair Intelligence
```text
Continue existing app. Implement Phase 3 exactly: import repair_cases.json idempotently with synthetic/QC provenance; real BGE-small Transformers.js embeddings, cache singleton pipeline, 384-dimensional normalized vectors and model/text-hash metadata; index progress and retry. Filter by allowed tenant/branches, exact normalized make/model/engineVariant/fuel and year window, QC_PASSED/eligible/not repeat flagged; rank with actual cosine and DTC tie-break, threshold configurable and return up to 3. No LLM generated diagnoses, invented scores or static result cards. Add Find Similar Repair Cases to the existing job Diagnosis tab with vehicle/complaint fields, top results, case details, repair summary/history, QC badge, branch and demo label; handle empty/loading/errors. Implement pending indexing of future delivered QC-approved job records and repeat complaint exclusion service hooks; connect actual delivery in Phase 5. Return model name and real test outputs T16–T23. If model fails, no fake replacement; state blocker and run local export/pinned model cache. Preserve earlier functionality. Stop after Phase 3.
```
**Gate:** T16–T23. Case search must work for newly created job, not only seeded job. Checkpoint.

## Phase 4 — Innovation 2: Digital Repair Proof
```text
Continue existing code. Implement Phase 4 using evidence_templates.json and MASTER_IMPLEMENTATION.md. Snapshot requirements per approved task and estimate version. In Repair/Evidence/QC tabs show required evidence, real upload/preview and persistent results. Validate actual image bytes/dimensions/brightness/Laplacian blur; actual ZXing QR/barcode decode against allocated SKU; actual Tesseract.js OCR of report JOB, TASK, RESULT and confidence; verify issued inventory transaction and authenticated technician confirmation. Label all generated fixtures SYNTHETIC DEMO and never auto-pass fixture files; include downloadable job-specific report and QR fixtures or clear local fixture-generation steps. Store bytes privately with SHA-256, protect download endpoints and recheck integrity. No trained object detector or claim of mechanical safety from image. Implement QC separate-role review, physical inspection attestation, reject/rework and invalidate stale approval. Evidence validation and release eligibility derived from server state, not frontend checkboxes. Show blocker reasons and current accepted evidence attempt. Test T24–T35 with valid/invalid images, decoded codes, reports, roles and stale version. Preserve Phase 1–3 functionality. Return actual test evidence; stop.
```
**Gate:** T24–T35. At least one valid and one invalid example per relevant validator. Genuine OCR and barcode output shown. Checkpoint.

## Phase 5 — Integrate normal workflow end to end
```text
Continue existing application. Implement Phase 5: QC-passed active job -> correct invoice from approved estimate (integer paise) -> manual DEMO payment record -> backend /release-status -> atomic authorized vehicle delivery. Revalidate every current mandatory requirement, QC snapshot, file hash, approved version, completed tasks and payment server-side; HTTP 409 blockers even if release API is called directly. No auto-approve or release override. Idempotent delivery publishes one actual repair case with sourceJobId and pending-index state; real semantic index marks eligible only after success. Feedback/follow-up and confirmed same-vehicle repeat complaint flag older case and excludes it. Connect dashboard counts and history. Demonstrate new Hyundai i20 job across full booking-to-delivery sequence with both innovations integrated; demonstrate missing evidence denial, successful QC/payment/release, newly logged case retrieval and repeat case exclusion. Test T36–T43. Preserve everything else. Stop.
```
**Gate:** T36–T43. Both innovations visibly connected to same job and real record updates. Checkpoint.

## Phase 6 — Stabilize / local delivery
```text
Do not add scope. Audit all working functionality against MASTER_IMPLEMENTATION.md and TEST_CASES.md. Run build, typecheck, unit and integration tests; manually test desktop navigation, refresh and local server restart. Test actual model/OCR assets download/cache; use explicit temporary test DATA_DIR so existing demo data is not reset. Fix failures minimally; do not remove rules or fake tests. Provide PASS/FAIL/NOT RUN table with actual command output, known limitations and exact repro steps; run regression after fixes. Export project/source with lockfile and README, and provide local backup instructions for DATA_DIR and model cache. Verify fresh local start using pinned Node/npm requirements and writable folder; optional hosted preview is not durable unless verified separate storage exists. Prepare a 5-minute scripted live demo with a newly created job, invalid then valid evidence, QC, delivery and knowledge feedback. No paid service activation. Return final implementation status only after tests.
```
**Gate:** T44–T49 plus all previous P0. Preserve a clean pre-demo backup and known-good export.

## Recovery prompt (paste only when necessary)
```text
Stop adding features. Current phase is [number]. Here is the actual failing command/error: [paste error and affected endpoint/screen]. Diagnose root cause using existing source and logs. Preserve all prior modules and data. Fix the smallest necessary files, run the failing test and relevant regressions, and show actual results. Never replace real behavior with mock data, disable validation, skip authorization or change the workflow to hide the bug. If blocked by runtime limitations, explain the verified limitation and exact local workaround. Do not proceed to next phase.
```

## Before Monday
- Open local application on laptop; verify port, demo credentials and camera/file access.
- Ensure actual model/OCR assets cached and internet available for any uncached assets.
- Archive source ZIP, DATA_DIR snapshot (state plus evidence; exclude secrets/session tokens), dataset and README. Keep backup in a separate folder.
- Use synthetic/demo records only; avoid reusing earlier job IDs during live demonstration.
- Be transparent: "This is a functioning standalone MVP demonstrating two proposed innovations, not an integration with the company's actual system." No global novelty, accuracy or mechanical safety claims.
