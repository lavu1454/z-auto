# Z Auto LCNC Automotive Workshop Platform

Z Auto is a secure, multi-tenant LCNC (Low-Code/No-Code) automotive workshop management platform designed for independent repair facilities and multi-branch workshop networks. It features full operational workflows from customer booking and intake to diagnosis, estimate approval, task assignment, quality control (QC), parts inventory, invoicing, delivery, and tamper-evident Digital Repair Passports.

## Architecture Overview

- **Frontend (`src/client/`, `src/App.tsx`):** React 19 + TypeScript + Tailwind CSS SPA with role-aware navigation, contextual workflow guidance, LCNC form/report/dropdown designers, OCR document import overlays, and Digital Repair Passport viewer.
- **Backend (`server.ts`, `src/server/`):** Node.js + Express + TypeScript (`tsx`) API server with Zod request validation, scrypt-based local auth & Firebase ID token verification (`src/lib/`), tenant-scoped repository boundaries, and role-based access control (`ADMIN`, `MANAGER`, `ADVISOR`, `TECHNICIAN`, `QC`).
- **LCNC Configuration Engine:** Versioned schema series for custom intake forms, dynamic checklists, dropdown master data, company branding, and report templates with cascading precedence (`Tenant -> Branch -> Platform -> Standard`).
- **Document Import & OCR:** AI-assisted blank-form import for **PNG and JPEG** printed English intake forms (≤5 MiB, ≤12 MP) using `jimp`, `tesseract.js`, and `@huggingface/transformers` BGE-small vector matching with bounding-box overlays and human review. PDF, Word/Excel, and handwritten documents are not supported.
- **Digital Repair Passport:** Immutable issued report snapshots carrying SHA-256 integrity digests, frozen customer/vehicle/task facts, and support for post-issuance amendments.
- **Dual Persistence Infrastructure (`src/db/`, `drizzle/`, `src/server/store.ts`):** Active runtime defaults to local durable atomic JSON state (`DATA_DIR/state.json`). **Cloud SQL for PostgreSQL** schema, migrations, `FORCE ROW LEVEL SECURITY` across 37 tenant-scoped tables, and interim `media_blobs` storage adapters are implemented as staging/cutover infrastructure (live cutover awaits explicit approval).
- **Shared Contracts (`src/shared/`):** Shared TypeScript types, conditional rule evaluators, and report layout definitions.
- **Master Plan & Audit Docs:** Root `Z_AUTO_*.md` files documenting architecture, tenant boundary audits, persistence migration, and test plans.

## Key Dependencies

- **Runtime:** Node.js `>=22.18.0`, npm (note: `bun.lock` is legacy/stale vs `package.json`; use `npm ci` with `package-lock.json`)
- **Frontend:** `react` 19, `react-dom` 19, `tailwindcss`, `lucide-react`, `qrcode`
- **Backend:** `express`, `zod`, `cookie-parser`, `multer`, `dotenv`, `tsx` (dev/tests; production `npm start` runs natively on Node 22.18+)
- **Database Infrastructure:** `drizzle-orm`, `drizzle-kit`, `pg`
- **OCR / AI / Auth:** `tesseract.js`, `@huggingface/transformers`, `@zxing/library`, `jimp`, `firebase`, `firebase-admin` (`@google/genai` is listed in `package.json` but not currently imported by runtime source)

## Local Installation & Startup

1. **Prerequisites:** Node.js `>=22.18.0` and npm.
2. **Install dependencies:**
   ```bash
   npm ci
   ```
3. **Configure environment:**
   Copy `.env.example` to `.env` and adjust variables as needed (e.g., `DEMO_MODE="true"` for local demo accounts).
   ```bash
   cp .env.example .env
   ```
   > **Notes:**
   > - For production (`NODE_ENV=production`), `assertProductionDemoModeGuard` refuses to start with `DEMO_MODE=true` unless `ALLOW_DEMO_IN_PROD=true` is explicitly set for a non-production sandbox.
   > - Optional Firebase Authentication requires `FIREBASE_PROJECT_ID` (server verification) and/or a private `firebase-applet-config.json` in the project root (client + server; never commit it).
   > - Transactional email delivery is not configured (`EMAIL_NOT_CONFIGURED` outside local dev links).
4. **Start development server:**
   ```bash
   npm run dev
   ```
   Access the web application at `http://localhost:3000`.
5. **Run automated tests (65-test baseline; fresh clones use synthetic fixtures via `tests/helpers/syntheticFixtures.ts`):**
   ```bash
   npm test
   ```
6. **Typecheck & production build:**
   ```bash
   npm run lint
   npm run build
   DEMO_MODE=false npm start
   ```
   *(Set `DEMO_MODE=true ALLOW_DEMO_IN_PROD=true npm start` only for isolated demo sandboxes.)*

## Backup & Restore (Runtime Data Is Excluded From Git)

Customer records, custom published setups, branding logos, issued Repair Passports, and uploaded evidence live in `${DATA_DIR}/` and are excluded from GitHub via `.gitignore`. To transfer workshop data into a deployed instance:
1. Sign in as a `PLATFORM_ADMIN` on the source instance and export a SHA-256-verified archive via `GET /api/admin/backup/export` (or Demo/Admin Utilities UI) producing `zauto-backup-*.json` (`zauto-backup-v1`).
2. Keep the exported JSON archive strictly private outside Git.
3. On the target instance, sign in as `PLATFORM_ADMIN` and restore it via `POST /api/admin/backup/restore` (validates schema and every embedded file's SHA-256 digest before applying).

## Database Configuration

Z Auto supports two persistence modes without code changes:

- **Local Durable JSON (Default):** When `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, and `SQL_PASSWORD` are unset, the server persists state atomically to `${DATA_DIR}/state.json` (with `.bak` rotation and `sessions.json`).
- **PostgreSQL / Cloud SQL (Phase 8B.3):** Set `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, and `SQL_PASSWORD` in `.env`. Schema definitions live in `src/db/schema.ts`, and migrations/RLS policies live in `drizzle/0001_phase8b3_rls_and_guards.sql` (configured via `src/db/drizzle.config.ts` using `SQL_ADMIN_USER` and `SQL_ADMIN_PASSWORD`).

## Current Implementation Status

- **Completed:** Phases 0–8B.3 (core workshop domain, LCNC form/dropdown/report engines, OCR import, Digital Repair Passports, tenant security, company lifecycle provisioning, Cloud SQL PostgreSQL + RLS schema/adapters, and usability enhancements).
- **Regression Baseline:** 65 automated tests across 22 test files (`npm test`, using `tests/helpers/syntheticFixtures.ts` when private local `backups/` are absent; the Cloud SQL test skips when `SQL_*` vars are unset), TypeScript check (`npm run lint`), and Vite production build (`npm run build`).
- **Next:** Live PostgreSQL cutover (Phase 8B.7), external GCS/S3 object storage adapter configuration, and consolidated interactive browser UAT. See `HANDOVER.md` for full details.
