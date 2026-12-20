# Z Auto Phase 8A — Infrastructure Feasibility & Durability Assessment

- **Assessment Date:** 2026-12-20 (UTC)
- **Phase Status:** Read-only assessment. **No infrastructure was provisioned, no paid service was enabled, no credentials were created, and no external dependency was added.**

---

## 1. Verified Execution Environment Findings

| Property | Verified Observation | Source |
|---|---|---|
| Node.js runtime | `v22.24.0` | **Verified at runtime** |
| OS / Kernel | `linux 4.19.0-gvisor` (sandboxed container) | **Verified at runtime** |
| Hosting runtime signals | Env vars present (names only, values hidden): `GOOGLE_RUNTIME`, `K_SERVICE`, `K_REVISION`, `CLOUD_RUN_TIMEOUT_SECONDS`, `APP_URL`, `PORT`, `NODE_ENV` | **Verified at runtime** |
| Local filesystem (`/` and `/tmp`) | `none` mount (`504G` reported virtual size) — **ephemeral container overlay, NOT persistent block storage** | **Verified at runtime** + prior rev-64→rev-19 container reset documented in Phase 0 audit |
| Provisioned DB / Cloud env vars | **NONE.** Zero `SQL_*`, `DATABASE_URL`, `FIREBASE_*`, `GCS_*`, `S3_*`, `BUCKET_*`, `AUTH_*`, `SESSION_*`, or `DEMO_MODE` vars set. | **Verified at runtime** |
| Firebase config file | `firebase-applet-config.json` **absent** | **Verified at runtime** |
| Installed DB / cloud SDKs | **NONE** in `package.json` (`pg`, `drizzle-orm`, `firebase`, `firebase-admin`, `@google-cloud/storage`, `@aws-sdk/client-s3` are absent). | **Verified in code** (`package.json`) |
| Off-container backup storage | **NONE.** `backups/` (`14` directories) is on the same ephemeral container filesystem as `data/`. | **Verified at runtime** |
| Production start script note | `"start": "NODE_ENV=production node server.ts"` (runs raw `.ts` directly on Node v22.24.0; dev uses `tsx server.ts`). Must be verified/compiled before external Cloud Run deployment. | **Verified in code** (`package.json:7-8`) |

> **PRODUCTION-READINESS BLOCKER (EXPLICIT):**
> The current container filesystem (`./data`, `./backups`) is **ephemeral**. Container restarts, redeployments, or snapshot rollbacks can silently discard live workshop records and uploaded evidence (as already occurred once between Phase 0 and rev 64). **In-container backups are NOT protection against deployment storage loss.** Z Auto **cannot** be treated as production-durable until both a managed relational database **and** external durable object storage (or verified off-container media persistence) are provisioned and tested across a full redeploy.

---

## 2. Documented AI Studio Platform Capabilities (NOT Provisioned / Eligibility Unchecked)

Because Phase 8A is strictly read-only, no eligibility RPC (`CheckFeatureEligibility`) or UI consent flow was triggered. Based on AI Studio platform documentation present in the workspace environment:

1. **Cloud SQL for PostgreSQL (Developer Edition) + Firebase Auth** *(documented capability, unverified on this applet)*
   - PostgreSQL dialect, Drizzle ORM, discrete `SQL_HOST` (Unix domain socket `/app/cloudsql/<project>:<region>:<instance>`), `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`.
   - Separate `cloud_sql_development_database` (dev) and `cloud_sql_production_database` (published Cloud Run).
   - Scale-to-zero Developer edition with free tier; **quota cap: maximum 2 apps per project**.
   - Requires mandatory user consent via AI Studio UI before provisioning.
   - Couples auth to Firebase Authentication (Google Sign-In via `signInWithPopup`; other providers require manual Firebase Console setup).
2. **Firebase Firestore (Enterprise Edition) + Firebase Auth** *(documented capability, unverified on this applet)*
   - NoSQL document DB, 1 MiB max document size, free-tier daily caps (**50k reads / 40k writes / 50k realtime updates**).
   - **Starter Tier limitation:** server-side Firebase Admin SDK IAM operations (Admin Firestore access, Auth user management, token revocation checks) are **not available** on Google-hosted Starter Tier projects (`verifyIdToken` works without IAM).
3. **Private Cloud Object Storage (GCS / S3 / R2)** *(NO built-in AI Studio applet skill)*
   - No automated provisioning tool exists inside AI Studio for private Cloud Storage buckets. External bucket provisioning + IAM/signed credentials (or a dedicated Postgres binary backup table as an interim bounded bridge) requires explicit user/ops setup.

---

## 3. Infrastructure Options Evaluation

| Criterion | **Option A: AI Studio Cloud SQL (PostgreSQL + Drizzle)** | **Option B: External Managed PostgreSQL (Neon / Supabase / User GCP Cloud SQL) + GCS/S3** | **Option C: Firebase Firestore** | **Option D: Current `state.json` (Local Disk)** |
|---|---|---|---|---|
| Relational business records & FKs | **Excellent** (native ACID, composite FKs, unique constraints) | **Excellent** (+ full extension control e.g. `pgvector`) | **Poor** (no joins, no FKs, no composite unique constraints) | **Poor** (JS-only, whole-file rewrite) |
| JSON/JSONB flexible LCNC configs & snapshots | **Excellent** (`JSONB` + GIN indexing + typed columns) | **Excellent** | Good (nested maps, 1 MiB doc cap risk for snapshots) | Good (single file) |
| Tenant-aware DB constraints & RLS | **Strong** (composite `(company_id, id)` FKs + PostgreSQL RLS defense-in-depth) | **Strong** (full PostgreSQL RLS + dedicated DB roles) | Moderate (security rules only; client-first model; Starter Tier blocks Admin SDK IAM) | **None** |
| Atomic transactions & multi-instance concurrency | **Excellent** (row locking, `SELECT ... FOR UPDATE`, optimistic `revision` checks) | **Excellent** | Limited (max 500 writes/batch; contention hot spots) | **Broken** across >1 instance |
| Semantic/vector retrieval (384-d BGE) | **Good** (`real[]`/JSONB + in-app cosine scoped by SQL `WHERE company_id = ...`; verify if `pgvector` available) | **Excellent** (native `pgvector` HNSW/IVFFlat + SQL tenant filter) | **Poor** (no native SQL tenant-filtered vector scan) | Weak (all vectors loaded in RAM from JSON) |
| Private evidence & branding durability | **Incomplete alone** — needs GCS/S3 or bounded interim `media_blobs` `BYTEA` table | **Complete** (private GCS/S3 bucket + server-proxied reads + SHA-256 verification) | **Incomplete** (no Cloud Storage provisioning) | **Ephemeral — NOT durable** |
| Versioned migrations | **Excellent** (`drizzle-kit` / SQL migrations) | **Excellent** | Manual / ad-hoc | Manual (`migrateParsedStoreState`) |
| Backups, PITR & redeploy durability | Good (managed Cloud SQL; verify Developer Edition backup/PITR retention before prod) | **Excellent** (PITR + automated snapshots + cross-region bucket versioning) | Managed (export/PITR costs apply) | **Fails on container reset** |
| Operational complexity & cost | Low in AI Studio (free-tier Developer Edition, 2-app quota) | Medium (external accounts, secrets, VPC/TLS, billing) | Low, but poor fit for ERP/ledger domain | Zero, **unacceptable for prod** |

---

## 4. Recommended Architecture & Honest Trade-Offs

### Recommendation
- **Short-term Phase 8B–8F (within AI Studio / staging):** Use **PostgreSQL (Cloud SQL Developer Edition via AI Studio `cloudsql-setup`, *pending eligibility check & explicit user consent*)** with **Drizzle ORM**, composite `(company_id, id)` foreign keys, optimistic concurrency (`revision`), and PostgreSQL Row-Level Security (RLS) as defense-in-depth beneath strict server-side repository authorization.
- **Target Production Architecture (real workshop pilot & multi-company SaaS):** **Managed PostgreSQL** (either upgraded Cloud SQL for PostgreSQL or external GCP/managed Postgres with `pgvector` + automated PITR) **plus private object storage (GCS / S3)** for all evidence photos, intake attachments, and branding logos, with signed or server-authenticated streaming reads (never public bucket URLs).
- **What we should NOT use:**
  - Do **not** migrate Z Auto to **Firestore** (poor fit for relational invoicing/inventory/QC ledgers, FKs, unique invoice numbers, and server-side Admin SDK restrictions).
  - Do **not** treat **SQLite on local disk** or **`state.json` on gVisor** as durable production storage.
- **Key Media Storage Trade-Off (Needs User Decision):**
  - **Path 1 (Preferred for production):** Provision a private GCS/S3 bucket outside AI Studio and store object keys + SHA-256 + byte size in PostgreSQL `media_objects`.
  - **Path 2 (Interim zero-extra-service option for Phase 8B dev/staging only):** Store verified PNG/JPEG bytes (`<= 5 MiB` each) in a dedicated isolated `media_blobs` PostgreSQL table (`company_id`, `asset_id`, `sha256`, `mime_type`, `content bytea`) behind a `MediaStorageAdapter` interface so Phase 8 can achieve full database-backed redeploy durability immediately and swap to GCS/S3 cleanly before large-scale pilot traffic. *(Must check Developer Edition storage quota/limits before relying on this for >100 MB of photos.)*

---

## 5. Mandatory Administrator Off-Container Export Procedure (Today)

Because live `data/` and `backups/` share the same ephemeral container filesystem, an administrator should export a recoverable off-container backup **before any deployment, restart test, or Phase 8B change**:

1. Sign in as an `ADMIN` user (e.g. `admin.demo` while `DEMO_MODE=true`).
2. Call `GET /api/admin/backup/export` (or click Export Backup in the Admin / Demo Utilities UI).
   - Downloads `zauto-backup-<timestamp>.json` (`format: "zauto-backup-v1"`), containing `state` (`revision: 69`, `1.38 MB`), Base64-encoded `evidence/` PNGs (`4` files, `~2.7 MB` raw / `~3.6 MB` Base64), `branding/` assets (`0` files currently), and per-file SHA-256 checksums + `bundleSha256`.
   - *Current practical limit:* `POST /api/admin/backup/restore` enforces `express.json({ limit: '50mb' })` (`src/server/app.ts:345`), capping total bundle restores at **~35 MiB of raw binary assets**. Current live data is ~5 MiB total JSON — comfortably within limit.
3. Verify the downloaded file SHA-256 locally and store it **outside** AI Studio (encrypted company Drive / S3 / offline archive).
4. Record the `bundleSha256`, `revision`, and export timestamp in the release log.
5. Periodically rehearse restore into a **disposable** environment — never directly over live `data/`.

---

## 6. Decisions Required From User Before Phase 8B

1. **Database choice:** Approve checking eligibility & provisioning **AI Studio Cloud SQL for PostgreSQL** (via UI consent gate), OR specify an **external managed PostgreSQL** instance/host.
2. **Authentication provider:** Confirm **Firebase Auth (Google Sign-In)** (bundled with Cloud SQL in AI Studio), OR specify whether email/password / OTP / magic-link auth must also be enabled in Firebase Console / external IdP.
3. **Private media storage:** Confirm **Option 1 (external private GCS/S3 bucket)** vs **Option 2 (interim `MediaStorageAdapter` backed by PostgreSQL `media_blobs` for dev/staging, migrating to GCS/S3 before pilot)**.
4. **Legacy company identity:** Confirm canonical company name/slug/owner email for migrating existing `tenant-demo` records (`chennai`, `coimbatore`, `JOB-2026-0001`, `77` repair cases, `"Chennai Main AC Setup"` draft).
5. **Cross-company repair intelligence policy:** Confirm default **strictly isolated (`OFF`)** — zero sharing of company repair cases across companies, only curated `platform_repair_knowledge` shared if explicitly approved later.
6. **Production `DEMO_MODE` policy:** Confirm `DEMO_MODE=false` mandatory in production deployments and removal/rotation of fallback password `'ZAutoDemo#2026'`.
