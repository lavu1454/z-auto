# Z Auto Handover & Development Checkpoint

- **Checkpoint Date:** 2026-12-20
- **Target Repository:** `https://github.com/lavu1454/z-auto` (`main`)
- **Current Phase Status:** Phase 8B.3 completed, UI/branding refined, and clean-clone deployment readiness verified.

---

## 1. Completed Features & Phases

- **Phases 0–5:** Core domain entities, multi-branch bookings, job cards, estimates, parts inventory, work logs, invoicing, and repair intelligence.
- **Phase 6:** Document import & OCR (`tesseract.js` + BGE vector matching via `@huggingface/transformers`), bounding-box overlays, and candidate selection.
- **Phase 7:** Configurable report designer, branding series, report templates, tamper-evident Digital Repair Passports (SHA-256 digests), and immutable post-issuance amendments.
- **Phase 8B.1:** Tenant-security repository boundaries, QC independence checks, and route isolation (`Z_AUTO_PHASE8B1_ROUTE_AUTH_MATRIX.md`).
- **Phase 8B.2:** Company registration, atomic provisioning with standard configuration packs, multi-branch administration, employee invitations, role-based access, and session revocation.
- **Phase 8B.3 (Current):** Cloud SQL PostgreSQL integration via Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`, `drizzle/0001_phase8b3_rls_and_guards.sql`) featuring 37 tables with `FORCE ROW LEVEL SECURITY`, transactional `tenant_sequences` (`src/db/sequences.ts`), and interim `media_blobs` storage (`src/server/mediaStorage.ts`).

---

## 2. Usability Improvements & Unfinished Work

### Completed Usability Improvements
- Simplified Workshop Settings landing page with 6 direct action cards.
- Easy Setup 3-step wizard with an advanced options toggle (`src/server/workshopSetup.ts`).
- Contextual workflow guidance bars (`WorkflowGuidanceCard.tsx`) and one-click demo role switching (`ContextualRoleSwitchBar.tsx`) when `DEMO_MODE=true`.

### Unfinished / Upcoming Work
- **Live Database Cutover (Phase 8B.7):** Operational runtime still defaults to the durable JSON store (`state.json`) when `SQL_*` variables are unset; full production cutover to PostgreSQL awaits explicit approval.
- **External Object Storage:** `MediaStorageAdapter` currently uses interim PostgreSQL `media_blobs` or local `DATA_DIR/evidence/`. Swapping to private GCS/S3 requires bucket provisioning and credentials.
- **Consolidated Browser UAT:** End-to-end interactive UI verification across all roles and workflows is deferred to the consolidated acceptance session.

---

## 3. Existing 65-Test Regression Baseline

The repository includes 22 test files under `tests/` forming the 65-test regression baseline:
- `npm test` (`node --import tsx --test tests/...`) — **65 tests** (64 runnable locally via `tests/helpers/syntheticFixtures.ts` when private `backups/` are absent; 1 Cloud SQL test skips when `SQL_*` env vars are unset).
- `npm run lint` (`tsc --noEmit`) — **0 errors**
- `npm run build` (`vite build`) — **clean production bundle**

---

## 4. Pending Infrastructure & Browser Verification

- **PostgreSQL / Cloud SQL Runtime Verification:** Staging schema and RLS guards are covered by `tests/phase8b3_postgres_persistence.test.ts`; live Cloud SQL Auth Proxy connectivity and cutover remain pending.
- **Firebase Auth Config:** Production/non-demo Firebase authentication requires provisioning `firebase-applet-config.json` in the project root (intentionally excluded from Git).
- **Interactive Browser Verification:** Automated/manual browser UI checks remain **NOT RUN / DEFERRED** per plan constraints.

---

## 5. Instructions for Continuing Development in Google Antigravity

1. Clone `https://github.com/lavu1454/z-auto` and open it as your active workspace.
2. Install dependencies:
   ```bash
   npm ci
   ```
3. Create your local environment file:
   ```bash
   cp .env.example .env
   ```
   (Set `DEMO_MODE="true"` for local demo accounts, or configure `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` for PostgreSQL.)
4. Start the development server:
   ```bash
   npm run dev
   ```
   The app will be available at `http://localhost:3000`.
5. Run the full 65-test regression suite and typecheck before making changes:
   ```bash
   npm test
   npm run lint
   ```
6. Review the root `Z_AUTO_*.md` Master Plan and audit documents before starting Phase 8B.4+ or live DB cutover.
