# Z Auto Baseline Test & Verification Report (Phase 0)

- **Audit Date:** 2026-12-20 (UTC)
- **Mode:** Strictly read-only verification. No source files, dependencies, live `data/`, or `backups/` were modified. All automated tests and the backup/restore drill ran against isolated temporary directories and cleaned up immediately.
- **Labelling Key:** **Verified in code** | **Verified at runtime** | **Reported but unverified** | **Proposed**

---

## 1. Summary Table (Verified at runtime)

| Check | Command / Target | Result | Exit Code | Duration | Notes |
|---|---|---|---|---|---|
| Typecheck / Lint | `npm run lint` (`tsc --noEmit`) | **PASS** | `0` | ~4s | Zero TypeScript errors |
| Production Build | `npm run build` (`vite build`) | **PASS** | `0` | `2.00s` | 2 non-blocking warnings (see Sec 2) |
| Core Test Suite | `npm test` (9 test files) | **PASS — 15 / 15** | `0` | `113.21s` | Includes real BGE-small, Jimp, ZXing, Tesseract.js |
| Extended Test Suites *(not in `npm test`)* | `node --import tsx --test tests/phase7a_passport.test.ts tests/phase7b_repeat_intelligence.test.ts tests/workshop_setup.test.ts` | **PASS — 5 / 5** | `0` | `32.06s` | Covers Passport, Repeat Intelligence, Workshop Setup OCR+BGE |
| **Combined Test Total** | **12 test files** | **PASS — 20 / 20** | **`0`** | **`145.27s`** | **0 failures, 0 skipped, 0 cancelled** |
| Live Runtime Health | `GET http://127.0.0.1:3000/api/health` | **HTTP 200** | — | — | Live `data/` is at `rev: 19, jobs: 0` (see Sec 5) |
| Disposable Backup/Restore Drill | `backups/data-backup-pre-setup-2026-12-19T16-20-03-780Z` → `/tmp` export → `/tmp` restore | **PASS** | `0` | ~8s | `4/4` evidence PNG SHA-256 matched; Passport `snapshotComplete: true`; live `data/state.json` SHA-256 unchanged |

---

## 2. Typecheck & Build Output Details (Verified at runtime)

- **`npm run lint`:** `tsc --noEmit` completed with exit code `0` and zero diagnostics.
- **`npm run build`:** `vite v8.4.4` transformed `1691` modules in `2.00s`:
  - `dist/index.html` — `1.32 kB` (gzip `0.59 kB`)
  - `dist/assets/index-BKfM1aXA.css` — `47.43 kB` (gzip `9.40 kB`)
  - `dist/assets/index-R46_JmIj.js` — `1,101.44 kB` (gzip `254.88 kB`)
  - **Warning 1:** `vite.config.ts:22:40` uses `__dirname`, which is unsupported by the planned future `configLoader: 'native'` default (use `import.meta.dirname` later).
  - **Warning 2:** Main JS bundle exceeds `500 kB` minified (code-splitting candidate in future phase).

---

## 3. Automated Test Suite Results (Verified at runtime)

### A. `npm test` (9 files listed in `package.json:13` — 15/15 passed, `113,213.70 ms`)
Files executed: `auth_roles.test.ts`, `phase1.test.ts`, `phase2.test.ts`, `phase3.test.ts`, `phase4.test.ts`, `phase5.test.ts`, `phase6.test.ts`, `domain_depth.test.ts`, `collective_intelligence_v2.test.ts`.
- Representative final subtests visible in non-truncated output:
  - `Phase 4 T24–T35: Digital Repair Proof validation (Jimp, ZXing, Tesseract OCR), integrity tampering, QC rework & approval persistence` — **PASS** (`11,387 ms`)
  - `Phase 5 (Consumables + T36-T43): billing, manual payment, release gate, verified knowledge feedback, repeat flagging & persistence` — **PASS** (`11,499 ms`)
  - `T48: Complete End-to-End Live Demo Rehearsal (Real BGE-small, Jimp, ZXing, Tesseract, Role Switching, Delivery, Retrieval & Repeat Exclusion)` — **PASS** (`13,619 ms`)
  - `T44: Clean Source Export Excludes Secrets/Runtime & Restored Backup Preserves State and Evidence Integrity` — **PASS** (`3,143 ms`)
  - `T45: Mid-Flow Server Stop & Restart Recovery Across Evidence Acceptance and PAID Stages` — **PASS** (`3,776 ms`)
  - `T46 & T47: Unified Demo Role Helper, DEMO_MODE=false Guard, CSRF, Traversal, Disguised Upload & Spoofed Role Rejection` — **PASS** (`1,935 ms`)
- **Summary line:** `# tests 15 / # pass 15 / # fail 0 / # cancelled 0 / # skipped 0 / # todo 0`.
- **Noisy stderr note (non-failing):** During negative barcode decoding tests in `phase4.test.ts`, `@zxing/library`'s `MultiFormatReader` logs verbose `NotFoundException` / `ChecksumException` stack traces on intentionally invalid barcode samples. All assertions passed.

### B. Additional Test Files Run Separately (3 files — 5/5 passed, `32,057.67 ms`)
- **Configuration Gap (**Verified in code**):** `package.json:13` `"test"` script omits these three files:
  1. `Phase 7A P01–P05 & P12: Service history, Digital Repair Passport, integrity failures, authorization, and backup round-trip` — **PASS** (`2,104 ms`)
  2. `Phase 7B P07–P10 & P12: Linked follow-up validation, manager assessment outcomes, real BGE exclusion, and restart persistence` — **PASS** (`3,808 ms`)
  3. `S01–S08, S12–S15: Workshop Setup configuration, precedence, RBAC, validation, pinning, presets, Passport privacy, durability & legacy restore` — **PASS** (`6,203 ms`)
  4. `S09–S11, S14: Real Tesseract.js OCR + real BGE-small matching, safe fallback, PDF/disguised/oversized rejections & zero raw OCR retention` — **PASS** (`7,750 ms`)
  5. `S10–S11: BGE unavailable fallback reports UNAVAILABLE with null scores + PII/XSS warnings flagged` — **PASS** (`978 ms`)
- **Summary line:** `# tests 5 / # pass 5 / # fail 0 / # cancelled 0 / # skipped 0 / # todo 0`.

---

## 4. Disposable Backup / Restore Drill (Verified at runtime)

- **Live `data/state.json` SHA-256 BEFORE drill:** `88170a2d6d525236dda9a2c2fe129a59106d035318b616ef05cc784dfd3f1a4b`
- **Backup Tested:** `backups/data-backup-pre-setup-2026-12-19T16-20-03-780Z` (`state.json` SHA-256 `eba9d6c27dcc2fb9dde259636d6190a46176a2149f1387cbdf0124456f759052`).
- **Procedure:** Copied backup into temp dir A → booted isolated `createApiServer({ dataDir: dirA })` → logged in as `admin.demo` → called `GET /api/admin/backup/export` (`zauto-backup-v1`, `bundleSha256: 0db3b109a7ec048b090ab285e403cb8ffdd737deba1d1fbff29e04fbddfc7e5a`) → booted isolated `createApiServer({ dataDir: dirB })` → called `POST /api/admin/backup/restore` → verified all evidence file SHA-256s + called `GET /api/jobs/:id/passport` → removed both temp directories.
- **Verified Counts:**
  - Export counts: `customers: 1`, `vehicles: 1`, `bookings: 1`, `jobs: 1`, `tasks: 2`, `evidenceRecords: 6`, `evidenceFiles: 4`, `qcReviews: 1`, `invoices: 1`, `deliveries: 1`, `feedback: 1`, `repairCases: 77`, `auditLogs: 56` (+1 `BACKUP_EXPORTED`).
  - Restore counts: `customers: 1`, `vehicles: 1`, `bookings: 1`, `jobs: 1`, `tasks: 2`, `evidenceRecords: 6`, `qcReviews: 1`, `invoices: 1`, `deliveries: 1`, `feedback: 1`, `repairCases: 77`, `workLogs: 10`, `auditLogs: 57` (+1 `BACKUP_RESTORED`).
  - Evidence integrity: `restoredFiles: 4`, `verifiedSha256Files: 4`, `allEvidenceHashesMatch: true`.
  - Passport verification: HTTP `200`, `JOB-2026-0001`, stage `DELIVERED`, `snapshotComplete: true`, `missingOrTamperedFileCount: 0`, `"5 / 5 task proof(s) from QC snapshot + 2 / 2 QC sign-off(s)"`, `snapshotDisclosures: []`.
- **Live `data/state.json` SHA-256 AFTER drill:** `88170a2d6d525236dda9a2c2fe129a59106d035318b616ef05cc784dfd3f1a4b` (**exact match — live state untouched**).

---

## 5. Live Runtime & Backup Inventory Snapshot (Verified at runtime)

- **Live `GET /api/health` (2026-12-20T04:55:32Z):** `revision: 19`, `jobs: 0`, `repairCases: 76` (`68` eligible), `evidenceTemplates: 8`, `inventoryItems: 10`, `branches: 2`, `users: 10`, `auditLogs: 12`, `demoMode: true`, `transformersCacheExists: true`, `tesseractCacheExists: true`.
- **Live `data/state.json` extra fields:** `customers: 1`, `vehicles: 1`, `bookings: 0`, `evidence: 0`, `workshopSetupSeries: 2` (both `BRANCH:chennai`, `AC_SYSTEM_REPAIR`, unpublished drafts: `"Imported Service Setup"`, `"Chennai Main AC Setup"`), `workshopSetupVersions: 0`, `lastSavedAt: 2026-12-20T03:49:26.736Z`.
- **Snapshots in `backups/` (all untouched):**
  1. `data-backup-20261219T034931Z` — `rev: 33, jobs: 1, customers: 1, evRec: 3, evFiles: 3, repairCases: 76, auditLogs: 24`
  2. `data-backup-delivered-2026-12-19T12-08-34-737Z` — `rev: 64, jobs: 1, customers: 1, evRec: 6, evFiles: 4, repairCases: 77, auditLogs: 55`
  3. `data-backup-pre7b-2026-12-19T13-45-29-148Z` — `rev: 64, jobs: 1, customers: 1, evRec: 6, evFiles: 4, repairCases: 77, auditLogs: 55`
  4. `data-backup-pre-setup-2026-12-19T16-20-03-780Z` — `rev: 64, jobs: 1, customers: 1, evRec: 6, evFiles: 4, repairCases: 77, auditLogs: 55`
  5. `pre-restore-live-20261219T1138Z` — `rev: 4, jobs: 0, customers: 0, evRec: 0, evFiles: 0, repairCases: 76, auditLogs: 4`

---

## 6. Known Limitations / Gaps Not Tested in Phase 0

- **Browser UI walkthrough:** Not re-executed in Phase 0 (strictly backend/CLI baseline verification); browser checks are scheduled in each implementation phase exit gate (**Reported but unverified** in this turn).
- **Load / concurrent multi-user stress testing & OCR timeout testing:** Not yet present in the test suite.
- **External vulnerability/advisory scan:** Not executed in this read-only audit turn.
- **Production multi-company database & object storage:** Not yet provisioned or tested.
