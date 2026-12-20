# Z Auto Workflow Extension Point Catalog (Phase 0)

- **Audit Date:** 2026-12-20 (UTC)
- **Scope:** Verified end-to-end workshop lifecycle stages, supported vs. unsupported extension points, multi-service & task-level configuration gaps (**Focus Area 1**), mandatory custom-field validation checkpoints (**Focus Area 2**), and real-world workflow exceptions & recovery behavior (**Focus Area 10**).
- **Labelling Key:** **Verified in code** | **Verified at runtime** | **Reported but unverified** | **Proposed**

---

## 1. Verified End-to-End Lifecycle Stages (Verified in code)

From `JobStageSchema` (`src/server/schema.ts:13-31`) and `BookingStatusSchema` (`src/server/schema.ts:33-39`):

1. **Booking:** `BOOKED` (`POST /api/bookings`) → resolves & pins `setupSnapshot` from `(branchId, serviceType)`.
2. **Check-in:** `CHECKED_IN` (`POST /api/bookings/:id/check-in`).
3. **Initial Intake Inspection:** `INSPECTED` (`POST /api/bookings/:id/inspect`) → validates & persists `INTAKE` custom fields + custom checklist items; optional `intakeAttachments[]` (`POST /api/bookings/:id/attachments`).
4. **Job Card Creation:** `JOB_CREATED` (`POST /api/bookings/:id/job-card`) → copies booking `setupVersionId` / `setupSnapshot` onto `JobCard`.
5. **Diagnosis & Knowledge Lookup:** `PATCH /api/jobs/:id` + `POST /api/jobs/:id/similar-cases` → persists `DIAGNOSIS` custom fields, DTCs, structured symptoms, diagnostic tests, ruled-out causes.
6. **Estimate Creation / Revision:** `ESTIMATED` (`POST /api/jobs/:id/estimate`) → supports **multiple repair-type line items** (`items[].repairType`), optional client prefill from `servicePresets`.
7. **Customer Approval:** `APPROVED` (`POST /api/jobs/:id/approve`) → snapshots `tasks[]` and `jobRequirements[]` (from `evidenceTemplates` + conditional `MATERIAL_ISSUE` / `PART_CODE`).
8. **Technician & Bay Assignment:** `ASSIGNED` (`POST /api/jobs/:id/assign`).
9. **Parts Allocation / No-Parts Confirmation:** `PARTS_READY` (`POST /api/jobs/:id/allocate-parts`) → atomic stock reserve + auto `MATERIAL_ISSUE` check.
10. **Repair Execution & Evidence:** `IN_REPAIR` (`POST /api/jobs/:id/start`, `POST /api/jobs/:id/work-logs`, `POST /api/jobs/:id/complete-task`, `POST /api/jobs/:id/requirements/:rid/evidence`).
11. **Submit for QC:** `QC_PENDING` (`POST /api/jobs/:id/submit-qc`).
12. **Independent QC Review:** `QC_PASSED` or `QC_REWORK` (`POST /api/jobs/:id/qc-review`) → records `evidenceSnapshotHashes` & satisfies `QC_SUPERVISOR`.
13. **Invoice Generation:** `BILLED` (`POST /api/jobs/:id/invoice`) → recomputes integer paise totals from approved estimate.
14. **Payment Recording:** `PAID` (`POST /api/jobs/:id/payment`) → manual demo payment matching exact invoice total.
15. **Vehicle Release & Case Publication:** `DELIVERED` (`POST /api/jobs/:id/release`) → 8-invariant release gate + idempotent verified `RepairCase` publish + BGE embedding index.
16. **Post-Delivery Follow-Up:** `POST /api/jobs/:id/feedback`, `POST /api/jobs/:id/confirm-repeat` (linked follow-up bookings/jobs).
17. **Terminal / Exception Stages:** `CLOSED` (referenced in guards; no dedicated close endpoint verified in `app.ts`), `CANCELLED` (`POST /api/jobs/:id/cancel`).

---

## 2. Extension Point Catalog (Current vs. Proposed Registry)

| Extension Point ID (Proposed) | Attached Lifecycle Stage / API | Persisted Target | Current Support Status | Protected Platform Invariants | Evidence |
|---|---|---|---|---|---|
| `booking.intake_form` | `POST /api/bookings` → `POST /api/bookings/:id/inspect` | `bookings[].inspection.customFieldValues[]` | **Supported today** (`INTAKE` custom fields) — **Verified in code** | `odometerKm`, `fuelLevel`, `notes`, `expectedSetupVersionId`, `branchId` | `app.ts:1225-1258` |
| `booking.intake_checklist` | `POST /api/bookings/:id/inspect` | `bookings[].inspection.customChecklistValues[]` | **Supported today** (custom checklist items) — **Verified in code** | Default checklist items remain independent; NA requires reason when disallowed | `app.ts:1233-1255` |
| `booking.intake_media` | `POST /api/bookings/:id/attachments` | `bookings[].intakeAttachments[]` + private PNG/JPEG | **Partially supported** (fixed uploader; **not** bound to configurable custom media fields) — **Verified in code** | Magic-byte check, Jimp decode, SHA-256, **never** counts as QC repair proof | `app.ts:1281-1361` |
| `job.diagnosis_form` | `PATCH /api/jobs/:id` | `jobs[].customDiagnosticValues[]` | **Supported today (partial)** — saves values, **no** mandatory checkpoint gate — **Verified in code** | `dtc`, `diagnosis`, `actualCause`, `expectedRevision`, assigned-tech ownership | `app.ts:2100-2122` |
| `job.estimate_presets` | `POST /api/jobs/:id/estimate` (client prefill) | `jobs[].estimate.items[]` | **Supported today** (client-side preset prefill; validated `repairType`) — **Verified in code** | Integer paise recomputation on server; approval required before task execution | `workshopSetup.ts`, `JobDetailView.tsx` |
| `task.diagnostic_fields` | Per `RepairTask.repairType` after approval | *(None yet)* | **Missing / Conflict — Verified in code** | Must not alter snapshotted `evidenceTemplates` or bypass `QC_SUPERVISOR` | `app.ts:1041`, `1464-1471` |
| `task.repair_checklist` | `POST /api/jobs/:id/complete-task` | *(None yet)* | **Missing — Proposed** | `actualWork` required; `TECHNICIAN_CONFIRMATION` only by assigned tech | `app.ts:2739-2851` |
| `task.evidence_policy` | `POST /api/jobs/:id/approve` (snapshot) | `jobRequirements[]` | **Hardcoded seed only** (`seed/evidence_templates.json`, 8 repair types) — **Verified in code** | `MATERIAL_ISSUE`, `PART_CODE`, `QC_SUPERVISOR` cannot be disabled by tenant config | `seed/evidence_templates.json` |
| `qc.review_checklist` | `POST /api/jobs/:id/qc-review` | `qcReviews[].taskChecks[]` | **Fixed payload only** — **Verified in code** | `QC` role only, physical inspection attestation, independent reviewer check | `app.ts:3553-3780` |
| `delivery.handover_checklist` | `POST /api/jobs/:id/release` | `deliveries[].handoverChecklist[]` | **Freeform array only** (no configured template) — **Verified in code** | 8 backend release gate invariants cannot be bypassed | `app.ts:4149-4337` |
| `report.passport_template` | `GET /api/jobs/:id/passport` | *(Dynamic read; no snapshot record)* | **Opt-in field display only** (`customerDisplayAllowedSnapshot`) — **Verified in code** | Must not leak internal/private fields, raw paths, or unapproved proof | `app.ts:1560-2042` |

---

## 3. Critical Conflict — Multiple Services & Task-Level Config (Focus Area 1)

- **Verified in code:**
  - `Booking` and `JobCard` store **only one** `serviceType?: string` (`src/server/schema.ts:129`, `452`).
  - `resolveEffectiveSetup(draft, booking.branchId, booking.serviceType ?? null)` (`src/server/app.ts:1041-1045`) pins **exactly one** `WorkshopSetupRuntimeSnapshot` for the entire booking and job card.
  - Meanwhile, `EstimateRequestSchema` (`src/server/schema.ts:878-898`) allows **multiple different `repairType` tasks in one job card** (e.g., `AC_SYSTEM_REPAIR` + `OIL_FILTER_REPLACEMENT` + `BRAKE_SERVICING`), and `snapshotTasksAndRequirementsForApproval` attaches `evidenceTemplates` **per `RepairTask.repairType`**.
- **Real-world impact:** If a customer books `AC_SYSTEM_REPAIR` and the advisor adds `BRAKE_SERVICING` and `OIL_FILTER_REPLACEMENT` during estimation, Z Auto attaches brake/oil *evidence templates* correctly, **but does NOT resolve or display brake/oil custom diagnostic fields, checklists, or task-specific forms**!
- **Proposed Architecture:** Keep booking-level setup for `intake.*` (which occurs before estimation), and add a **task-level extension resolver** pinned at estimate approval (`POST /api/jobs/:id/approve`) that attaches each task's `repairType` config snapshot onto `RepairTask` (never mutating historical jobs).

---

## 4. Mandatory Custom-Field Validation Checkpoint Matrix (Focus Area 2)

| Form / Field Section | Current Validation Behavior (**Verified in code**) | Gap / Risk | Proposed Checkpoint Rule |
|---|---|---|---|
| `INTAKE` custom fields (`requiredAtIntake: true`) | Strictly enforced **immediately** on `POST /api/bookings/:id/inspect` (`enforceRequired: true`, `app.ts:1231`). | No **draft-save** mode for partial intake inspections; advisors cannot save progress and return for a missing reading without filling dummy values. | Support `SAVE_DRAFT` (type-validate only) vs. `COMPLETE_INSPECTION` (enforce mandatory + visible rules). |
| `INTAKE` custom checklist (`requiredAtIntake: true`) | Strictly enforced on `POST /api/bookings/:id/inspect` (`enforceRequired: true`, `app.ts:1238`). | Same: no partial save. | Same draft vs. complete checkpoint. |
| `DIAGNOSIS` custom fields | `requiredAtIntake` is forced `false` in `workshopSetup.ts:544`. `PATCH /api/jobs/:id` passes `enforceRequired: false` (`app.ts:2119`). | **Zero** mandatory checkpoint exists for diagnosis custom fields (not on save, not before estimate, not before QC submit). | Add explicit `requiredAtCheckpoint: 'NONE' | 'BEFORE_ESTIMATE' | 'BEFORE_SUBMIT_QC'` metadata and validate at the corresponding backend transition. |
| Conditional visibility / hidden mandatory fields | Not implemented yet. | When conditional rules are added (Phase 5 / Stage 5), hidden mandatory fields could deadlock transitions unless rules distinguish `hidden` vs. `required`. | Reject saving any rule that hides a protected mandatory field; skip custom mandatory checks **only** when a valid server-evaluated condition marks the field hidden. |

---

## 5. Real-World Workflow Exceptions & Recovery Behavior (Focus Area 10)

| Exception Scenario | Actual Backend Behavior | Evidence | Recovery Gap / Note |
|---|---|---|---|
| **Job cancellation** | `POST /api/jobs/:id/cancel` works for all stages **except** `PAID`, `DELIVERED`, `CLOSED`, `CANCELLED`. Releases all `ISSUED` inventory reservations back to stock atomically (`releaseIssuedReservationsForJob`). | **Verified in code** (`app.ts:2854-2901`, `workflow.ts:841-862`) | No refund/credit-note flow once `PAID` (manual process). |
| **Estimate revision after approval / parts / QC** | `POST /api/jobs/:id/estimate` allows revising from `JOB_CREATED` through `QC_PASSED`; atomically releases prior issued reservations, resets `partsMode = 'UNSET'`, resets `QC_SUPERVISOR` to `PENDING`, clears `job.qcReviewId`, increments `estimateVersion`, returns stage to `ESTIMATED`. | **Verified in code** (`app.ts:2166-2233`) | Prior evidence rows stay linked to old `estimateVersion`, requiring re-approval & fresh proof snapshot for the new version. Works cleanly; UI should clearly warn before revising after `QC_PASSED`. |
| **QC Rejection (`QC_REWORK`)** | `POST /api/jobs/:id/qc-review` (`decision: 'REJECTED'`) marks `QC_SUPERVISOR` `FAILED`, clears `qcReviewId`, sets stage `QC_REWORK`, appends `qcReviews[]` + `workLogs[]`. `complete-task` & `submit-qc` both allow `QC_REWORK` and clear `FAILED` back to `PENDING`. | **Verified in code** (`app.ts:2758`, `3478`, `3524-3528`, `3726-3773`) | `tasks[].completedAt`/`completedBy` are overwritten on re-completion rather than archived per rework cycle (audit/workLogs preserve history). |
| **Evidence replaced during `QC_PENDING` or `QC_PASSED`** | Atomically revokes `job.qcReviewId`, resets `QC_SUPERVISOR` to `PENDING`, transitions job back to `IN_REPAIR`, logs `QC_INVALIDATED_EVIDENCE_CHANGED`. | **Verified in code** (`app.ts:3104-3124`, `3304-3324`) | Strong safeguard. |
| **Upload failure / rejected evidence retry** | Failed validations (`FAILED` / `REVIEW_REQUIRED`) save attempt record with `version += 1` and exact reason; user can retry uploading a new image. Cross-job duplicate SHA-256 rejected (`409`). | **Verified in code** (`app.ts:3224-3355`) | Orphan file cleanup runs in `catch` if DB mutation fails (`app.ts:3399-3401`). |
| **Mid-job technician reassignment** | `POST /api/jobs/:id/assign` strictly checks `if (job.stage !== 'APPROVED')` (`app.ts:2349`). | **Verified in code** (**Real-world Gap!**) | **No endpoint exists to reassign a technician once a job is `ASSIGNED`, `PARTS_READY`, `IN_REPAIR`, or `QC_REWORK`!** If a technician calls in sick mid-repair, a manager cannot reassign via UI/API. |
| **Concurrent edits (jobs & setup drafts)** | Jobs check `expectedRevision` (`409 REVISION_CONFLICT`); setup drafts check `expectedDraftRevision` (`409 DRAFT_REVISION_CONFLICT`). Note: `expectedRevision` is optional on `work-logs`, `evidence`, `release`, `feedback`. | **Verified in code** (`app.ts:2662`, `3065`, `4177`, `4608`, `5474`) | Good foundation; make optimistic checks consistent on mutating endpoints. |
| **BGE embedding model unavailable at delivery** | Delivery commit **succeeds durably** with `indexStatus = 'PENDING'`; `POST /api/jobs/:id/retry-index` retries embedding later. | **Verified in code** (`app.ts:4318-4394`) | Excellent resilience. |
| **Store corruption (`state.json` invalid JSON/schema)** | `createApiServer` catches `StoreCorruptedError`, exposes degraded `/api/health`, returns `503 STORE_CORRUPTED` on API routes with instruction to restore `state.json.bak`. | **Verified in code** (`app.ts:266-270`, `296-304`) | Safe fail-closed behavior; manual operator intervention required to restore `state.json.bak`. |
| **Backup/Restore safety snapshot** | `POST /api/admin/backup/restore` validates format, file SHA-256s, bundle SHA-256, and writes `data/pre-restore-backups/<ts>` before overwriting state. | **Verified in code** & **Verified at runtime** (`app.ts:5067-5221`) | Works cleanly up to `50mb` JSON cap. |
| **Unclosed/abandoned `CLOSED` stage** | `CLOSED` appears in guard arrays across `app.ts`, but no endpoint transitions `DELIVERED -> CLOSED`. | **Verified in code** | Low priority; document clearly so LCNC rules don't expect a `CLOSE` transition. |
