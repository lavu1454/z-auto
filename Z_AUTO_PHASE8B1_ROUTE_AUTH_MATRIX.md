# Z Auto — Phase 8B.1 Route Authorization Coverage Matrix

Generated directly from `src/server/app.ts` (95 Express `/api/*` routes).

## Summary

- **Total `/api/*` routes:** 95
- **Public routes:** 5 (`GET /api/health`, auth login/demo/logout endpoints)
- **Authenticated routes:** 90 (all enforce `resolveTenantContext` and `assertNoForgedTenantContext` in `requireAuth`)
- **Role-restricted routes:** 65
- **Platform-admin-only routes:** 4 (`/api/admin/seed-import`, `/api/admin/backup/status`, `/api/admin/backup/export`, `/api/admin/backup/restore`)
- **Production guard:** `assertProductionDemoModeGuard(config)` prevents starting in production with `DEMO_MODE=true`.
- **Cross-company collective intelligence:** Disabled by default; `isCaseVisibleToUser` enforces exact `caseTenant === branch.tenantId` and rejects missing `tenantId` when multiple companies exist.

## Complete Route Authorization Matrix

| # | Method | Route | Line | Auth | Allowed Roles | Tenant / Branch Boundary | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET` | `/api/health` | 416 | Public | PUBLIC | Public / unauthenticated | Read-only health status |
| 2 | `GET` | `/api/auth/demo-accounts` | 486 | Public | PUBLIC | Public / unauthenticated | Blocked when `DEMO_MODE=false` |
| 3 | `POST` | `/api/auth/login` | 505 | Public | PUBLIC | Public / unauthenticated | Binds `activeCompanyId`, `membershipId`, `membershipVersion` |
| 4 | `POST` | `/api/auth/demo-login` | 581 | Public | PUBLIC | Public / unauthenticated | Binds `activeCompanyId`, `membershipId`, `membershipVersion`; Blocked when `DEMO_MODE=false` |
| 5 | `POST` | `/api/auth/logout` | 666 | Public | PUBLIC | Public / unauthenticated | Clears session cookie and revokes session |
| 6 | `GET` | `/api/auth/me` | 703 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 7 | `GET` | `/api/branches` | 714 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 8 | `GET` | `/api/templates` | 721 | `requireAuth` | Any authenticated | Authenticated read-only static metadata | — |
| 9 | `GET` | `/api/dashboard` | 730 | `requireAuth` | Any authenticated | Company + branch (`isCaseVisibleToUser`) | — |
| 10 | `GET` | `/api/customers` | 816 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 11 | `POST` | `/api/customers` | 827 | `requireAuth` | ADVISOR, MANAGER, ADMIN | Company + branch (`assertRequestedBranch`) | — |
| 12 | `PATCH` | `/api/customers/:id` | 870 | `requireAuth` | ADVISOR, MANAGER, ADMIN | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 13 | `GET` | `/api/vehicles` | 910 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | Company-scoped query |
| 14 | `POST` | `/api/vehicles` | 921 | `requireAuth` | ADVISOR, MANAGER, ADMIN | Company + branch (`assertRequestedBranch`) | Cross-record company ownership check; Company-scoped query; Company-scoped duplicate registration check |
| 15 | `PATCH` | `/api/vehicles/:id` | 993 | `requireAuth` | ADVISOR, MANAGER, ADMIN | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 16 | `GET` | `/api/vehicles/:id/history` | 1056 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 17 | `GET` | `/api/bookings` | 1085 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 18 | `POST` | `/api/bookings` | 1097 | `requireAuth` | ADVISOR, MANAGER | Company + branch (`assertRequestedBranch`) | Cross-record company ownership check |
| 19 | `PATCH` | `/api/bookings/:id` | 1235 | `requireAuth` | ADVISOR, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 20 | `POST` | `/api/bookings/:id/check-in` | 1284 | `requireAuth` | ADVISOR, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 21 | `POST` | `/api/bookings/:id/inspect` | 1323 | `requireAuth` | ADVISOR, MANAGER, TECHNICIAN | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 22 | `POST` | `/api/bookings/:id/attachments` | 1422 | `requireAuth` | ADVISOR, MANAGER, TECHNICIAN | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 23 | `GET` | `/api/bookings/:id/attachments/:attId/file` | 1505 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 24 | `POST` | `/api/bookings/:id/job-card` | 1546 | `requireAuth` | ADVISOR, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Company-scoped `JOB-` sequence |
| 25 | `GET` | `/api/jobs` | 1654 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 26 | `GET` | `/api/jobs/:id` | 1685 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 27 | `GET` | `/api/jobs/:id/passport` | 1703 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 28 | `PATCH` | `/api/jobs/:id` | 2565 | `requireAuth` | ADVISOR, TECHNICIAN, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 29 | `POST` | `/api/jobs/:id/estimate` | 2672 | `requireAuth` | ADVISOR, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 30 | `POST` | `/api/jobs/:id/approve` | 2806 | `requireAuth` | ADVISOR, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 31 | `POST` | `/api/jobs/:id/assign` | 2934 | `requireAuth` | MANAGER, ADVISOR | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`); Appends `assignmentHistory`; rejects cross-company technician |
| 32 | `POST` | `/api/jobs/:id/allocate-parts` | 3016 | `requireAuth` | PARTS, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 33 | `POST` | `/api/jobs/:id/start` | 3194 | `requireAuth` | TECHNICIAN, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 34 | `POST` | `/api/jobs/:id/work-logs` | 3266 | `requireAuth` | TECHNICIAN, PARTS, QC, ADVISOR, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 35 | `POST` | `/api/jobs/:id/complete-task` | 3360 | `requireAuth` | TECHNICIAN, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 36 | `POST` | `/api/jobs/:id/cancel` | 3549 | `requireAuth` | ADVISOR, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 37 | `POST` | `/api/jobs/:id/similar-cases` | 3599 | `requireAuth` | ADVISOR, TECHNICIAN, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`); Cross-record company ownership check |
| 38 | `GET` | `/api/jobs/:id/requirements` | 3649 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 39 | `POST` | `/api/jobs/:id/requirements/:rid/evidence` | 3681 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`); Stage & role validation inside handler |
| 40 | `GET` | `/api/evidence/:id/file` | 4104 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Tenant-safe path check via parent job ownership |
| 41 | `POST` | `/api/jobs/:id/submit-qc` | 4149 | `requireAuth` | TECHNICIAN, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 42 | `POST` | `/api/jobs/:id/qc-review` | 4251 | `requireAuth` | QC | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | QC independence enforced; Optimistic concurrency (`expectedRevision`) |
| 43 | `GET` | `/api/demo/fixtures/:jobId/:requirementId` | 4468 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 44 | `POST` | `/api/jobs/:id/invoice` | 4542 | `requireAuth` | BILLING, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`); Company-scoped `INV-` sequence |
| 45 | `POST` | `/api/jobs/:id/payment` | 4684 | `requireAuth` | BILLING, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 46 | `GET` | `/api/jobs/:id/release-status` | 4815 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 47 | `POST` | `/api/jobs/:id/release` | 4835 | `requireAuth` | ADVISOR, BILLING, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 48 | `POST` | `/api/jobs/:id/retry-index` | 5074 | `requireAuth` | ADVISOR, BILLING, MANAGER, ADMIN | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 49 | `POST` | `/api/jobs/:id/confirm-repeat` | 5131 | `requireAuth` | MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`); Cross-record company ownership check |
| 50 | `POST` | `/api/jobs/:id/feedback` | 5320 | `requireAuth` | ADVISOR, MANAGER, BILLING | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Optimistic concurrency (`expectedRevision`) |
| 51 | `GET` | `/api/audit` | 5442 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 52 | `GET` | `/api/inventory` | 5466 | `requireAuth` | Any authenticated | Company + branch (`ScopedWorkshopRepository` / branch guard) | Enforces `?branchId=` in company |
| 53 | `GET` | `/api/repair-cases` | 5480 | `requireAuth` | Any authenticated | Company + branch (`isCaseVisibleToUser`) | Rejects foreign `?branchId=` |
| 54 | `GET` | `/api/repair-cases/:id` | 5522 | `requireAuth` | Any authenticated | Company + branch (`isCaseVisibleToUser`) | — |
| 55 | `POST` | `/api/repair-cases/index-pending` | 5544 | `requireAuth` | ADMIN, MANAGER | Company + branch (`isCaseVisibleToUser` inside `indexPendingCases`) | — |
| 56 | `POST` | `/api/repair-cases/:id/flag-repeat` | 5569 | `requireAuth` | MANAGER | Company + branch (`isCaseVisibleToUser`) | — |
| 57 | `POST` | `/api/admin/seed-import` | 5624 | `requireAuth` | ADMIN | Platform admin only (`assertPlatformAdmin`) | Optimistic concurrency (`expectedRevision`); Temporary demo-mode shim for `demo:true, role:ADMIN` (remove in Phase 8B.2) |
| 58 | `GET` | `/api/admin/backup/status` | 5652 | `requireAuth` | ADMIN | Platform admin only (`assertPlatformAdmin`) | Temporary demo-mode shim for `demo:true, role:ADMIN` (remove in Phase 8B.2) |
| 59 | `GET` | `/api/admin/backup/export` | 5704 | `requireAuth` | ADMIN | Platform admin only (`assertPlatformAdmin`) | Temporary demo-mode shim for `demo:true, role:ADMIN` (remove in Phase 8B.2) |
| 60 | `POST` | `/api/admin/backup/restore` | 5849 | `requireAuth` | ADMIN | Platform admin only (`assertPlatformAdmin`) | Temporary demo-mode shim for `demo:true, role:ADMIN` (remove in Phase 8B.2) |
| 61 | `GET` | `/api/workshop-setup/extension-points` | 6144 | `requireAuth` | Any authenticated | Authenticated read-only static metadata | — |
| 62 | `GET` | `/api/workshop-setup/effective` | 6157 | `requireAuth` | Any authenticated | Company + branch (`assertRequestedBranch`) | — |
| 63 | `GET` | `/api/workshop-setup/forms` | 6182 | `requireAuth` | ADMIN, MANAGER | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 64 | `GET` | `/api/workshop-setup` | 6221 | `requireAuth` | ADMIN, MANAGER | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 65 | `POST` | `/api/workshop-setup/series` | 6302 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope`) | — |
| 66 | `PATCH` | `/api/workshop-setup/series/:id/draft` | 6609 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope`) | — |
| 67 | `DELETE` | `/api/workshop-setup/series/:id/draft` | 6734 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope`) | — |
| 68 | `POST` | `/api/workshop-setup/series/:id/publish` | 6782 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope`) | — |
| 69 | `POST` | `/api/workshop-setup/series/:id/revert` | 6972 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope`) | — |
| 70 | `POST` | `/api/workshop-setup/series/:id/archive` | 7094 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope`) | — |
| 71 | `POST` | `/api/workshop-setup/series/:id/duplicate` | 7129 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope`) | — |
| 72 | `POST` | `/api/workshop-setup/import-blank-form` | 7231 | `requireAuth` | ADMIN, MANAGER | Authenticated ADMIN/MANAGER stateless importer tool | — |
| 73 | `GET` | `/api/workshop-setup/import-capabilities` | 7274 | `requireAuth` | ADMIN, MANAGER | Authenticated ADMIN/MANAGER stateless importer tool | — |
| 74 | `GET` | `/api/workshop-setup/demo-fixtures/:kind` | 7285 | `requireAuth` | ADMIN, MANAGER | Authenticated ADMIN/MANAGER stateless importer tool | — |
| 75 | `GET` | `/api/workshop-setup/masters` | 7314 | `requireAuth` | ADMIN, MANAGER | Company + branch (`ScopedWorkshopRepository` / branch guard) | — |
| 76 | `POST` | `/api/workshop-setup/masters` | 7346 | `requireAuth` | ADMIN, MANAGER | Company + branch (`resolveMasterCompanyId` / `validateDropdownMasterBranch`) | — |
| 77 | `PATCH` | `/api/workshop-setup/masters/:id/draft` | 7368 | `requireAuth` | ADMIN, MANAGER | Company + branch (`resolveMasterCompanyId` / `validateDropdownMasterBranch`) | — |
| 78 | `DELETE` | `/api/workshop-setup/masters/:id/draft` | 7392 | `requireAuth` | ADMIN, MANAGER | Company + branch (`resolveMasterCompanyId` / `validateDropdownMasterBranch`) | — |
| 79 | `POST` | `/api/workshop-setup/masters/:id/publish` | 7410 | `requireAuth` | ADMIN, MANAGER | Company + branch (`resolveMasterCompanyId` / `validateDropdownMasterBranch`) | — |
| 80 | `POST` | `/api/workshop-setup/masters/:id/revert` | 7434 | `requireAuth` | ADMIN, MANAGER | Company + branch (`resolveMasterCompanyId` / `validateDropdownMasterBranch`) | — |
| 81 | `POST` | `/api/workshop-setup/masters/:id/archive` | 7457 | `requireAuth` | ADMIN, MANAGER | Company + branch (`resolveMasterCompanyId` / `validateDropdownMasterBranch`) | — |
| 82 | `POST` | `/api/workshop-setup/resolve-choices` | 7475 | `requireAuth` | Any authenticated | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | — |
| 83 | `GET` | `/api/workshop-setup/report-designer` | 7581 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 84 | `POST` | `/api/workshop-setup/branding/assets` | 7678 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 85 | `GET` | `/api/workshop-setup/branding/assets/:assetId` | 7733 | `requireAuth` | Any authenticated | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | Enforces TENANT-scoped and BRANCH-scoped company boundary |
| 86 | `POST` | `/api/workshop-setup/branding` | 7771 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 87 | `PUT` | `/api/workshop-setup/branding/:id/draft` | 7847 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 88 | `POST` | `/api/workshop-setup/branding/:id/publish` | 7912 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 89 | `POST` | `/api/workshop-setup/branding/:id/revert` | 7997 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 90 | `POST` | `/api/workshop-setup/report-templates` | 8100 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 91 | `PUT` | `/api/workshop-setup/report-templates/:id/draft` | 8168 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 92 | `POST` | `/api/workshop-setup/report-templates/:id/publish` | 8224 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 93 | `POST` | `/api/workshop-setup/report-templates/:id/revert` | 8299 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertCanManageSetupScope` / `ScopedWorkshopRepository` / `assertBranchInCompany`) | — |
| 94 | `POST` | `/api/jobs/:id/passport/amendments` | 8381 | `requireAuth` | ADMIN, MANAGER | Company + branch (`assertOwnedAndBranch`: 404 cross-company, 403 branch) | Company-scoped `AMD-` sequence |
| 95 | `POST` | `/api/runtime/probe` | 8443 | `requireAuth` | ADMIN, MANAGER | Authenticated ADMIN/MANAGER runtime diagnostic probe | — |

## Phase 8B.1 Security Hardening Notes & Phase 8B.2 Follow-Ups

- **Platform-admin compatibility shim (remove in Phase 8B.2):** `isPlatformAdminUser` in `src/server/tenantSecurity.ts` temporarily accepts legacy demo admin accounts (`user.demo === true && user.role === "ADMIN" && user.platformAdmin === undefined`) strictly when `config.demoMode === true`. Explicit `platformAdmin: false`, non-demo `ADMIN` users, `MANAGER` users, and all `DEMO_MODE=false` deployments are denied `403`. Remove this shim when Google Sign-In and explicit employee membership administration are activated in Phase 8B.2.
- **Media storage path migration (Phase 8B.2+):** `resolveTenantSafeMediaPath` and parent-record authorization already enforce tenant isolation at the API layer; existing flat files in `data/evidence/` and branding asset directories are preserved untouched for backward compatibility and will be migrated to tenant-prefixed private object storage in a future phase.
- **Persistence engine (unchanged):** `data/state.json` remains active pending approved PostgreSQL / Cloud SQL provisioning and live migration phases.
- **Interactive browser checks:** Remain **NOT RUN / DEFERRED** to the consolidated acceptance session.
