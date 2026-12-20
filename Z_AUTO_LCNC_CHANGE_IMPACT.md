# Z Auto LCNC Change Impact & First Implementation Slice (Phase 0)

- **Audit Date:** 2026-12-20 (UTC)
- **Purpose:** Identify **actual conflicts** between the revised Z Auto LCNC Master Plan and the verified codebase, address all 10 mandatory focus areas, reconcile the **Section 17 vs. Section 20 phase numbering mismatch**, and propose **the first small end-to-end implementation slice** for approval.
- **Labelling Key:** **Verified in code** | **Verified at runtime** | **Reported but unverified** | **Proposed**

---

## 1. Reuse Rule — Extend Existing Workshop Settings (Focus Area 9)

**Verified in code:** Z Auto already contains a working, tested no-code configuration engine:
- `src/server/workshopSetup.ts` (1,072 lines)
- `src/server/workshopSetupAi.ts` (735 lines)
- `src/client/components/WorkshopSettingsView.tsx` (2,655 lines)
- `src/client/components/WorkshopCustomFieldsForm.tsx` (482 lines)
- API endpoints under `/api/workshop-setup*` (11 routes in `src/server/app.ts:5256-5985`)

**Conflict to avoid:** The Master Plan must **NOT** introduce a parallel `formEngine.ts` or separate `Configuration Studio` database alongside `workshopSetupSeries` / `workshopSetupVersions`. All future enhancements (extension-point registry, Form Library tabs, additive inheritance, shared master data, conditions, task-level configs, config manifests) **must evolve these existing modules and collections**.

---

## 2. Actual Conflicts Between Master Plan & Current Codebase

| # | Area (Focus Area) | Master Plan Expectation | Verified Reality in Code / Runtime | Severity | Resolution (**Proposed**) |
|---|---|---|---|---|---|
| C1 | **Persistence Durability** | Durable production DB & object storage; zero silent data loss (Sec 11). | Live `data/` reset again to `revision: 19, jobs: 0` (earlier `JOB-2026-0001` at `rev: 64` survives only in `backups/`). Restore endpoint capped at `50mb` JSON. (**Verified at runtime / code**) | **Critical / Release Blocker** | Require external backup hygiene during dev; treat durable DB + object storage migration as a mandatory production gate (Phase 8). Do **not** restore live `data/` without user approval. |
| C2 | **Multiple Services / Task-Level Config (FA1)** | Forms attach cleanly to real workflow stages & services (Sec 5, 9). | `Booking`/`JobCard` store **one** `serviceType` and pin **one** `setupSnapshot`, yet estimates/tasks support **multiple distinct `repairType` lines** per job card. (**Verified in code**) | **High** | Keep booking-level setup for `intake.*`; add task-level config snapshot resolution per `RepairTask.repairType` at estimate approval. |
| C3 | **Scope Inheritance: Replace vs. Extend (FA3)** | 3 clear layers with explicit `replace` vs. `extend` merge modes & dependency concurrency (Sec 6, 7.4). | `resolveEffectiveSetup` uses **strict 5-level first-match replacement** (`workshopSetup.ts:368-435`). A branch+AC override silently drops tenant+ALL/tenant+AC mandatory fields unless manually cloned. No concurrency check on dependency versions (`evidenceTemplates`). (**Verified in code**) | **High** | Introduce explicit `mergeMode: 'EXTEND' | 'REPLACE'` (default `EXTEND` for new series, preserve legacy `REPLACE` semantics for already-published snapshots) + preview diff + dependency version pinning in a `ConfigManifest`. |
| C4 | **Mandatory Validation Checkpoints (FA2)** | Validate custom required fields at the right workflow checkpoint; handle hidden mandatory safely (Sec 8.3–8.4). | `INTAKE` fields validate immediately on inspection save (no draft save). `DIAGNOSIS` fields have `requiredAtIntake` forced `false` and `enforceRequired: false` on `PATCH /api/jobs/:id`. No conditional rules exist yet. (**Verified in code**) | **Medium–High** | Add `requiredAtCheckpoint` (`NONE | COMPLETE_INSPECTION | BEFORE_ESTIMATE | BEFORE_SUBMIT_QC`) + intake draft save + backend rule validator rejecting hidden protected fields. |
| C5 | **Pinned Versions vs. Updated Platform Safety (FA4)** | Platform rules override old custom configs safely without silently mutating history (Sec 7.3). | Pinned `setupSnapshot` copies inside `Booking`/`JobCard` carry `customerDisplayAllowed` directly with **no** `platformPolicyVersion` or Layer A runtime safety filter. (**Verified in code**) | **Medium–High** | Add live Layer A safety filter at read/display/transition time (e.g., if platform deprecates a classification or disallows external display, mask it with an explicit disclosure without rewriting historical answers). |
| C6 | **File Safety Before OCR/Parsing (FA5)** | Validate safely before OCR/parsing, with timeouts & structured output (Sec 12.7). | Pre-OCR checks are **strong** (magic bytes, PDF reject, Jimp decode, 5 MiB/12 MP caps), **but** multer buffers up to `10 MiB` in RAM (`app.ts:176`), no OCR execution timeout/semaphore, no EXIF/deskew/malware scan/Tamil OCR/PDF parsing. (**Verified in code**) | **Medium** | Lower multer buffer limit to exact `5 MiB + overhead` or stream to temp; add worker timeout & concurrency guard before Docling/PDF evaluation. |
| C7 | **Multi-Technician QC Independence (FA6)** | Independent QC reviewer must not have performed the repair work (Sec 13.3). | `qc-review` checks **only** `assignedTechnicianId !== authUser.id` (`app.ts:3570,3585`, `workflow.ts:439`). **Yet** `work-logs` and `evidence_templates` both allow `QC` role to participate, and no reassignment history exists! (**Verified in code**) | **High (Security / Compliance)** | Track `participantUserIds` / `assignmentHistory[]` on `JobCard`; reject QC approval if reviewer authored repair work logs, completed tasks, uploaded non-QC repair proof, or was previously assigned. |
| C8 | **Immutable Passports vs. Repeat Assessments (FA7)** | Store immutable snapshot/artifact at issuance with config manifest; keep follow-up assessments separate (Sec 14.3). | `GET /api/jobs/:id/passport` dynamically reads **live** customer/vehicle/branch/job/case records — **no** frozen passport snapshot collection exists. (**Verified in code**) | **High** | Add immutable `passportSnapshots[]` captured at vehicle release; render repeat assessments and customer feedback as a clearly separated **Post-Delivery Addendum** layer. |
| C9 | **Single-Tenant Model & Single-Role Users** | Multi-company `tenants[]`, `memberships[]`, server-verified tenant context (Sec 10). | `tenantId` hardcoded `'tenant-demo'`; `StoredUser` lacks `tenantId`/`memberships[]` and holds only one `role`. `nextJobDisplayNumber`/`nextInvoiceNumber` use `array.length + 1`. (**Verified in code**) | **High (Multi-Company Gate)** | Defer schema migration until Phase 8 after persistence target is chosen, while scoping every new LCNC table with explicit `tenantId` today. |
| C10 | **Mid-Job Technician Reassignment (FA10)** | Practical workshop exception handling. | `POST /api/jobs/:id/assign` rejects any stage other than `APPROVED` (`app.ts:2349`). No mid-repair reassignment route exists. (**Verified in code**) | **Medium** | Add `POST /api/jobs/:id/reassign` (`MANAGER` only) recording `assignmentHistory[]` (which also closes C7!). |
| C11 | **UX Layout & Test Script Gaps** | 6-tab Form Library (`Forms & Fields`, `Services & Inspections`, `Master Data`, `Import Blank Form`, `Reports & Branding`, `Published Versions`). | `WorkshopSettingsView.tsx` (2,655 lines) uses a 3-mode wizard (`overview`/`builder`/`import`). Also `package.json` `"test"` script omits `phase7a`, `phase7b`, and `workshop_setup` tests. (**Verified in code**) | **Low–Medium** | Refactor `WorkshopSettingsView.tsx` incrementally into modular tabs in Phase 3; add the 3 missing test files to `npm test` in Phase 1. |

---

## 3. Reconciled Implementation Phase Numbering (Focus Area 8)

**Conflict Verified in code** (`Z_Auto_LCNC_Master_Plan_and_Coding_Prompt_82618c08.md`):
- **Section 17** (`lines 1183-1336`) defines **Phase 0 – Phase 10** (11 phases; Phase 9 = Pilot, Phase 10 = Future extensions).
- **Section 20** (`lines 1467-1570`) defines **Stage 1 – Stage 10** (10 stages; shifts every number by +1, inserts "Stage 8: Innovation protections" as a standalone stage, and omits Pilot & Future extensions).

### Proposed Unified Phase Numbering (Single Source of Truth)

| Unified Phase | Maps to Sec 17 | Maps to Sec 20 | Scope Summary | Explicit Approval Gate |
|---|---|---|---|---|
| **Phase 0** *(Current)* | Phase 0 | Stage 1 | Read-only audit, backup verification, 6 audit docs, baseline tests | **STOP & user approves Phase 1 slice** |
| **Phase 1** | Phase 1 | Stage 2 | **First end-to-end slice** (Section 4 below) + add missing 3 test files to `npm test` | User verifies live UI + automated tests before Phase 2 |
| **Phase 2** | Phase 2 | Stage 3 | Extension-point registry, `EXTEND`/`REPLACE` scope merge, `ConfigManifest` pinning, Layer A safety re-check, mid-job reassignment & multi-tech QC independence guard | Schema + concurrency + RBAC tests pass; approval gate |
| **Phase 3** | Phase 3 | Stage 4 | Refactor `WorkshopSettingsView.tsx` into 6-tab Form Library (existing forms first, protected fields locked) | UI usability + role check pass; approval gate |
| **Phase 4** | Phase 4 | Stage 5 | Shared/dependent master data dropdowns & declarative condition rules (cycle/hidden-mandatory rejection) | Backend validation + rule tests pass; approval gate |
| **Phase 5** | Phase 5 | Stage 6 | Task-level multi-service config (`RepairTask.repairType`), diagnosis/repair checkpoints, service packages | Multi-service job E2E test passes; approval gate |
| **Phase 6** | Phase 6 | Stage 7 | Importer hardening (5 MiB multer cap, OCR timeout, TSV coordinates, benchmark vs. real blank forms, optional Docling/PDF eval) | Benchmark report + safety tests pass; approval gate |
| **Phase 7** | Phase 7 | Stage 8 + Stage 9 | Immutable `passportSnapshots[]` + Post-Delivery Addendum, Report Designer allowlist & branding, Innovation Protection Regression Gate (data classifications across all 4 innovations) | Passport immutability + privacy + 4-innovation tests pass; approval gate |
| **Phase 8** | Phase 8 | Stage 10 | Multi-company (`tenants[]`, `memberships[]`, tenant-safe sequences), durable DB + object storage migration, automated backups & restore drill | Migration dry-run + rollback + tenant isolation tests pass; approval gate |
| **Phase 9** | Phase 9 | *(omitted)* | Controlled real-workshop pilot (1–2 branches, real user feedback) | Pilot sign-off before general rollout |
| **Phase 10** | Phase 10 | *(omitted)* | Future domain extensions (Tamil OCR, supplier catalogs, advanced rules) | Scoped individually per feature |

> **Rule:** Every phase runs security, authorization, tenant isolation, and regression tests as part of its exit gate — never postponed solely to Phase 8.

---

## 4. Proposed First End-to-End Implementation Slice (Phase 1 — Awaiting Approval)

Rather than starting a large visual builder or touching `store.ts` migrations, **Phase 1** proves one real, high-value customization end-to-end by **extending the existing Workshop Settings engine**:

### Recommended Slice: Configurable "Vehicle Arrival Photograph" (Optional/Required Intake Observation Media) + Checkpoint Proof on `intake.inspection`
*(Alternative simpler variant if preferred: text/choice field "Additional intake observation" — note text/choice custom fields ALREADY work in `workshopSetup.ts`, so adding a **real protected-storage custom media field type `PHOTO_ATTACHMENT`** OR completing a **configurable `DIAGNOSIS` mandatory checkpoint** delivers genuine new end-to-end proof without faking anything!)*

**Exact Slice Proposal — Option A (Recommended): Configurable Intake `PHOTO_ATTACHMENT` Custom Field bound to real `intakeAttachments` private storage**
1. **Extension-Point Contract:**
   - Extend `WorkshopCustomFieldTypeSchema` with `'PHOTO_ATTACHMENT'` (strictly allowed on `section: 'INTAKE'` only for Phase 1; **cannot** satisfy `IMAGE_QUALITY`, `PART_CODE`, `REPORT_OCR`, or `QC_SUPERVISOR` proof!).
   - Reuses existing `POST /api/bookings/:id/attachments` validation pipeline (`validateAndDecodeUploadedImage`, UUID private file in `DATA_DIR/evidence/intake-*.png|jpg`, SHA-256 verification on read) and links returned `attachmentId` inside `booking.inspection.customFieldValues[]`.
   - Enforces `requiredAtIntake` on `POST /api/bookings/:id/inspect` **only** when the referenced `attachmentId` exists on `booking.intakeAttachments[]` with verified metadata.
   - Respects `customerDisplayAllowed` opt-in in `RepairPassportModal.tsx` (default `false` — internal only unless manager opts in; never enters `RepairCase` embeddings).
2. **Affected Files (Minimal, Surgical):**
   - `src/server/schema.ts` (add `'PHOTO_ATTACHMENT'` to `WorkshopCustomFieldTypeSchema` + optional `attachmentId` link)
   - `src/shared/types.ts` (mirror type)
   - `src/server/workshopSetup.ts` (validate `PHOTO_ATTACHMENT` rules: `INTAKE` only, no min/max/options, verify referenced `attachmentId` belongs to the booking)
   - `src/client/components/WorkshopSettingsView.tsx` (expose `"Arrival Photo"` option in existing field builder + preview note stating "Internal/intake photo only — does not count as QC repair proof")
   - `src/client/components/WorkshopCustomFieldsForm.tsx` (render real upload button hitting `POST /api/bookings/:id/attachments` with preview + SHA-verified display)
   - `src/client/components/BookingsView.tsx` (pass booking ID + attachment refresh callback)
   - `src/client/components/RepairPassportModal.tsx` (display linked intake photo thumbnail **only** when `customerDisplayAllowedSnapshot === true`)
   - `tests/workshop_setup.test.ts` (add end-to-end slice assertions)
   - `package.json` (include `phase7a_passport.test.ts`, `phase7b_repeat_intelligence.test.ts`, and `workshop_setup.test.ts` in `"test"` script)
3. **Data Impact & Risks:**
   - **Zero breaking migration:** Existing `bookings`, `jobs`, `workshopSetupSeries`, and `workshopSetupVersions` remain 100% schema-compatible.
   - **Key Risk:** Users might confuse an arrival photo with QC repair proof → mitigated by explicit UI badge/copy + zero connection to `jobRequirements` / `computeReleaseGateStatus`.
   - **Key Risk:** Orphaned attachment ID references across bookings → mitigated by server-side check requiring `attachmentId` to exist inside **that exact booking's** `intakeAttachments[]`.
4. **Acceptance Tests (Phase 1 Exit Gate):**
   1. `ADMIN` creates & publishes a `BRANCH:chennai` setup adding required `PHOTO_ATTACHMENT` `"Vehicle arrival photograph"`; old bookings remain untouched (`setupSnapshot` pinned).
   2. `ADVISOR` creates a new booking in `chennai`, checks in, attempts `POST /api/bookings/:id/inspect` without photo → rejected `422`.
   3. `ADVISOR` uploads a disguised/non-image file → rejected before storage; uploads a valid PNG → stored privately with SHA-256.
   4. `ADVISOR` completes inspection linking that `attachmentId` → persists & passes. Cross-booking `attachmentId` tampering → rejected `422`.
   5. Booking in `coimbatore` does **not** show the `chennai` field.
   6. `RepairPassportModal` hides the photo when `customerDisplayAllowed: false` and displays it when `true`.
   7. Delivered job's `RepairCase` embedding & release gate remain completely unaffected (photo never counts toward `IMAGE_QUALITY` or `QC_SUPERVISOR`).
   8. Full `npm run lint`, `npm run build`, and unified `npm test` (20+ tests) pass.

---

## 5. Approval Request

Please confirm:
1. Approval to adopt the **unified Phase 0–10 numbering** above.
2. Whether you want **live `data/` left as-is** (currently `rev: 19`, `2` draft setup series, `0` jobs) or **restored from `backups/data-backup-pre-setup-2026-12-19T16-20-03-780Z`** (`JOB-2026-0001`, `rev: 64`) before Phase 1.
3. Approval to begin **Phase 1 (Option A: `PHOTO_ATTACHMENT` end-to-end intake slice + adding the 3 omitted tests to `npm test`)**.
