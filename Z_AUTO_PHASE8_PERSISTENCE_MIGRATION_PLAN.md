# Z Auto Phase 8A — Safe Persistence & Data Migration Plan

- **Plan Date:** 2026-12-20 (UTC)
- **Status:** **Proposed design only — no migration code executed, no live data modified.**
- **Baseline Source:** `data/state.json` (rev `69`, `schemaVersion: 2`, `tenantId: "tenant-demo"`, SHA-256 `25f7e5f203602ecce23e3889797aa177fddd829dfea9dbd4e5c821b48232aea4`).

---

## 1. Non-Negotiable Migration Principles

1. **Zero abrupt replacement:** `PersistentStore` (`state.json`) remains intact and read-capable behind a repository interface (`WorkshopRepository`) until disposable migration rehearsals pass and explicit live-cutover approval is granted.
2. **Preserve every original ID, hash, and timestamp:** No UUID regeneration, no timestamp rewriting, no alteration of `snapshotSha256`, `recordedSha256`, `auditLogs`, or `manifestId` chains.
3. **Zero duplication / zero data loss:** Every legacy collection row maps 1:1 (or explicitly normalized 1:N for memberships/media) with idempotent upserts keyed by `(company_id, original_id)`.
4. **Legacy honesty:** `JOB-2026-0001` has no Phase 7 `IssuedReportRecord` (`issuedReports: []`); it must migrate with **zero fabricated issued report snapshots** and continue rendering as `LEGACY_RECONSTRUCTED`.
5. **Atomic cutover & instant rollback:** Writes freeze briefly during final cutover; `state.json` snapshot + pre-cutover DB dump allow immediate rollback.

---

## 2. Explicit Schema Mapping: `StoreState` (JSON v2) → Target PostgreSQL (Relational + JSONB)

All tenant-owned tables carry **`company_id TEXT NOT NULL`**, composite primary/unique keys `(company_id, id)` where referenced across tables, foreign keys enforcing same-company linkage (`FOREIGN KEY (company_id, job_id) REFERENCES jobs(company_id, id)`), and `created_at` / `updated_at` timestamps preserved verbatim.

| Legacy `StoreState` Collection | Target Table(s) | Key Columns & JSONB | Multi-Tenant / Constraint Strategy | Live Count (rev 69) |
|---|---|---|---|---:|
| Top-level `tenantId` (`'tenant-demo'`) | `companies` | `id`, `slug`, `display_name`, `status`, `is_legacy_import`, `standard_pack_version`, `created_at` | Mapped to 1 legacy company row (exact ID `'tenant-demo'` or alias mapping approved by user; recommended: preserve `id='tenant-demo'`, editable display name). | 1 |
| `branches[]` | `branches` | `(company_id, id)` PK, `name`, `code`, `active`, `metadata JSONB` | FK → `companies(id)`. | 2 |
| `users[]` | `users` + `company_memberships` + `membership_branches` | `users`: `id`, `external_auth_uid NULL`, `username`, `display_name`, `password_hash`, `salt`, `is_demo`, `active`. `company_memberships`: `(id, company_id, user_id, role, status, membership_version)`. `membership_branches`: `(membership_id, branch_id)` | Preserves existing `USR-*` IDs and scrypt hashes for legacy accounts (deactivated when `DEMO_MODE=false`); allows multi-company & multi-branch roles later. | 10 |
| `customers[]` | `customers` | `(company_id, id)` PK, `origin_branch_id`, `name`, `contact`, `contact_normalized`, `notes`, `created_at` | Company-owned (shareable across branches of **same** company; never across companies). | 1 |
| `vehicles[]` | `vehicles` | `(company_id, id)` PK, `customer_id`, `origin_branch_id`, `registration`, `registration_norm`, `make`, `model`, `year`, `engine_variant`, `fuel` | `UNIQUE (company_id, registration_norm)`. FK → `customers(company_id, id)`. | 1 |
| `bookings[]` | `bookings` | `(company_id, id)` PK, `branch_id`, `customer_id`, `vehicle_id`, `stage`, `service_type`, `complaint`, `intake_checklist JSONB`, `custom_field_values JSONB`, `custom_checklist_values JSONB`, `setup_snapshot JSONB`, `config_manifest_id`, `intake_attachments JSONB` (or `media_objects` FK) | Composite FKs enforce same-company customer/vehicle/branch. | 1 |
| `jobs[]` | `jobs` + `tenant_sequences` | `(company_id, id)` PK, `branch_id`, `booking_id`, `display_number`, `stage`, `revision`, `assigned_technician_id`, `estimate JSONB`, `approval JSONB`, `diagnosis JSONB`, `repeat_assessment JSONB`, `setup_snapshot JSONB`, `config_manifest_id`, `custom_diagnostic_values JSONB` | `UNIQUE (company_id, display_number)`. Replace `draft.jobs.length + 1` with transactional `tenant_sequences` row (`FOR UPDATE`). | 1 |
| `tasks[]` | `repair_tasks` | `(company_id, id)` PK, `job_id`, `branch_id`, `estimate_version`, `repair_type`, `status`, `required_skus JSONB`, `completed_by`, `task_data JSONB` | Backfill `branch_id` from parent `job.branch_id` during migration. | 2 |
| `inventory[]` | `inventory_items` | `(company_id, branch_id, sku)` PK/UNIQUE, `name`, `qty_on_hand`, `qty_reserved`, `unit_price_paise`, `meta JSONB` | Check `qty_on_hand >= 0` & `qty_reserved >= 0`. | 10 |
| `reservations[]` | `inventory_reservations` | `(company_id, id)` PK, `branch_id`, `job_id`, `task_id`, `sku`, `qty`, `status`, `issued_at`, `released_at` | Composite FK to `jobs` and `inventory_items`. | 0 |
| `evidenceTemplates[]`, `conditionalPartRequirements[]` | `platform_evidence_templates`, `platform_conditional_part_requirements` | `id` PK, `version`, `payload JSONB` | **Global platform tables** (read-only for companies; updated only by platform migrations). | 8 / 2 |
| `jobRequirements[]` | `job_requirements` | `(company_id, id)` PK, `job_id`, `task_id`, `branch_id`, `estimate_version`, `requirement_type`, `required`, `status`, `snapshot JSONB` | Backfill `branch_id` from parent `job`. | 7 |
| `evidence[]` | `evidence_records` + `media_objects` | `evidence_records`: `(company_id, id)` PK, `job_id`, `task_id`, `requirement_id`, `branch_id`, `validation_status`, `sha256`, `media_object_id`, `metrics JSONB`, `extracted_text`, `uploaded_by`, `uploaded_at`. `media_objects`: `(company_id, id)` PK, `kind` (`EVIDENCE`/`INTAKE`/`BRANDING_LOGO`), `storage_provider`, `storage_key`, `mime_type`, `byte_size`, `sha256` | Preserves original `storedFilename` in `storage_key` during migration; verifies file SHA-256 before committing row. | 6 (`4` files) |
| `qcReviews[]` | `qc_reviews` | `(company_id, id)` PK, `job_id`, `branch_id`, `reviewer_id`, `decision`, `notes`, `evidence_snapshot_hashes JSONB`, `reviewed_at` | Backfill `branch_id`; preserve exact `evidence_snapshot_hashes`. | 1 |
| `invoices[]` | `invoices` | `(company_id, id)` PK, `branch_id`, `job_id`, `invoice_number`, `estimate_version`, `items JSONB`, `labour_total_paise`, `parts_total_paise`, `total_paise`, `payment_status`, `payment_method`, `paid_at` | `UNIQUE (company_id, invoice_number)`. Use `tenant_sequences` for new invoices. | 1 |
| `deliveries[]` | `deliveries` | `(company_id, id)` PK, `branch_id`, `job_id`, `published_case_id`, `handover_checklist JSONB`, `recommendations JSONB`, `delivered_at`, `snapshot JSONB` | Preserves exact delivery metadata. | 1 |
| `feedback[]` | `feedback_records` | `(company_id, id)` PK, `branch_id`, `job_id`, `delivery_id`, `outcome`, `notes`, `created_at` | Linked to `jobs` & `deliveries`. | 1 |
| `workLogs[]` | `work_logs` | `(company_id, id)` PK, `branch_id`, `job_id`, `task_id`, `actor_id`, `action`, `payload JSONB`, `created_at` | Append-only (revoke `UPDATE`/`DELETE` from app role). | 10 |
| `workshopSetupSeries[]` / `Versions[]` | `workshop_setup_series`, `workshop_setup_versions` | Series: `(company_id, id)` PK, `scope_type`, `branch_id`, `service_type`, `draft_revision`, `draft_json JSONB`, `active_published_version_id`. Versions: immutable rows + `content_json JSONB`, `content_sha256` | Preserves unpublished `"Chennai Main AC Setup"` draft (`draftRevision: 1`, `activePublishedVersionId: null`). | 1 / 0 |
| `dropdownMasterSeries[]` / `Versions[]` | `dropdown_master_series`, `dropdown_master_versions` | Same series/immutable-version pattern + `parent_master_id` FK | Enforce same-company / compatible-scope dependency constraint. | 0 / 0 |
| `configManifests[]` | `config_manifests` | `(company_id, manifest_id)` PK, `branch_id`, `service_type`, `previous_manifest_id`, `platform_policy_version`, `manifest_hash`, `payload JSONB` | Append-only immutable manifests. | 0 |
| `brandingAssets[]` / `Series[]` / `Versions[]` | `branding_assets` (linked to `media_objects`), `branding_series`, `branding_versions` | Same scoped series/version pattern + `logo_sha256` | Fixes tenant-scoped asset leak via mandatory `company_id` filter + RLS. | 0 / 0 / 0 |
| `reportTemplateSeries[]` / `Versions[]` | `report_template_series`, `report_template_versions` | Same scoped series/version pattern + `content_json JSONB` | Immutable published versions. | 0 / 0 |
| `issuedReports[]` | `issued_reports` | `(company_id, id)` PK, `report_number`, `job_id`, `branch_id`, `delivery_id`, `report_schema_version`, `pinned_template JSONB`, `pinned_branding JSONB`, `frozen_facts JSONB`, `snapshot_sha256` | `UNIQUE (company_id, report_number)`. Append-only; **never mutate after issue** (`UPDATE`/`DELETE` forbidden via trigger/grants). | 0 |
| `reportAmendments[]` | `report_amendments` | `(company_id, id)` PK, `amendment_number`, `original_report_id`, `job_id`, `branch_id`, `amendment_type`, `summary`, `reason`, `audit_log_id`, `created_at` | Separate table linked to `issued_reports`. | 0 |
| `repairCases[]` | `repair_cases` (+ separate `platform_repair_knowledge`) | `(company_id, id)` PK, `branch_id`, `synthetic`, `quality_status`, `repeat_complaint`, `eligible_for_retrieval`, `index_status`, `embedding REAL[]` (or `vector(384)` if `pgvector`), `payload JSONB` | **Strict isolation:** app queries always include `WHERE company_id = $1 AND eligible_for_retrieval = true AND quality_status = 'QC_PASSED' AND repeat_complaint = false`. `platform_repair_knowledge` is strictly separate. | 77 (`69` eligible) |
| `auditLogs[]` | `audit_logs` | `(company_id, id)` PK, `branch_id`, `actor_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `reason`, `details JSONB`, `created_at` | Append-only; backfill `company_id` from legacy `'tenant-demo'`. | 60 |
| `sessions.json` | `auth_sessions` | `token_hash` PK, `user_id`, `active_company_id`, `membership_id`, `membership_version`, `expires_at`, `revoked_at`, `last_seen_at` | Enables immediate `revokeAllSessionsForUser` & membership-version invalidation. | ephemeral |
| `seedMeta` | `company_seed_meta` | `company_id` PK, `payload JSONB` | Preserves seed & enrichment version markers. | 1 |

---

## 3. PostgreSQL Row-Level Security (Defense in Depth — **Proposed**)

- Enable `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` and `FORCE ROW LEVEL SECURITY;` on every tenant-owned table.
- Within each DB transaction started by `withTenantContext(companyId, userId, fn)`, execute:
  `SELECT set_config('app.current_company_id', $1, true);` (transaction-local).
- Policy pattern:
  `USING (company_id = current_setting('app.current_company_id', true))`
  `WITH CHECK (company_id = current_setting('app.current_company_id', true))`
- **Important:** Connect runtime routes as a non-superuser, non-`BYPASSRLS` role. Keep platform admin/migration operations on a separate explicitly audited migration role.
- RLS is **defense in depth**, never a replacement for application-layer RBAC, branch-scope validation, and explicit `WHERE company_id = $1` clauses.

---

## 4. Migration Versioning, Idempotency & Validation

- **Schema migrations:** Forward-only numbered SQL/Drizzle migrations tracked in `schema_migrations (version PRIMARY KEY, checksum_sha256, applied_at)`.
- **Legacy data import tool (`scripts/migrate-state-to-db.ts` — proposed for Phase 8D):**
  - Accepts `--input-dir <snapshotDir>` and `--target-company-id <id>` and `--dry-run` / `--commit`.
  - Records execution in `migration_runs (run_id, source_state_sha256, target_company_id, status, counts_json, started_at, completed_at)`.
  - Uses deterministic `INSERT ... ON CONFLICT (company_id, id) DO NOTHING` (or checksum-verified skip when identical; hard abort if existing row differs in content hash!).
  - Migrates inside **one atomic DB transaction** for relational rows; copies and SHA-256-verifies all `evidence/` and `branding/` files **before** marking the migration run `COMMITTED`.
- **Mandatory Post-Import Validation Gate (must be 100% exact match):**
  1. Row counts match `StoreState` for all 32 collections (`customers: 1`, `vehicles: 1`, `jobs: 1`, `repairCases: 77` with `69` eligible, `evidence: 6`, `auditLogs: 60`, `workshopSetupSeries: 1`, etc.).
  2. Referential integrity: 0 orphan `job_id`, `task_id`, `booking_id`, `vehicle_id`, `customer_id`, `branch_id`, `original_report_id`, `logo_asset_id`.
  3. Binary asset integrity: `4/4` evidence PNGs + `0/0` branding logos verified byte-for-byte via SHA-256.
  4. Cryptographic report integrity: every `issued_reports.snapshot_sha256` recomputes identically (0 currently; tested on synthetic Phase 7 migrated fixture).
  5. Sequence seeding: `tenant_sequences` initialized to `MAX(parsed numeric suffix)` per `(company_id, year)` so next job is `JOB-2026-0002`, next invoice is `INV-2026-0002`.
  6. Legacy `JOB-2026-0001` passport API returns identical facts (`DELIVERED`, `LEGACY_RECONSTRUCTED`, 0 integrity blockers).
  7. Draft `"Chennai Main AC Setup"` remains unpublished (`draft_revision = 1`, `active_published_version_id IS NULL`).
  8. Re-running the migration script a second time yields `0` inserted rows, `0` duplicates, and identical validation checksums.

---

## 5. Rehearsal, Write-Freeze Cutover & Rollback Strategy

### Phase A — Disposable Rehearsal (Mandatory Before Approval)
1. Take a fresh verified snapshot of live `data/` (and export off-container).
2. Restore snapshot into an isolated staging DB + isolated staging media prefix.
3. Run migration tool twice (proving idempotency).
4. Run full 57+ test suite + Phase 8 isolation suite against PostgreSQL backend.
5. Measure downtime window (expected `< 10 seconds` for `1.38 MB` state + `2.7 MB` evidence).

### Phase B — Controlled Live Cutover (Requires Separate Explicit Approval)
1. Announce maintenance window; download verified off-container `zauto-backup-*.json`.
2. Switch app to **read-only maintenance mode** (`MAINTENANCE_READ_ONLY=true` returns `503 MAINTENANCE_WINDOW` on all non-health mutations; in-flight writes drain cleanly).
3. Capture final frozen `data/state.json` + SHA-256 + final `backups/pre-cutover-<ts>/`.
4. Run `migrate-state-to-db.ts --commit` into production DB + private media store.
5. Run automated validation gate (counts, FK checks, SHA-256, `JOB-2026-0001` passport, draft check).
6. Flip `STORAGE_BACKEND=postgres` on single server instance, lift maintenance flag, execute smoke checks.
7. Retain read-only `data/state.json` + pre-cutover backup for minimum 30 days.

### Rollback Triggers & Procedure
- **Trigger:** Any validation mismatch, missing evidence hash, startup error, or auth/isolation defect during smoke test.
- **Pre-write-unlock rollback (< 2 min):** Revert `STORAGE_BACKEND=json`, lift maintenance flag (zero lost writes because DB never accepted live traffic).
- **Post-write-unlock rollback:** Re-enable maintenance mode, export DB delta audit logs since cutover timestamp, decide forward-fix vs. controlled replay into JSON snapshot — never silently discard post-cutover invoices or payments.
