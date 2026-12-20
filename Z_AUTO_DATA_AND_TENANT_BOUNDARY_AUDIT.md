# Z Auto Data, Persistence, Security & Tenant Boundary Audit (Phase 0)

- **Audit Date:** 2026-12-20 (UTC)
- **Scope:** `StoreState` schema, persistence & container reset risk, tenant/branch/role isolation, multi-technician QC independence, file safety before OCR/parsing, Collective Repair Intelligence boundaries, immutable historical passports vs. repeat assessments, and disposable backup/restore drill verification.
- **Labelling Key:** **Verified in code** | **Verified at runtime** | **Reported but unverified** | **Proposed**

---

## 1. `StoreState` Schema & Collection Inventory (Verified in code)

Defined in `src/server/schema.ts:698-726` (`schemaVersion: 1 | 2`, single top-level `tenantId: string`):

| Collection | Purpose | Tenant Key? | Branch Key? |
|---|---|---|---|
| `branches[]` | Workshop branches (`chennai`, `coimbatore`) | Yes (`tenantId`) | `id` |
| `users[]` | Staff accounts (`passwordHash`, `salt`, single `role`, `allowedBranchIds[]`) | **NO** | `allowedBranchIds[]` |
| `customers[]` | Customer profiles | **NO** | `branchId` |
| `vehicles[]` | Vehicle registrations & specs | **NO** | `branchId` |
| `bookings[]` | Bookings, intake inspection, `intakeAttachments[]`, pinned `setupSnapshot` | **NO** | `branchId` |
| `jobs[]` | Job cards, diagnosis, estimates, approval, assignment, `setupSnapshot`, `customDiagnosticValues`, `repeatAssessment` | **NO** | `branchId` |
| `tasks[]` | Snapshotted repair tasks per approved estimate | **NO** | Via `jobId` |
| `inventory[]` | Branch stock levels | **NO** | `branchId` |
| `reservations[]` | Issued/released part reservations | **NO** | `branchId` |
| `repairCases[]` | 76 synthetic + delivered anonymized repair cases + 384-d BGE vectors | Optional `tenantId?` | `branchId` |
| `evidenceTemplates[]` | 8 repair-type proof templates (`seed/evidence_templates.json`) | Global | Global |
| `conditionalPartRequirements[]` | `MATERIAL_ISSUE`, `PART_CODE` rules | Global | Global |
| `jobRequirements[]` | Per-job/task snapshotted evidence requirements | **NO** | Via `jobId` |
| `evidence[]` | Evidence attempts + hashes + OCR/QR/Jimp metrics | **NO** | Via `jobId` |
| `qcReviews[]` | Independent QC review records + `evidenceSnapshotHashes` | **NO** | Via `jobId` |
| `invoices[]` | Generated invoices + manual demo payments | **NO** | `branchId` |
| `deliveries[]` | Handover/delivery snapshots | **NO** | `branchId` |
| `feedback[]` | Post-delivery customer follow-up records | **NO** | `branchId` |
| `workLogs[]` | Append-only operational/task execution log | **NO** | `branchId` |
| `workshopSetupSeries[]` | LCNC draft series + active published pointer | Yes (`tenantId`) | `branchId \| null` |
| `workshopSetupVersions[]` | Immutable published setup snapshots | Yes (`tenantId`) | `branchId \| null` |
| `auditLogs[]` | Append-only security/workflow audit trail | **NO** | `branchId \| null` |
| `seedMeta` | Seed & enrichment version markers | N/A | N/A |

**Missing collections needed for future LCNC phases (**Verified in code**):**
- `tenants[]` / `memberships[]` (multi-company user membership)
- `masterData[]` / `dropdownSets[]` (shared & dependent dropdowns)
- `passports[]` or `reportSnapshots[]` (immutable historical passport artifacts)
- `reportTemplates[]` / `brandingConfigs[]`
- `platformPolicyVersions` / config manifests

---

## 2. Single-Tenant & Role Boundary Audit

| Finding | Status | Severity | Evidence |
|---|---|---|---|
| `tenantId` is hardcoded to `'tenant-demo'` via config/seed/store defaults. Only one tenant exists per datastore instance. | **Verified in code** | High (blocks multi-company SaaS) | `src/server/config.ts:53`, `src/server/seed.ts:111,117`, `src/server/store.ts:83` |
| `StoredUser` has **no** `tenantId` or `memberships[]`, and supports **only one `role`** (cannot combine `ADVISOR` + `MANAGER` or per-branch roles). | **Verified in code** | High (blocks multi-company & flexible staffing) | `src/server/schema.ts:48-58` |
| `SessionManager` checks `user.active` on each request (`createRequireAuth`), blocking deactivated users, **but** has no `revokeAllSessionsForUser(userId)` helper to purge stale session records immediately. | **Verified in code** | Low–Medium | `src/server/auth.ts:247` |
| `csrfOriginGuard` validates `Origin` header when present and blocks `sec-fetch-site: cross-site`, with `HttpOnly; SameSite=None; Partitioned` cookies over HTTPS. Non-browser clients omitting `Origin` are permitted. | **Verified in code** | Low (standard API trade-off) | `src/server/auth.ts:182-222` |
| Default demo password fallback `'ZAutoDemo#2026'` is hardcoded in `seed.ts` when `DEMO_USER_PASSWORD` env var is unset (scrypt-hashed per user in `state.json`). | **Verified in code** | Medium (must require env/disabled demo mode in prod) | `src/server/seed.ts:145` |
| `GET /api/workshop-setup` returns tenant-wide setups read-only to `MANAGER` and writable only to `ADMIN`; branch setups are restricted to `userCanAccessBranch`. | **Verified in code** | Good | `src/server/app.ts:5224-5253`, `5283-5329` |
| `nextJobDisplayNumber` / `nextInvoiceNumber` use `draft.jobs.length + 1` / `draft.invoices.length + 1`. Safe while single-tenant & append-only; collides if multi-tenant sharing, archiving, or deletions are added. | **Verified in code** | Medium (pre-multi-tenant) | `src/server/workflow.ts:214-224` |

---

## 3. Critical Finding — Multi-Technician QC Independence (Focus Area 6)

- **Finding (**Verified in code**):** `POST /api/jobs/:id/qc-review` checks **only**:
  ```ts
  if (preJob.assignedTechnicianId === authUser.id) // app.ts:3570
  if (job.assignedTechnicianId === authUser.id)    // app.ts:3585
  ```
  and `workflow.ts:439` checks `qcReview.reviewerId !== job.assignedTechnicianId`.
- **Conflict:** It does **NOT** check:
  - `workLogs[].actorId` — Note that `POST /api/jobs/:id/work-logs` (`app.ts:2648`) **explicitly allows the `QC` role** to append work logs!
  - `evidence[].uploadedBy` — Note that `seed/evidence_templates.json` (`IMAGE_QUALITY`, `PART_CODE`, `REPORT_OCR`) **explicitly allows `QC` role** to upload repair evidence!
  - `tasks[].completedBy` — if a task was completed by a different user before reassignment.
  - Prior `assignedTechnicianId` values if a job was reassigned mid-repair (no reassignment history is stored).
- **Proposed Fix (for future Phase):** Track `participantUserIds` / `assignmentHistory[]` on `JobCard` and reject QC approval (`403 FORBIDDEN_SELF_QC`) when `authUser.id` appears in `assignedTechnicianId`, `assignmentHistory`, `tasks[].completedBy`, `workLogs[].actorId` (for repair/task actions), or `evidence[].uploadedBy` (for non-QC-attestation uploads), unless explicitly governed by a documented single-person workshop policy.

---

## 4. File Upload Safety Before OCR / Parsing (Focus Area 5)

| Control | Current Status | Evidence |
|---|---|---|
| Blank-form upload pre-OCR checks | **GOOD — Verified in code**: rejects empty files, `> 5 MiB`, null/`..` filenames, PDF extension & `%PDF-` magic bytes (`PDF_NOT_SUPPORTED`), non-PNG/JPEG magic bytes, full `Jimp.read(buffer)` decode, and `> 12 MP` pixel count **before** invoking Tesseract.js. | `src/server/workshopSetupAi.ts:367-413` |
| Evidence upload safety | **GOOD — Verified in code**: same PNG/JPEG decode + path confinement via `resolveSafeEvidencePath` + UUID filenames + `X-Content-Type-Options: nosniff` + `Cache-Control: no-store` + live SHA-256 verification on read. | `src/server/app.ts:1384-1398`, `3430-3445`, `src/server/evidence.ts` |
| Multer memory buffer cap | **Gap — Verified in code**: `evidenceUpload` uses `multer.memoryStorage()` with `fileSize: 10 * 1024 * 1024` (10 MiB buffered in RAM per concurrent request before the 5 MiB business check rejects it). | `src/server/app.ts:172-179` |
| OCR execution timeout / worker pool | **Gap — Verified in code**: No explicit timeout or concurrency semaphore around `worker.recognize(buffer)`. Large/noisy scans can stall a Node event loop/worker. | `src/server/workshopSetupAi.ts` |
| Malware scanning / EXIF orientation / deskew / PDF / Tamil OCR | **Not implemented — Verified in code**: No antivirus scan hook, no EXIF rotation normalization, no perspective deskew, no multi-page/PDF parser, no `tam` language pack (`eng` only). | `src/server/workshopSetupAi.ts`, `src/server/probes.ts:164` |
| Raw OCR retention & logging | **GOOD — Verified in code**: `POST /api/workshop-setup/import-blank-form` logs only counts/status metadata in `auditLogs`, never raw OCR text or uploaded form images. | `src/server/app.ts:5946-5955` |

---

## 5. Collective Repair Intelligence & Custom Field Boundaries

- **Verified in code** (`src/server/knowledge.ts:177-207`): `isCaseVisibleToUser` derives authorized `tenantId`(s) from `user.allowedBranchIds` cross-referenced with `branches[].tenantId` and denies cross-tenant case access.
- **Verified in code** (`src/server/knowledge.ts:78-138`): Embedding text includes vehicle specs, complaint, DTCs, symptoms, affected system, diagnosis, root cause, repair summary, and tests — **NOT** `customFieldValues`, `customChecklistValues`, `customDiagnosticValues`, customer names, contacts, or vehicle registrations.
- **Verified in code** (`src/server/knowledge.ts:209-291`): `sanitizeRepairCaseForClient` strips `vector` arrays and omits customer/vehicle registration PII.
- **Verified in code** (`src/server/knowledge.ts:152-158`): `isCaseEligibleForRetrieval` enforces `eligibleForRetrieval === true && qualityStatus === 'QC_PASSED' && repeatComplaint === false`.
- **Gap (Focus Area 4 & multi-company):** `WorkshopCustomFieldDef` has `customerDisplayAllowed`, **not** a full `dataClassification` enum (`PUBLIC_CUSTOMER`, `INTERNAL_OPERATIONAL`, `SENSITIVE_PII`, `KNOWLEDGE_ELIGIBLE`) or `platformPolicyVersion` re-check against updated platform safety rules.

---

## 6. Immutable Historical Passports vs. Repeat Assessments (Focus Area 7)

- **Verified in code** (`src/server/app.ts:1560-2042`): `GET /api/jobs/:id/passport` dynamically assembles the response from **live** records (`customer`, `vehicle`, `branch`, `booking`, `job`, `qcReview`, `invoice`, `delivery`, `feedback`, `repairCase`).
- **Conflict with Master Plan Section 14.3:**
  - Updating a customer name/phone, vehicle registration, or branch name silently alters what an already-delivered passport displays.
  - `syncFollowUpStatusOnPublishedCase` and `flagRepairCaseAsRepeat` mutate `RepairCase.followUpStatus`, `repeatComplaint`, `qualityStatus`, and `eligibleForRetrieval` (`src/server/workflow.ts`, `src/server/knowledge.ts:1262-1342`), which is **correct for live knowledge exclusion**, **but** the passport conflates the immutable *at-delivery* snapshot with mutable *post-delivery* follow-up status (no separate stored `DeliveryPassportSnapshot` artifact exists).
- **Proposed Architecture:** Store an immutable `passportSnapshots[]` record at vehicle release (`POST /api/jobs/:id/release`) containing the frozen at-delivery payload + `configManifestId` + branding/template version + SHA-256 digest of accepted evidence, and render post-delivery repeat-repair assessments / follow-ups as a clearly labelled **Post-Delivery Addendum** layer alongside the frozen delivery snapshot.

---

## 7. Persistence, Container Reset & Disposable Restore Drill

### Live Datastore Reset Confirmed (**Verified at runtime**)
- `data/state.json` (SHA-256 `88170a2d6d525236dda9a2c2fe129a59106d035318b616ef05cc784dfd3f1a4b`, `lastSavedAt: 2026-12-20T03:49:26.736Z`) holds `revision: 19`, `jobs: 0`, `customers: 1`, `vehicles: 1`, `bookings: 0`, `evidence: 0`, `repairCases: 76`, `auditLogs: 12`, `workshopSetupSeries: 2` (drafts only), `workshopSetupVersions: 0`.
- Prior delivered state (`JOB-2026-0001`, `revision: 64`, `repairCases: 77`, `4` evidence PNGs) is missing from live `data/` because `DATA_DIR=./data` is ephemeral container storage.

### Backup Size Constraint (**Verified in code**)
- `POST /api/admin/backup/restore` uses `express.json({ limit: '50mb' })` (`src/server/app.ts:277`). Because evidence PNGs/JPEGs are Base64-encoded inside JSON (~33% overhead), a workshop with >~35 MiB of evidence files will exceed the restore body cap. Future production storage must use streaming/object storage + database backups.

### Disposable Backup/Restore Drill Result (**Verified at runtime**)
Executed in isolated `/tmp/zauto-p0-*` directories (cleaned up immediately after; live `data/state.json` SHA-256 remained `88170a2d6d525236...` before and after):
- **Source:** `backups/data-backup-pre-setup-2026-12-19T16-20-03-780Z` (`state.json` SHA-256 `eba9d6c27dcc2fb9dde259636d6190a46176a2149f1387cbdf0124456f759052`).
- **Export (`GET /api/admin/backup/export`):** `format: zauto-backup-v1`, `bundleSha256: 0db3b109a7ec048b090ab285e403cb8ffdd737deba1d1fbff29e04fbddfc7e5a`, `customers: 1`, `vehicles: 1`, `bookings: 1`, `jobs: 1`, `tasks: 2`, `evidenceRecords: 6`, `evidenceFiles: 4`, `qcReviews: 1`, `invoices: 1`, `deliveries: 1`, `feedback: 1`, `repairCases: 77`, `auditLogs: 56` (includes export audit).
- **Restore (`POST /api/admin/backup/restore`):** `restoredFiles: 4`, `verifiedSha256Files: 4`, `allEvidenceHashesMatch: true`, `workLogs: 10`, `auditLogs: 57` (includes restore audit).
- **Post-Restore Passport Check (`GET /api/jobs/:id/passport`):** HTTP `200`, `displayNumber: JOB-2026-0001`, `stage: DELIVERED`, `snapshotComplete: true`, `missingOrTamperedFileCount: 0`, `"5 / 5 task proof(s) from QC snapshot + 2 / 2 QC sign-off(s)"`, `snapshotDisclosures: []`.
