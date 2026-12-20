# Z Auto Existing Product Audit (Phase 0)

- **Audit Date:** 2026-12-20 (UTC)
- **Audit Scope:** Strictly read-only Phase 0 baseline audit of the existing Z Auto codebase, live runtime state, persistence/recovery behavior, existing Workshop Settings baseline, and original four workshop innovations.
- **Changes Made to Code/Data:** None. No files under `src/`, `server.ts`, `seed/`, `tests/`, `data/`, `backups/`, or `package*.json` were modified.
- **Evidence Labelling Key:**
  - **Verified in code** — Confirmed directly by inspecting source files.
  - **Verified at runtime** — Confirmed by executing HTTP calls, scripts, tests, or file checksums against the running container.
  - **Reported but unverified** — Mentioned in prior specs/docs without direct verification in this audit turn.
  - **Proposed** — Architectural recommendation awaiting approval; not implemented.

---

## 1. Executive Summary

Z Auto is a working, single-node full-stack automobile workshop management application (React 19 + Vite 8 frontend, Express 4 + TypeScript backend, atomic JSON file datastore + private local evidence directory, local ML/CV libraries). Across `src/server/`, `src/shared/`, and `src/client/components/` it totals **33,167 lines** (**Verified in code**), with **72 Express API routes** in `src/server/app.ts` (**Verified in code**), **22 React components** in `src/client/components/` (**Verified in code**), and **20/20 automated backend tests passing** across 12 test files (**Verified at runtime**).

Two immediate facts shape the LCNC roadmap:
1. **Live runtime data reset confirmed again** (**Verified at runtime**): The live container's `data/state.json` (SHA-256 `88170a2d6d525236...`, `lastSavedAt: 2026-12-20T03:49:26.736Z`) currently contains `revision: 19`, `jobs: 0`, `customers: 1`, `vehicles: 1`, `bookings: 0`, `repairCases: 76`, `evidence: 0`, `auditLogs: 12`, and `workshopSetupSeries: 2` (both unpublished drafts, `0` published versions). Meanwhile, three untouched snapshots in `backups/` (`data-backup-delivered-2026-12-19T12-08-34-737Z`, `data-backup-pre7b-2026-12-19T13-45-29-148Z`, and `data-backup-pre-setup-2026-12-19T16-20-03-780Z`) still retain `JOB-2026-0001` (`DELIVERED`, `revision: 64`, `repairCases: 77`, `evidenceRecords: 6`, `evidenceFiles: 4`, `auditLogs: 55`). Do **not** restore live `data/` during Phase 0 without user approval.
2. **A substantial Workshop Settings / No-Code baseline already exists** (**Verified in code**, **Verified at runtime** via `tests/workshop_setup.test.ts`): `src/server/workshopSetup.ts` (1,072 lines), `src/server/workshopSetupAi.ts` (735 lines), `src/client/components/WorkshopSettingsView.tsx` (2,655 lines), and `src/client/components/WorkshopCustomFieldsForm.tsx` (482 lines) already provide typed custom fields, intake checklists, service presets, 5-level scope resolution, immutable version publishing, restore-as-new-version, optimistic draft concurrency, and transient blank-form OCR + local BGE-small canonical matching. Any LCNC evolution **must extend this existing source of truth** rather than create a duplicate configuration engine.

---

## 2. Architecture & Technology Stack

| Layer | Implementation | Evidence |
|---|---|---|
| Entrypoint / Server | `server.ts` (38 lines) runs Express on port `3000` (`0.0.0.0`), mounting Vite middleware in dev and serving `dist/` in prod. `"start": "NODE_ENV=production node server.ts"`, `"dev": "tsx server.ts"`. | **Verified in code** (`package.json:6-14`, `server.ts:1-39`) |
| Backend API | Single Express factory `createApiServer` in `src/server/app.ts` (6,047 lines, **72 route handlers**). JSON body parser limits: `1mb` standard, `50mb` for `/api/admin/backup/restore`. | **Verified in code** (`src/server/app.ts:276-284`, route grep) |
| Frontend SPA | React 19.0.1, Vite 8.3.0 (built as `v8.4.4`), Tailwind CSS 4.3.3 (`@tailwindcss/vite`), `lucide-react` 0.546.0. Client-side History API routing in `src/App.tsx` (9 top-level routes). | **Verified in code** (`package.json:15-36`, `src/App.tsx:32-54`, `src/client/components/Sidebar.tsx:17-62`) |
| Validation & Types | `zod` 4.6.7 in `src/server/schema.ts` (1,291 lines); shared TypeScript interfaces in `src/shared/types.ts` (1,676 lines). | **Verified in code** |
| Persistence | Local single-node atomic JSON datastore (`src/server/store.ts`, 311 lines): `DATA_DIR/state.json` + `state.json.bak` + `sessions.json`. Binary files stored in `DATA_DIR/evidence/`. Defaults to `./data`. | **Verified in code** (`src/server/config.ts`, `src/server/store.ts`) |
| Auth & Sessions | Password hashing via `crypto.scryptSync` + per-user salt (`src/server/seed.ts:11-20`). Cookie-backed sessions in `src/server/auth.ts` (288 lines) with `HttpOnly`, `SameSite=None`/`Partitioned` on HTTPS, and `csrfOriginGuard`. | **Verified in code** (`src/server/auth.ts:182-222`, `src/server/seed.ts:11-20`) |
| Image / Barcode / OCR / ML | `jimp` 2.3.1, `@zxing/library` 0.23.0, `qrcode` 1.5.4, `tesseract.js` 7.0.0 (`eng`), `@huggingface/transformers` 4.3.2 (`Xenova/bge-small-en-v1.5`, quantized `q8`, 384 dims). `@google/genai` 2.4.0 is listed in `package.json` but not used by `workshopSetupAi.ts`. | **Verified in code** (`package.json:15-36`, `src/server/probes.ts:1-223`, `src/server/workshopSetupAi.ts`) |
| Runtime Model Caches | `/api/health` confirms both `transformersCacheExists: true` and `tesseractCacheExists: true`. | **Verified at runtime** |
| Frontend Bundle Note | `vite build` succeeds in `2.00s` with two non-blocking warnings: `__dirname` in `vite.config.ts:22:40` (native config loader future change) and main JS chunk size `1,101.44 kB` (gzip `254.88 kB`). | **Verified at runtime** |

---

## 3. Existing Module Inventory (Line Counts)

**Verified in code** (`wc -l`):

- **Server (`src/server/`, 12 files, 13,907 lines):**
  - `app.ts` (6,047), `knowledge.ts` (1,392), `schema.ts` (1,291), `workflow.ts` (1,157), `workshopSetup.ts` (1,072), `evidence.ts` (805), `workshopSetupAi.ts` (735), `seed.ts` (346), `store.ts` (311), `auth.ts` (288), `probes.ts` (222), `config.ts` (57).
- **Shared (`src/shared/`, 1 file):** `types.ts` (1,676).
- **Client Components (`src/client/components/`, 22 files, 17,584 lines):**
  - `JobDetailView.tsx` (2,695), `WorkshopSettingsView.tsx` (2,655), `EvidenceAndQcPanel.tsx` (1,839), `RepairPassportModal.tsx` (1,448), `BillingAndReleasePanel.tsx` (1,207), `BookingsView.tsx` (1,141), `RepeatComparisonPanel.tsx` (930), `RepairCaseExplorer.tsx` (824), `CollectiveIntelligencePanel.tsx` (742), `CustomersVehiclesView.tsx` (683), `DashboardView.tsx` (555), `DemoUtilitiesView.tsx` (525), `WorkshopCustomFieldsForm.tsx` (482), `RepairKnowledgeView.tsx` (405), `VehicleServiceHistoryPanel.tsx` (342), `LoginView.tsx` (311), `JobsView.tsx` (293), `Sidebar.tsx` (198), `QualityView.tsx` (189), `WorkflowGuidanceCard.tsx` (132), `InventoryView.tsx` (103), `ContextualRoleSwitchBar.tsx` (69).
- **Notable Structural Observation (**Verified in code**):** `app.ts` (6,047 lines), `JobDetailView.tsx` (2,695 lines), and `WorkshopSettingsView.tsx` (2,655 lines) are large monoliths; incremental modularization should accompany future LCNC phases rather than a risky rewrite.

---

## 4. Existing Workshop Settings / LCNC Baseline Audit (Section 3.3)

| Capability | Actual Status | Details & Evidence |
|---|---|---|
| Custom Field Creation | **Verified in code** & **Verified at runtime** (`workshop_setup.test.ts`) | 6 types (`SHORT_TEXT`, `LONG_TEXT`, `NUMBER`, `SINGLE_CHOICE`, `YES_NO_NOT_CHECKED`, `DATE`) across 2 sections (`INTAKE`, `DIAGNOSIS`), slug IDs, unit, min/max, static options (max 30), `requiredAtIntake` (forced `false` on `DIAGNOSIS`), `allowNotApplicable`, `customerDisplayAllowed` (default `false`), order, active flag, optional `mappedCoreFieldId`. Limits: max 40 fields/setup. (`src/server/schema.ts:1047-1079`, `src/server/workshopSetup.ts:544`) |
| Inspection Checklist Configuration | **Verified in code** & **Verified at runtime** | Max 40 custom checklist items per setup with `requiredAtIntake`, `allowNotApplicable`, `customerDisplayAllowed`, status enum `OK | ATTENTION | NA | NOT_CHECKED`. (`src/server/schema.ts:1081-1090`, `1210-1215`) |
| Service Presets | **Verified in code** & **Verified at runtime** | Max 20 presets per setup, each mapping a `serviceType` to 1–20 default estimate line items (`repairType`, `description`, `defaultLabourPaise`, `estimatedDurationMinutes`, `noPartsRequired`). (`src/server/schema.ts:1092-1106`) |
| 5-Level Scope Resolution | **Verified in code** & **Verified at runtime** | `resolveEffectiveSetup(state, branchId, serviceType)` resolves strictly **first-match replacement**: (1) `BRANCH + serviceType`, (2) `TENANT + serviceType`, (3) `BRANCH + ALL`, (4) `TENANT + ALL`, (5) Standard baseline. **Does NOT merge/inherit layers.** (`src/server/workshopSetup.ts:368-435`) |
| Immutable Publishing & Version History | **Verified in code** & **Verified at runtime** | Draft series + immutable version records (`workshopSetupSeries`, `workshopSetupVersions`). Optimistic concurrency on `draftRevision` (`409 DRAFT_REVISION_CONFLICT`). Duplicate active published scope blocked (`409 DUPLICATE_ACTIVE_SCOPE`). Revert creates a **new** immutable version (`restoredFromVersionId`). Scope locked after first publish. (`src/server/app.ts:5452-5800`) |
| Version Pinning on Operational Records | **Verified in code** & **Verified at runtime** | `Booking` pins `setupVersionId`, `setupVersionNumber`, `setupSeriesName`, and full `setupSnapshot` at creation (`POST /api/bookings`, `src/server/app.ts:1041-1075`). Copied onto `JobCard` at `POST /api/bookings/:id/job-card` (`src/server/app.ts:1464-1471`). Historical bookings/jobs keep their snapshot; `409 SETUP_VERSION_MISMATCH` if stale UI submits. |
| Blank-Form OCR & BGE Semantic Matching | **Verified in code** & **Verified at runtime** (`workshop_setup.test.ts`) | `POST /api/workshop-setup/import-blank-form` runs pre-OCR safety validation (5 MiB limit, PDF rejection, PNG/JPEG magic bytes, full `Jimp.read` decode, 12 MP limit), transient Tesseract.js OCR (`eng`), and local BGE-small cosine matching against `CANONICAL_FIELD_CATALOG` with graceful `UNAVAILABLE` fallback. Never retains raw OCR text or auto-publishes. (`src/server/workshopSetupAi.ts:367-413`, `src/server/app.ts:5923-5963`) |
| Manager UX Structure | **Verified in code** | `WorkshopSettingsView.tsx` (2,655 lines) uses a step-oriented wizard (`overview` / `builder` / `import`) with `Intake Fields` / `Diagnosis Fields` sub-tabs. **Not yet** reorganized into the Master Plan's proposed 6-tab Form Library (`Forms & Fields`, `Services & Inspections`, `Master Data`, `Import Blank Form`, `Reports & Branding`, `Published Versions`). |
| Conditional Rules / Shared Master Data / Multi-Service Task Config / Report Designer | **Not yet implemented** (**Verified in code**) | No declarative visibility/condition graph, no shared dropdown master collection, no task-level (`RepairTask.repairType`) custom field resolution, no configurable report/branding template collection. |

---

## 5. Verification of Original Four Innovations (Section 13)

1. **Collective Repair Intelligence (`src/server/knowledge.ts`)** — **Verified in code** & **Verified at runtime**:
   - 76 enriched synthetic seed cases (`68` eligible for retrieval, `8` excluded) in `data/state.json`.
   - `isCaseEligibleForRetrieval` strictly requires `eligibleForRetrieval === true && qualityStatus === 'QC_PASSED' && repeatComplaint === false` (`knowledge.ts:152-158`).
   - `isCaseVisibleToUser` filters by authorized tenant derived from `user.allowedBranchIds` + `branches[].tenantId` (`knowledge.ts:177-207`).
   - `sanitizeRepairCaseForClient` strips embedding `vector` arrays and omits customer/vehicle registration PII (`knowledge.ts:209-291`).
   - Embedding text builder (`knowledge.ts:78-138`) does **not** include custom fields — private custom fields cannot leak into semantic vectors.
2. **Digital Repair Proof & Intelligent QC (`src/server/evidence.ts`, `src/server/workflow.ts`, `src/server/app.ts`)** — **Verified in code** & **Verified at runtime**:
   - Real Jimp image quality metrics, ZXing QR/barcode decoding against issued SKUs, Tesseract.js OCR report matching (`JOB`, `TASK`, `RESULT: PASS`, `confidence >= 70`), cross-job SHA-256 duplicate prevention (`409 DUPLICATE_EVIDENCE_HASH`), and live SHA-256 tamper verification on read/QC/invoice/payment/release.
   - `computeReleaseGateStatus` enforces 8 backend release invariants including `QC_EVIDENCE_SNAPSHOT_STALE` (`workflow.ts:226-548`).
   - **Critical gap found (Focus Area 6):** Independent QC check only verifies `assignedTechnicianId !== authUser.id` (`app.ts:3570,3585`, `workflow.ts:439`). See `Z_AUTO_DATA_AND_TENANT_BOUNDARY_AUDIT.md`.
3. **Digital Repair Passport (`GET /api/jobs/:id/passport`, `RepairPassportModal.tsx`)** — **Verified in code** & **Verified at runtime**:
   - Live SHA-256 verification on every accepted evidence file; explicit proof denominator label (e.g., `"5 / 5 task proof(s) from QC snapshot + 2 / 2 QC sign-off(s)"`).
   - Custom fields appear **only** when `customerDisplayAllowedSnapshot === true`.
   - **Gap found (Focus Area 7):** No immutable passport artifact/snapshot is stored in `StoreState`; passports are dynamically assembled at read time (`app.ts:1560-2042`).
4. **Repeat Repair Assessment & Knowledge Exclusion (`POST /api/jobs/:id/confirm-repeat`, `POST /api/jobs/:id/feedback`)** — **Verified in code** & **Verified at runtime**:
   - Follow-up bookings validate same customer, vehicle, branch, and prior delivered/closed stage (`app.ts:1010-1038`).
   - Only `MANAGER` can confirm repeat complaints (`app.ts:4400`, `4623`). `CONFIRMED_REPEAT` excludes the prior `RepairCase` (`UNDER_REVIEW`, `eligibleForRetrieval: false`, `repeatComplaint: true`). `DIFFERENT_FAULT` and `INCONCLUSIVE` never silently unflag a previously flagged case (`reinstatementRequired: true`, `app.ts:4502-4508`).

---

## 6. Runtime Persistence Status & Reset Finding

- **Verified at runtime:** On 2026-12-20T04:55:32Z, `GET /api/health` reported:
  - `revision: 19`, `jobs: 0`, `repairCases: 76`, `repairCasesEligible: 68`, `evidenceTemplates: 8`, `inventoryItems: 10`, `branches: 2`, `users: 10`, `auditLogs: 12`, `demoMode: true`.
- **Verified at runtime:** Direct inspection of `data/state.json` (created `Dec 20 03:49`, `lastSavedAt: 2026-12-20T03:49:26.736Z`) showed:
  - `customers: 1`, `vehicles: 1`, `bookings: 0`, `jobs: 0`, `evidence: 0`, `workshopSetupSeries: 2` (`"Imported Service Setup"`, `"Chennai Main AC Setup"` — both `BRANCH:chennai`, `AC_SYSTEM_REPAIR`, `activePublishedVersionId: null`), `workshopSetupVersions: 0`.
  - Earlier delivered `JOB-2026-0001` (`revision: 64`, `repairCases: 77`, `4` evidence PNGs) is **not** in live `data/`, confirming again that local container filesystem `DATA_DIR=./data` is **not durable across container resets**.
- **Verified at runtime:** All 5 historical snapshots remain intact in `backups/`:
  - `data-backup-20261219T034931Z` (`rev: 33`, `jobs: 1`, `evRec: 3`, `evFiles: 3`, `repairCases: 76`)
  - `data-backup-delivered-2026-12-19T12-08-34-737Z` (`rev: 64`, `jobs: 1`, `evRec: 6`, `evFiles: 4`, `repairCases: 77`)
  - `data-backup-pre7b-2026-12-19T13-45-29-148Z` (`rev: 64`, `jobs: 1`, `evRec: 6`, `evFiles: 4`, `repairCases: 77`)
  - `data-backup-pre-setup-2026-12-19T16-20-03-780Z` (`rev: 64`, `jobs: 1`, `evRec: 6`, `evFiles: 4`, `repairCases: 77`)
  - `pre-restore-live-20261219T1138Z` (`rev: 4`, `jobs: 0`, `evRec: 0`, `evFiles: 0`, `repairCases: 76`)
- **Recommendation (Proposed):** Production persistence (durable database + durable object storage) must remain a hard release gate, and live `data/` must only be restored with explicit user confirmation. Note that live `data/` currently holds 2 unpublished draft setup series and 1 customer/vehicle that would be overwritten if a backup were restored blindly.

---

## 7. Audit Conclusions

- **Strengths:** Strong transactional workflow enforcement, real CV/OCR/QR/embedding engines, real SHA-256 tamper protection, solid repeat-repair exclusion logic, clean backup/restore format (`zauto-backup-v1`), and a working no-code setup engine with version pinning.
- **Key Conflicts / Risks to Resolve:** See `Z_AUTO_DATA_AND_TENANT_BOUNDARY_AUDIT.md`, `Z_AUTO_WORKFLOW_EXTENSION_POINT_CATALOG.md`, and `Z_AUTO_LCNC_CHANGE_IMPACT.md`.
