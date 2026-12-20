# Z Auto Phase 8A — Company Hierarchy, Auth, Membership & Provisioning Design

- **Design Date:** 2026-12-20 (UTC)
- **Status:** **Proposed architecture — not implemented.** Current single-tenant demo auth (`src/server/auth.ts`) remains unchanged during Phase 8A.

---

## 1. Target Hierarchy

```text
Platform (Z Auto operator — PLATFORM_ADMIN)
  └── Company (primary tenant boundary — company_id)
        ├── Branches (chennai, coimbatore, ...)
        ├── Company-scoped configuration, dropdown masters, branding, templates, repair cases
        ├── Company-owned customers & vehicles (shared across branches of THIS company only)
        └── Authorized Employee Memberships
              ├── User identity (1 global account -> 0..N company memberships)
              ├── Role(s) within company (reuses existing UserRole enum: ADMIN, MANAGER, ADVISOR, TECHNICIAN, PARTS, QC, BILLING)
              └── Authorized Branch IDs (subset of company branches)
```

**Core Invariant:** Every tenant-scoped request derives `companyId` **exclusively** from the server-verified authenticated session + active `company_membership` row (status `ACTIVE`, company status `ACTIVE`). Client headers (`X-Company-Id`, `X-Tenant-Id`), query params, or request-body `companyId` fields are **never trusted** as authority — if provided, they are either ignored or asserted equal to the active session membership (`403 FORBIDDEN_TENANT_MISMATCH` on mismatch).

---

## 2. Identity & Authentication Strategy

- **Verified External Identity (Recommended Production Path):**
  - **Firebase Authentication** (Google Sign-In natively provisioned with Cloud SQL in AI Studio; optional email/password or OTP providers enabled explicitly in Firebase Console if workshops require non-Google staff accounts).
  - Client obtains short-lived ID token via `user.getIdToken()` (never persisted in `localStorage`) and sends `Authorization: Bearer <idToken>` (or server exchanges verified ID token into an `HttpOnly; Secure; SameSite=None; Partitioned` server-side session cookie bound to `auth_sessions`).
  - Server verifies every ID token cryptographically via `firebase-admin/auth` `verifyIdToken(token)` (zero IAM needed for signature verification).
- **Local Demo / Development Mode:**
  - Existing scrypt-hashed demo accounts remain gated strictly behind `DEMO_MODE=true`.
  - Production deployments **MUST** enforce `DEMO_MODE=false` (startup assertion refuses to start with `NODE_ENV=production && DEMO_MODE=true` unless explicitly overridden for an isolated sandbox), disabling `/api/auth/demo-accounts`, `/api/auth/demo-login`, `/api/demo/fixtures/*`, and removing the `'ZAutoDemo#2026'` fallback password.
- **Session Context & Immediate Revocation:**
  - Every `auth_sessions` row binds `(token_hash, user_id, active_company_id, membership_id, membership_version, expires_at, revoked_at)`.
  - On each request: load session → verify `revoked_at IS NULL && expires_at > NOW()` → verify user `active = true` → verify membership `status = 'ACTIVE'` AND `membership.version === session.membership_version` AND `company.status === 'ACTIVE'`.
  - Any deactivation, role change, branch removal, or transfer **increments `membership_version` AND revokes all sessions** for that `(user_id, company_id)` inside the same DB transaction (`revokeAllSessionsForUser(userId, companyId?)`).
- **Multi-Company Switching (for users belonging to >1 company):**
  - Explicit `POST /api/auth/switch-company` accepts `{ companyId }`, verifies an `ACTIVE` membership exists for `authUser.id` in that company, rotates session token, writes an audit log in both old & new context (metadata only, no cross-company data leakage), and clears client-side caches.

---

## 3. Company Registration & Safely Resumable Provisioning

Provisioning runs as an **atomic DB transaction** (or idempotent state machine `PENDING_VERIFICATION → PROVISIONING → ACTIVE` if external steps occur):

1. **Owner Identity Verification:**
   - User authenticates via verified identity provider (`email_verified === true`).
   - Unverified identities cannot create a company or claim an invitation.
2. **Provisioning Request (`POST /api/platform/companies` or self-serve onboarding with rate limits & spam protection):**
   - Inputs: company legal/display name, slug (unique), first branch name/code, country/currency/timezone defaults.
3. **Single Atomic Transaction:**
   - Insert `companies` (`status: 'ACTIVE'`, `standard_pack_version: CURRENT_PACK_VERSION`).
   - Insert first `branches` row (`id: uuid`, `company_id`, `name`, `code`, `active: true`).
   - Upsert owner `users` row (`external_auth_uid UNIQUE`).
   - Insert `company_memberships` (`role: 'ADMIN'`, `status: 'ACTIVE'`, `membership_version: 1`) + `membership_branches` linking the owner to the first branch.
   - Assign **Standard Configuration Pack** by inserting initial company-level published records (referencing existing canonical Z Auto standard fields, evidence templates, default dropdown masters, default branding profile, and default report template — **no duplicate hardcoded engine**).
   - Seed `tenant_sequences` (`JOB`, `INV`, `RPT`, `AMD`) at `0` for the current year.
   - Write `audit_logs` entry (`action: 'COMPANY_PROVISIONED'`).
4. **Resumability / Idempotency:**
   - Require `Idempotency-Key` header stored in `company_provisioning_requests`; retries return the existing provisioned company instead of creating duplicates.

---

## 4. Employee Lifecycle, Invitations & Transfers

| Action | Allowed Actor | Rules & Safeguards | Audit Trail |
|---|---|---|---|
| **Invite employee** | Company `ADMIN` (or `MANAGER` for assigned branches only, non-ADMIN roles) | Creates `membership_invitations` row with `crypto.randomBytes(32)` token (**only SHA-256 hash stored**), `email`, `role`, `branch_ids[]` (validated inside same `company_id`), `expires_at` (72h), `status: 'PENDING'`. No account exists until accepted. | `EMPLOYEE_INVITED` |
| **Accept invitation** | Authenticated user with **verified email matching** `invitation.email` | Atomic: marks invitation `ACCEPTED` (single-use), creates/activates `company_memberships`, links `membership_branches`. Rejects expired/revoked/email-mismatched tokens. | `INVITATION_ACCEPTED` |
| **Change role / branch scope** | Company `ADMIN` (cannot remove the last active `ADMIN` of a company) | Increments `membership_version`, **revokes active sessions** for affected membership so new privileges take effect immediately on next sign-in. | `MEMBERSHIP_UPDATED` |
| **Deactivate membership** | Company `ADMIN` (cannot deactivate last active `ADMIN`) | Sets `status: 'SUSPENDED'` / `'DEACTIVATED'`, increments `membership_version`, **immediately revokes all active sessions** for that company. Historical `workLogs`, `qcReviews`, `issuedReports`, and `auditLogs` keep immutable `actor_id` / `actor_name` snapshots. | `MEMBERSHIP_DEACTIVATED` |
| **Audited branch transfer** | Company `ADMIN` | Atomic update of `membership_branches` + insert into `branch_transfer_logs (from_branch_ids, to_branch_ids, reason, effective_at, approved_by)` + session revocation. Reassigns no historical job logs; open assigned tasks flagged for manager reassignment. | `BRANCH_TRANSFER` |
| **Company-to-company transfer** | Source `ADMIN` (offboard) + Destination `ADMIN` (invite) | **Explicit offboarding + fresh onboarding only.** Never copy a user's old company membership, job history, customer contacts, or session into the new company. Source membership deactivated & sessions revoked; destination creates brand-new invitation/membership. | Separate `MEMBERSHIP_DEACTIVATED` (Co A) & `INVITATION_ACCEPTED` (Co B) |

**Reuse of Existing Roles:**
Reuses the exact `UserRole` enum (`ADMIN`, `MANAGER`, `ADVISOR`, `TECHNICIAN`, `PARTS`, `QC`, `BILLING`). Adds a **separate platform-only role** (`PLATFORM_ADMIN`, stored in `platform_admins` table — **never** assignable via company APIs) exclusively for platform backup/ops, standard-pack publishing, and `platform_repair_knowledge` curation.

---

## 5. Multi-Branch Customer & Vehicle Sharing Rules

- **Same Company, Different Branches (e.g. `chennai` ↔ `coimbatore` inside Company A):**
  - **Customers & Vehicles:** Owned at **`company_id`** level (`origin_branch_id` recorded for provenance). Authorized staff at Branch B can look up and open a new booking for a vehicle previously serviced at Branch A inside the **same company**.
  - **Cross-Branch Service History & Repair Passports:** Governed by company policy setting (`allowCrossBranchHistoryRead`, default `true` within the same company). Operational writes (editing invoices, modifying active Branch A job cards, issuing Branch A inventory) remain **strictly branch-scoped** to `membership_branches` unless user holds access to both branches.
  - **Inventory & Branch Config:** Strictly scoped to `branch_id` (plus company-level defaults for config/branding/templates).
- **Separate Companies (Company A ↔ Company B):**
  - **NEVER share customers, vehicles, phone numbers, VIN/registrations, bookings, jobs, invoices, evidence, branding, drafts, or private repair cases.**
  - Duplicate vehicle registration numbers across different companies are permitted (`UNIQUE (company_id, registration_norm)`), so Company B cannot even probe whether a registration exists in Company A!

---

## 6. Hardening Checklist Carried Over From Audit

1. Fix `GET /api/workshop-setup/branding/assets/:assetId` to verify `asset.company_id === activeCompanyId`.
2. Split `GET /api/admin/backup/export`, `GET /api/admin/backup/status`, `POST /api/admin/backup/restore`, and `POST /api/admin/seed-import` to `PLATFORM_ADMIN` only; add a separate future company-scoped data-export endpoint if needed.
3. Extend QC independence check (`POST /api/jobs/:id/qc-review`) to also check `workLogs[].actorId`, `evidence[].uploadedBy`, `tasks[].completedBy`, and reassignment history (Phase 0 open finding).
4. Keep `DEMO_MODE=false` enforced in production builds.
