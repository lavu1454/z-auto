# Z Auto Phase 8A — Tenant Boundary & Persistence Dependency Audit

- **Audit Date:** 2026-12-20 (UTC)
- **Phase Status:** Phase 8A read-only assessment complete. **No application code, live data, authentication, or persistence engine was modified.**
- **Supersedes / Extends:** `Z_AUTO_DATA_AND_TENANT_BOUNDARY_AUDIT.md` and `Z_AUTO_EXISTING_PRODUCT_AUDIT.md` (Phase 0 baseline) after completion of Phases 1–7 and the Phase 7 rendering-parity fix.
- **Evidence Labelling Key:**
  - **Verified in code** — Confirmed directly in current source files.
  - **Verified at runtime** — Confirmed via read-only inspection, checksums, snapshot rehearsal, or existing test suite output.
  - **Documented / unverified on this applet** — Known from platform documentation or prior reports; not provisioned or probed during read-only Phase 8A.
  - **Proposed (not implemented)** — Design recommendation for Phase 8B+; awaiting explicit approval.

---

## 1. Post-Phase-7 Codebase & Runtime Delta vs. Phase 0

| Metric | Phase 0 Baseline | Post-Phase-7 Current (**Verified**) | Delta |
|---|---:|---:|---:|
| Server source files (`src/server/*.ts`) | 12 files / 13,907 lines | **16 files / 23,248 lines** | +4 files, +9,341 lines |
| Shared modules (`src/shared/*.ts`) | 1 file / 1,676 lines | **3 files / 3,803 lines** | +2 files, +2,127 lines |
| Client components (`src/client/components/*.tsx`) | 22 files | **23 files** | +1 file |
| Express API routes (`src/server/app.ts`) | 72 routes (6,047 lines) | **95 routes (8,345 lines)** | +23 routes, +2,298 lines |
| Test files (`tests/*.test.ts`) / passing tests | 12 files / 20 tests | **19 files / 57 tests (57/57 PASS)** | +7 files, +37 tests |
| `StoreStateSchema` array collections | 22 arrays | **32 arrays** (incl. Phase 4–7 LCNC) | +10 collections |
| Live `data/state.json` | rev 19 (post-reset) | **rev 69, `1,377,553` bytes, schema v2** | Restored + Phases 1–7 preserved |

New server/shared modules since Phase 0 (**Verified in code**):
- `src/server/dropdownMasters.ts` (1,312 lines)
- `src/server/extensionRegistry.ts` (548 lines)
- `src/server/formLibrary.ts` (484 lines)
- `src/server/reportDesigner.ts` (794 lines)
- `src/shared/conditionalRules.ts` (577 lines)
- `src/shared/reportLayout.ts` (483 lines)

---

## 2. Current Company, Branch, User & Authentication Model (**Verified in code**)

- **Single-tenant datastore:** `StoreState.tenantId` (`src/server/schema.ts:715`) holds a single top-level string hardcoded to `'tenant-demo'` via:
  - `src/server/config.ts:55` (`tenantId: 'tenant-demo'`)
  - `src/server/seed.ts:111,117` (both seeded branches hardcoded to `'tenant-demo'`)
  - `src/server/store.ts:80-85` (`createEmptyStoreState(tenantId)` populates the single tenant string)
- **Live branches in `data/state.json` (**Verified at runtime**):**
  - `chennai` (`Chennai Service Hub`, `tenantId: "tenant-demo"`)
  - `coimbatore` (`Coimbatore Service Hub`, `tenantId: "tenant-demo"`)
- **User model (`StoredUserSchema`, `src/server/schema.ts`):**
  - Fields: `id`, `username`, `displayName`, `passwordHash`, `salt`, single `role`, `allowedBranchIds[]`, `active`, `demo`.
  - **No `tenantId`, no `companyId`, no `memberships[]`, no email/identity verification, no per-branch role map.**
  - All 10 seeded accounts in live `data/state.json` have `demo: true` (`advisor.chn`, `advisor.cbe`, `manager.demo`, `tech.chn`, `tech.cbe`, `parts.chn`, `parts.cbe`, `qc.demo`, `billing.chn`, `admin.demo`).
  - Default demo password fallback `'ZAutoDemo#2026'` exists in `src/server/config.ts:39` and `src/server/seed.ts:145` when `DEMO_USER_PASSWORD` is unset (scrypt-hashed per user when stored).
  - `DEMO_MODE` defaults to `true` (`src/server/config.ts:33-37`).
- **Session management (`src/server/auth.ts:41-135`):**
  - File-backed `DATA_DIR/sessions.json` with SHA-256 token hashes (`tokenHash`, `userId`, `createdAt`, `expiresAt`, `lastSeenAt`), 8-hour TTL (`config.ts:54`).
  - `HttpOnly; Secure; SameSite=None; Partitioned` cookie over HTTPS; bearer token fallback supported (`auth.ts:137-180`).
  - `csrfOriginGuard` (`auth.ts:182-222`) blocks `sec-fetch-site: cross-site` and mismatched `Origin` headers; requests without `Origin` (non-browser API clients) are allowed.
  - `createRequireAuth` (`auth.ts:224-261`) checks `user.active` on each request, **but `SessionManager` still has no `revokeAllSessionsForUser(userId)` helper**, and sessions carry **no `companyId`/`membershipId` or membership version**.
  - On `sessions.json` parse failure (`auth.ts:64-67`), `sessions` silently resets to empty (acceptable for ephemeral tokens, not for audited production revocation).
- **Demo role switching:**
  - `GET /api/auth/demo-accounts` (`app.ts:447`) and `POST /api/auth/demo-login` (`app.ts:532`) are gated by `config.demoMode`. When `DEMO_MODE=false`, demo login is rejected and demo fixtures (`GET /api/demo/fixtures/:jobId/:requirementId`, `app.ts:4408`) are blocked.

---

## 3. Complete `StoreState` Collection & Tenant-Key Inventory (`src/server/schema.ts:712-750`)

All **32 array collections** (**Verified in code**; live counts **Verified at runtime** from `data/state.json` rev 69):

| Collection | Live Count (rev 69) | Explicit `tenantId`? | Branch Key? | Tenant Resolution / Isolation Notes |
|---|---:|---|---|---|
| `branches[]` | 2 | **Yes** | `id` | Root branch records (`chennai`, `coimbatore`). |
| `users[]` | 10 | **NO** | `allowedBranchIds[]` | Single role; implicit single-tenant. **Blocker for multi-company.** |
| `customers[]` | 1 | **NO** | `branchId` | No tenant key; cannot cleanly share across company branches without `companyId`. |
| `vehicles[]` | 1 | **NO** | `branchId` | No tenant key; registration uniqueness must be scoped per company. |
| `bookings[]` | 1 | **NO** | `branchId` | Holds `intakeAttachments[]` + pinned `setupSnapshot` / `configManifestId`. |
| `jobs[]` | 1 | **NO** | `branchId` | Holds `displayNumber`, `assignedTechnicianId`, `setupSnapshot`, `repeatAssessment`. |
| `tasks[]` | 2 | **NO** | Via `jobId` | Snapshotted repair tasks; no direct `companyId`/`branchId`. |
| `inventory[]` | 10 | **NO** | `branchId` | Stock levels keyed by `branchId` + `sku`. |
| `reservations[]` | 0 | **NO** | `branchId` | Part reservations/issues linked to `jobId`. |
| `repairCases[]` | 77 | Optional (`tenantId?`) | `branchId` | 69 `QC_PASSED` eligible, 4 `UNDER_REVIEW`, 4 `QC_FAILED`. Live records all have `tenantId: "tenant-demo"`. |
| `evidenceTemplates[]` | 8 | Global | Global | Platform seed catalog (`seed/evidence_templates.json`). |
| `conditionalPartRequirements[]` | 2 | Global | Global | Platform conditional proof rules. |
| `jobRequirements[]` | 7 | **NO** | Via `jobId` | Per-job/estimate snapshotted proof requirements. |
| `evidence[]` | 6 | **NO** | Via `jobId` | 4 file-backed PNGs in `data/evidence/` + hashes/OCR/QR metrics. |
| `qcReviews[]` | 1 | **NO** | Via `jobId` | Independent QC decision + `evidenceSnapshotHashes`. |
| `invoices[]` | 1 | **NO** | `branchId` | Sequential `INV-YYYY-NNNN` derived from `draft.invoices.length + 1`. |
| `deliveries[]` | 1 | **NO** | `branchId` | Delivery/handover snapshots. |
| `feedback[]` | 1 | **NO** | `branchId` | Post-delivery customer follow-ups. |
| `workLogs[]` | 10 | **NO** | `branchId` | Append-only operational task log. |
| `workshopSetupSeries[]` | 1 | **Yes** | `branchId \| null` | Unpublished `"Chennai Main AC Setup"` draft (`draftRevision: 1`, `activePublishedVersionId: null`). |
| `workshopSetupVersions[]` | 0 | **Yes** | `branchId \| null` | Immutable published setup snapshots. |
| `dropdownMasterSeries[]` | 0 | **Yes** | `branchId \| null` | Phase 4 master-data drafts/pointers. |
| `dropdownMasterVersions[]` | 0 | **Yes** | `branchId \| null` | Phase 4 immutable published master versions. |
| `configManifests[]` | 0 | **Yes** | `branchId` | Pinned configuration manifests (`platformPolicyVersion`, version refs). |
| `brandingAssets[]` | 0 | **Yes** | `branchId \| null` | Phase 7 uploaded logo metadata (`storedFilename`, `sha256`, `scopeType`). |
| `brandingSeries[]` | 0 | **Yes** | `branchId \| null` | Phase 7 branding draft series. |
| `brandingVersions[]` | 0 | **Yes** | `branchId \| null` | Phase 7 immutable published branding versions. |
| `reportTemplateSeries[]` | 0 | **Yes** | `branchId \| null` | Phase 7 report template draft series. |
| `reportTemplateVersions[]` | 0 | **Yes** | `branchId \| null` | Phase 7 immutable published template versions. |
| `issuedReports[]` | 0 | **Yes** | `branchId` | Phase 7 immutable issued passport snapshots + `snapshotSha256`. |
| `reportAmendments[]` | 0 | **Yes** | `branchId` | Phase 7 post-delivery amendment records (separate from snapshot). |
| `auditLogs[]` | 60 | **NO** | `branchId \| null` | Append-only audit trail; lacks `tenantId` / `companyId` for multi-company scoping. |

**Missing collections required for Phase 8B+ (**Proposed**):**
- `companies` (replaces single top-level `tenantId`)
- `company_memberships` (user ↔ company ↔ role(s) ↔ branch scopes ↔ status ↔ version)
- `membership_invitations` (pending email/token invites with expiry & single-use hash)
- `branch_transfer_logs` (audited branch assignment changes)
- `platform_standard_packs` (versioned standard config pack assigned at company provisioning)
- `platform_repair_knowledge` (explicitly governed, anonymized platform-level cases — strictly separate from private company `repairCases`)
- `schema_migrations` / `migration_runs` (versioned, idempotent migration audit)

---

## 4. Critical Tenant-Boundary & Security Findings (Current Code)

| # | Finding | Severity | Status | Evidence |
|---|---|---|---|---|
| 1 | **`GET /api/workshop-setup/branding/assets/:assetId` omits tenant check** — checks `assertBranchAccess` only when `scopeType === 'BRANCH'`; a `TENANT`-scoped logo has no tenant ownership check against the caller. | **High** (cross-company leak in multi-tenant DB) | **Verified in code** | `src/server/app.ts:7629-7635` |
| 2 | **`GET /api/admin/backup/export` & `POST /api/admin/backup/restore` are global** — gated only by `requireRoles('ADMIN')`. In a multi-company SaaS deployment, a company `ADMIN` would export/wipe every company's records, `evidenceDir`, and `brandingDir`. | **Critical** (multi-tenant blocker) | **Verified in code** | `src/server/app.ts:5628`, `5772-5930` |
| 3 | **Single hardcoded `tenantId: 'tenant-demo'`** across `config.ts`, `seed.ts`, and `StoreState.tenantId`. | **Critical** (multi-tenant blocker) | **Verified in code** | `src/server/config.ts:55`, `src/server/seed.ts:111,117`, `src/server/schema.ts:715` |
| 4 | **`StoredUser` has no `companyId`/`memberships[]` and only one global `role`**. | **High** (blocks company transfers & flexible staffing) | **Verified in code** | `src/server/schema.ts`, `src/server/auth.ts:29-39` |
| 5 | **No `revokeAllSessionsForUser(userId)`** and no session `membershipVersion` / `companyId` binding. | **Medium–High** | **Verified in code** | `src/server/auth.ts:41-135, 224-261` |
| 6 | **Sequential IDs collide in multi-tenant/concurrent setups** — `nextJobDisplayNumber` (`draft.jobs.length + 1`) and `nextInvoiceNumber` (`draft.invoices.length + 1`) are global array counts. | **High** (cross-company numbering & collision risk) | **Verified in code** | `src/server/workflow.ts:221-231` |
| 7 | **QC independence still checks `assignedTechnicianId` only** — does not check `workLogs[].actorId`, `evidence[].uploadedBy`, `tasks[].completedBy`, or reassignment history (unchanged since Phase 0). | **Medium** (workflow governance) | **Verified in code** | `src/server/app.ts:4190-4211` |
| 8 | **Flat shared private media directories** (`data/evidence/`, `data/branding/`) — no per-company prefix/namespace on disk. Path confinement (`resolveSafeEvidencePath`, `resolveSafeBrandingAssetPath`) prevents traversal, not multi-tenant misrouting if IDs collide or handlers omit `companyId`. | **Medium–High** | **Verified in code** | `src/server/config.ts:47-48`, `src/server/evidence.ts:538-554`, `src/server/reportDesigner.ts:71-78` |
| 9 | **Module-level catalog embedding cache (`cachedCatalogVectors`)** in `workshopSetupAi.ts` keyed only by `transformersCacheDir` — safe while it caches only static `CANONICAL_FIELD_CATALOG`, **must NOT be reused** for tenant-specific custom field catalogs without including `(companyId, branchId, catalogVersionHash)`. | **Low** (current) / **High** (if extended) | **Verified in code** | `src/server/workshopSetupAi.ts:930-949` |
| 10 | **Global `repairCases` retrieval relies on app-layer `isCaseVisibleToUser`** deriving authorized tenants from `user.allowedBranchIds → branches[].tenantId`. No DB-level RLS or separate tenant index exists yet. | **High** (defense-in-depth gap) | **Verified in code** | `src/server/knowledge.ts:185-206, 719` |
| 11 | **Restore endpoint body limit (`50mb`) with Base64 encoding** (~33% overhead) caps single-bundle backup restores at ~35 MiB of binary assets. | **Medium** (operational scalability) | **Verified in code** | `src/server/app.ts:344-345` |
| 12 | **Default `StoreState` startup migration omits Phase 5–7 keys in `migrateParsedStoreState`**, relying on Zod `.default([])` for `configManifests`, `branding*`, `reportTemplate*`, `issuedReports`, and `reportAmendments`. Explicit versioned migration tooling is needed for durable DB. | **Low** (current) / **Medium** (migration hygiene) | **Verified in code** | `src/server/store.ts:61-78` |

---

## 5. API Endpoint Authorization Summary (95 Routes, **Verified in code**)

| Auth Category | Route Count | Representative Routes | Tenant-Boundary Gap in Multi-Company Target |
|---|---:|---|---|
| `PUBLIC` | 5 | `GET /api/health`, `GET /api/auth/demo-accounts`, `POST /api/auth/login`, `POST /api/auth/demo-login`, `POST /api/auth/logout` | Must disable demo endpoints when `DEMO_MODE=false`; login/SSO must resolve company memberships. |
| `ANY_AUTH` | 25 | `/api/auth/me`, `/api/branches`, `/api/templates`, `/api/dashboard`, `/api/customers`, `/api/vehicles`, `/api/bookings`, `/api/jobs`, `/api/jobs/:id/passport`, `/api/evidence/:id/file`, `/api/workshop-setup/branding/assets/:assetId`, `/api/repair-cases`, `/api/audit`, etc. | Must derive `companyId` from verified session membership on every read; **`branding/assets/:assetId` lacks explicit tenant check**. |
| `ADMIN` only | 2 | `POST /api/admin/backup/restore`, `POST /api/admin/seed-import` | Must be elevated to **`PLATFORM_ADMIN`** (never accessible to company admins). |
| `ADMIN, MANAGER` | 34 | Workshop setup CRUD/publish/revert, dropdown masters, document import, report designer & branding CRUD/publish, `GET /api/admin/backup/status`, `GET /api/admin/backup/export` | Must split platform-wide ops (`backup/status`, `backup/export`) from company-scoped config ops; require explicit `companyId` filter + membership check. |
| Operational roles (`ADVISOR`, `TECHNICIAN`, `PARTS`, `QC`, `BILLING`, `MANAGER`, `ADMIN`) | 29 | Job lifecycle mutations, estimate/approve/assign/parts/work-logs/complete-task/evidence/qc-review/invoice/payment/release/repeat/feedback/amendments | Must scope every record lookup by `(company_id, branch_id)` — never by bare `:id` alone. |

---

## 6. Transaction, Concurrency & Storage Semantics (**Verified in code**)

- **In-process single-writer queue (`PersistentStore.mutate`, `src/server/store.ts:237-273`):**
  - Serializes mutations inside **one Node.js process** via chained promise `this.writeQueue`.
  - Deep-clones `this.state` via `structuredClone` (`store.ts:252`), executes `mutator(draft)`, increments `draft.revision`, validates full `StoreStateSchema.parse(draft)`, writes `state.json` atomically (`tmp + fsync + rename`), then writes `state.json.bak` atomically (`store.ts:259-260`).
  - **Strength:** Full rollback on mutator throw or Zod validation failure (no partial in-memory or on-disk commit).
  - **Critical Multi-Instance Limitation:** Does **NOT** work across multiple containers/Cloud Run instances or concurrent processes. Two instances mounting the same storage will silently overwrite each other. Also re-serializes the entire `1.38 MB` (and growing) JSON blob on every mutation (O(N) write amplification).
  - **Crash-window edge case:** `state.json` and `state.json.bak` are replaced sequentially (not a single transactional commit across DB + files); external evidence/branding PNGs are written outside `store.mutate` with best-effort cleanup (`deletePrivateEvidenceFileQuietly`).
- **On-disk storage paths (`src/server/config.ts:43-51`):**
  - `DATA_DIR/state.json`, `DATA_DIR/state.json.bak`, `DATA_DIR/sessions.json`
  - `DATA_DIR/evidence/` (`4` PNGs, `2.7 MB` total live)
  - `DATA_DIR/branding/` (absent in live; logo files named `logo-${sha256}${ext}` when created)
  - `CACHE_DIR/transformers/` (BGE-small ONNX cache), `CACHE_DIR/tesseract/` (`eng` tessdata cache)
  - Transient blank-form uploads (`workshopSetupAi.ts`) processed in memory and **not** persisted to disk.
- **Background jobs / timers:** No persistent job queue, cron, or `setInterval` workers exist (**Verified in code**). The only `setTimeout` in `src/server/` is an OCR/embedding timeout guard (`workshopSetupAi.ts:585`).

---

## 7. Repair Knowledge, Retrieval & Cache Boundaries (**Verified in code**)

- `src/server/knowledge.ts:152-158`: `isCaseEligibleForRetrieval` enforces `eligibleForRetrieval === true && qualityStatus === 'QC_PASSED' && repeatComplaint === false`.
- `src/server/knowledge.ts:191-206`: `isCaseVisibleToUser` derives authorized `tenantId`(s) from `user.allowedBranchIds → branches[].tenantId` and rejects mismatches.
- `src/server/knowledge.ts:78-138` & `209-291`: Embedding inputs and client-sanitized responses strip `vector[]`, customer names/contacts, vehicle registrations, and custom field values.
- **Gap for multi-company:** Vectors live inline inside `state.json` (`repairCases[].vector`, 384-d float arrays). There is no hard SQL `company_id` predicate, no separate `platform_repair_knowledge` table, and no per-company embedding namespace. Cross-company sharing must remain **disabled by default**.

---

## 8. Confirmed Pre-Phase-8 Snapshot & Off-Container Backup Status

- **Live baseline verified (`data/state.json`):** `revision: 69`, `schemaVersion: 2`, `tenantId: "tenant-demo"`, SHA-256 `25f7e5f203602ecce23e3889797aa177fddd829dfea9dbd4e5c821b48232aea4`, `JOB-2026-0001` (`DELIVERED`), `"Chennai Main AC Setup"` (`draftRevision: 1`, `activePublishedVersionId: null`), `77` repair cases, `4` evidence PNGs, `60` audit logs, `6` Phase 0 `Z_AUTO_*.md` audit reports.
- **Pre-Phase-8 safety snapshot created & verified:** `backups/data-backup-pre-phase8-2026-12-20T12-22-25-669Z` (`7/7` files SHA-256 verified, `_SNAPSHOT_MANIFEST.json` written).
- **Disposable restore rehearsal:** Restored to `/tmp/zauto-p8a-rehearsal-0LRGu8` (removed immediately after): `7/7` files matched, `revision: 69`, `JOB-2026-0001: DELIVERED`, `4` evidence files present, `allEvidenceHashesVerified: true`.
- **Off-container backup status:** **NOT PRESENT (`false`).** All `14` folders in `backups/` reside on the same ephemeral gVisor container disk as `data/`. See `Z_AUTO_PHASE8_INFRASTRUCTURE_FEASIBILITY.md` Section 5 for the mandatory administrator export procedure.
