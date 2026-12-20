# Z Auto Phase 8A — Tenant Isolation, Recovery Test Plan & Phase 8 Implementation Sequence

- **Plan Date:** 2026-12-20 (UTC)
- **Status:** **Proposed test matrix & gated implementation sequence — NOT executed yet.**
- **Existing Baseline:** **57 / 57** automated tests passing (Phases 0–7). Interactive browser acceptance checks from prior phases remain **NOT RUN / DEFERRED** for the consolidated end-to-end UI acceptance session.

---

## 1. Threat & Acceptance-Test Matrix (Two-Company Isolation: Company A vs. Company B)

All Phase 8 automated tests must run against **isolated test databases / disposable temp dirs** with two fully provisioned companies (`Company A: branches A1, A2` and `Company B: branches B1`), plus separate user accounts including a dual-company user and a deactivated user.

| Threat Area | Attack / Test Scenario | Expected Outcome | Verification Layer |
|---|---|---|---|
| **Direct cross-company ID requests (IDOR)** | User A requests `GET/PATCH/POST` on Company B's `customer`, `vehicle`, `booking`, `job`, `task`, `invoice`, `delivery`, `feedback`, `amendment`, `issuedReport`, `repairCase`, `auditLog` by exact UUID. | HTTP `404` (preferred, avoids existence oracle) or `403`; zero bytes leaked; zero mutation; audit event logged. | API + Repository + RLS |
| **Forged tenant / branch context** | User A sends `X-Company-Id: company-b`, `X-Tenant-Id: company-b`, `?companyId=company-b`, or body `{ companyId: "company-b" }` / `{ branchId: "B1" }`. | Request rejected (`403 FORBIDDEN_TENANT_MISMATCH` / `FORBIDDEN_BRANCH`) or header ignored; effective query strictly bound to session `active_company_id`. | Middleware + API + RLS |
| **Membership & privilege escalation** | Company A `ADMIN` invites/updates/deactivates a user in Company B, tries to assign `PLATFORM_ADMIN`, or deactivates Company A's last `ADMIN`. | `403` / `409` rejected; zero cross-company membership mutation. | API + DB constraints |
| **Session revocation on deactivation / transfer** | Deactivate User A, remove Branch A2, or change role while holding active cookie/bearer token; replay old request immediately. | Next request returns `401 SESSION_REVOKED` / `USER_INACTIVE` (or `403` after re-auth for removed branch). Zero stale access window. | Auth + API |
| **Forms, setups, masters & manifests** | Company A tries to read/edit/publish/clone/revert Company B's `workshopSetupSeries`, `dropdownMasterSeries`, `brandingSeries`, `reportTemplateSeries`, or resolve choices referencing Company B's `parentMasterId`. | Rejected (`404`/`403`); cross-company dropdown dependency blocked at API & DB FK level. | API + Service + DB FK |
| **Inventory & reservations** | Company A queries `GET /api/inventory?branchId=B1` or allocates SKU from B1 stock. | Rejected (`403`/`404`); Company B stock untouched. | API + Composite FK |
| **Customer & vehicle search / registration oracle** | Both Company A and Company B create vehicles with identical registration `TN09AB1234`. Search from Company A. | Both succeed independently (`UNIQUE (company_id, registration_norm)`); Company A sees **only** its own customer/vehicle; Company A Branch A2 sees A1's vehicle per same-company rule. | API + DB Unique Index |
| **Reports & archived records** | Company A requests `GET /api/jobs/:idB/passport`, `POST /api/jobs/:idB/passport/amendments`, or reprints Company B's issued report. | `404`/`403`; stored immutable `issued_reports` unaffected by template edits across either company. | API + Immutable Trigger |
| **Evidence URLs & branding assets** | Company A fetches `/api/evidence/:evB/file`, `/api/bookings/:bB/attachments/:attB/file`, and **TENANT-scoped** `/api/workshop-setup/branding/assets/:logoB` (regression test for current Phase 8A finding #1). | `404`/`403` for all three, including `TENANT`-scoped logos; path traversal (`../`) blocked. | API + Media Adapter |
| **Caches & background jobs** | Populate embedding/config cache (`cachedCatalogVectors`, future tenant custom-field caches) in Company A; immediately run blank-form import / OCR / choice resolution in Company B. | Zero cross-company candidate labels, custom fields, or vectors leak across requests. | Service unit + integration |
| **Semantic / vector repair retrieval** | Create highly similar QC-passed case in Company A (`TN09` AC leak, cosine > 0.90); query `POST /api/jobs/:idB/similar-cases` from Company B. | **Zero** Company A cases returned (neither metadata nor score nor count hint). Only Company B's eligible cases (and explicitly approved `platform_repair_knowledge`, if any) returned. | Knowledge + SQL RLS |
| **Backups, exports & restore** | Company A `ADMIN` calls `GET /api/admin/backup/export`, `GET /api/admin/backup/status`, `POST /api/admin/backup/restore`, `POST /api/admin/seed-import`. | Rejected `403 FORBIDDEN_ROLE` (`PLATFORM_ADMIN` required). Platform backup restores cleanly in disposable target without merging/corrupting tenants. | API + Recovery Drill |
| **Numbering collision safety** | Simultaneously create jobs & invoices in Company A and Company B (plus concurrent requests within Company A). | Both Company A and B get independent `JOB-2026-0001` / `INV-2026-0001` with zero collision or duplicate under concurrent transactions. | DB `tenant_sequences` + Concurrency |
| **Cross-company RLS defense-in-depth** | Direct SQL test via app DB role intentionally omitting `WHERE company_id = ...` while `app.current_company_id = 'company-a'`. | Returns **only** Company A rows; `INSERT` with `company_id = 'company-b'` fails RLS `WITH CHECK`. | PostgreSQL RLS test |

---

## 2. Repair Intelligence Isolation Rules (Preserved + Extended)

- **Default cross-company sharing:** **DISABLED (`false`).**
- Private company `repair_cases` are **never** visible, searchable, counted, or embedded across company boundaries.
- Existing eligibility guards preserved verbatim: `eligible_for_retrieval === true AND quality_status === 'QC_PASSED' AND repeat_complaint === false` (repeat-confirmed cases excluded immediately).
- Only a separate, explicitly curated **`platform_repair_knowledge`** table (zero customer PII, zero vehicle registration, zero branch/company ID, zero evidence images) may ever be read across companies — and only if platform governance approves opting a record in.
- Embeddings and client responses never include `customFieldValues`, `customChecklistValues`, `customDiagnosticValues`, customer names/contacts, or registration numbers.

---

## 3. Backup, Restore, Rollback & Redeploy Recovery Test Plan

1. **Snapshot fidelity test:** Migrate disposable copy of `backups/data-backup-pre-phase8-2026-12-20T12-22-25-669Z` → verify all 32 collection counts, `JOB-2026-0001` (`DELIVERED`, `LEGACY_RECONSTRUCTED`), unpublished `"Chennai Main AC Setup"` draft (`draftRevision: 1`), `77` repair cases (`69` eligible), `4/4` evidence PNG SHA-256 hashes, `60` audit logs.
2. **Idempotency test:** Run migration tool twice on same DB → verify 0 duplicate rows, unchanged checksums, recorded `migration_runs` audit entry.
3. **Rollback drill:** Simulate injected mismatch during cutover validation gate → verify maintenance flag holds writes, `STORAGE_BACKEND=json` rollback restores rev 69 cleanly with zero lost updates.
4. **Full server restart & container redeploy test:** Create a job + upload evidence + publish branding + release report → stop server / restart against clean ephemeral container disk (zero local `data/`) → verify all records, issued report snapshots, and private media files remain intact and SHA-256 verified from durable DB + media storage.
5. **Concurrent multi-instance test:** Start 2 server processes against the same PostgreSQL DB → issue parallel job creations, inventory allocations, draft saves, and invoice numbers → verify zero lost updates, optimistic `409` on conflicting draft revisions, unique invoice numbers.

---

## 4. Proposed Phase 8 Implementation Sequence (Gated Substeps)

*(Substeps inside Phase 8 — master plan phase numbering unchanged.)*

| Substep | Scope | Entry Gate | Exit Gate |
|---|---|---|---|
| **8B.1 — Tenant Ownership & Secure Repository Boundaries** | Add `WorkshopRepository` abstraction over existing `store.ts`; fix `branding/assets/:assetId` tenant check; scope all reads/writes by explicit `companyId`; gate global backup/seed endpoints behind `PLATFORM_ADMIN` check; extend QC independence check; enforce `DEMO_MODE=false` guard in prod. | User approves Phase 8A deliverables. | 57/57 existing tests + new unit/API tests proving cross-tenant branding/backup/IDOR guards. Still running on `state.json` (zero live risk). |
| **8B.2 — Auth, Membership & Company Provisioning** | Implement `companies`, `company_memberships`, `membership_branches`, `membership_invitations`, `branch_transfer_logs`, `auth_sessions` revocation, atomic company provisioning w/ standard config pack, Firebase Auth ID token verification (per user choice). | User confirms auth provider & decisions. | Multi-company onboarding, invite/accept, deactivation session revocation, audited branch transfer, and company-transfer tests passing. |
| **8B.3 — Durable Transactional Persistence & Private Media Storage** | Provision approved PostgreSQL DB (UI consent gate if AI Studio Cloud SQL); implement Drizzle schema + forward migrations + RLS policies + `tenant_sequences` + `MediaStorageAdapter` (GCS/S3 or approved interim `media_blobs`); verify `NODE_ENV=production` build/start script. | User completes DB & media storage decision + UI consent. | Migrations apply cleanly; RLS defense-in-depth verified; restart/redeploy test passes on staging DB. |
| **8B.4 — Idempotent Legacy Migration Tooling** | Build `scripts/migrate-state-to-db.ts` with dry-run, `migration_runs`, checksums, FK validation, media SHA-256 verification, and sequence initialization; rehearse twice on disposable copy of rev-69 snapshot. | 8B.3 passing on staging. | 2x idempotent rehearsal passes 100% counts/hashes/legacy honesty checks on disposable copy. |
| **8B.5 — Two-Company Operational Isolation Testing** | Execute full threat matrix from Section 1 across Company A (A1, A2) and Company B (B1), including semantic retrieval, reports, branding, caches, inventory, and RLS direct SQL probes. | 8B.4 complete. | 100% isolation matrix PASS on staging DB + full Phase 1–7 regression PASS. |
| **8B.6 — Backup, Restore, Rollback & Redeploy Verification** | Verify off-container DB dump + media backup, streaming/chunked restore (removing 50 MB Base64 bottleneck), rollback drill, and zero-local-disk container redeploy drill; complete consolidated interactive browser acceptance session if scheduled. | 8B.5 complete. | Documented RPO/RTO measured; recovery & multi-instance concurrency tests PASS. |
| **8B.7 — Explicitly Approved Live Cutover** | Download final off-container backup, enter `MAINTENANCE_READ_ONLY`, snapshot live rev-69 state, run `migrate-state-to-db.ts --commit`, run validation gate, flip `STORAGE_BACKEND=postgres`, smoke test, retain JSON archive ≥ 30 days. | **Separate explicit user approval after reviewing 8B.6 evidence.** | Live cutover verified; `JOB-2026-0001` & `"Chennai Main AC Setup"` draft intact on durable storage. |

---

## 5. Current Verification Status & Preservation Summary

- **Phase 8A deliverables completed:** 5 Markdown design/audit documents (`Z_AUTO_PHASE8_*.md`).
- **Implemented / tested in Phase 8A:** **None** (strictly read-only architecture gate). All Phase 8B items above are **PROPOSED / NOT IMPLEMENTED**.
- **Existing baseline (end of Phase 7 parity fix):** `57 / 57` tests PASS, `tsc --noEmit` 0 errors, `vite build` succeeded.
- **Interactive browser checks (Phases 1–7):** **NOT RUN / DEFERRED** for the consolidated acceptance session.
- **Safety snapshot created & rehearsal-verified:** `backups/data-backup-pre-phase8-2026-12-20T12-22-25-669Z` (`7/7` files SHA-256 matched; `/tmp` restore rehearsal passed and cleaned).
