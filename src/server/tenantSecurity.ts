import path from 'path';
import type { Request } from 'express';
import type {
  CompanyMembership,
  JobCard,
  PublicUser,
  TenantSecurityContext,
  UserRole,
} from '../shared/types.ts';
import type { AppConfig } from './config.ts';
import type { StoreState } from './schema.ts';
import { HttpError } from './httpError.ts';

/**
 * Actions in workLogs that represent pure independent QC review/attestation
 * rather than repair execution. Every other work-log action counts as repair participation
 * and disqualifies that actor from independently approving QC on the same job.
 */
const NON_EXECUTION_WORK_LOG_ACTIONS = new Set<string>([
  'QC_APPROVED',
  'QC_REJECTED',
  'QC_REVIEW_RECORDED',
  'QC_ATTESTATION',
  'QC_NOTE',
]);

export interface QcIndependenceConflict {
  code:
    | 'ASSIGNED_TECHNICIAN'
    | 'PRIOR_ASSIGNED_TECHNICIAN'
    | 'TASK_COMPLETED_BY'
    | 'REPAIR_WORK_LOG_ACTOR'
    | 'NON_QC_EVIDENCE_UPLOADER';
  message: string;
  refId?: string;
}

export interface SessionMembershipMeta {
  activeCompanyId?: string;
  membershipId?: string;
  membershipVersion?: number;
  revokedAt?: string | null;
}

/**
 * Enforce production safety invariant: DEMO_MODE must be explicitly disabled in production
 * unless an isolated sandbox opts in via ALLOW_DEMO_IN_PROD=true.
 */
export function assertProductionDemoModeGuard(config: AppConfig): void {
  const isProd = (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const allowSandbox = (process.env.ALLOW_DEMO_IN_PROD ?? '').trim().toLowerCase() === 'true';
  if (isProd && config.demoMode && !allowSandbox) {
    throw new Error(
      'Refusing to start in production with DEMO_MODE=true. Set DEMO_MODE=false (or ALLOW_DEMO_IN_PROD=true for an isolated non-production sandbox).',
    );
  }
}

/**
 * Resolve owning company/tenant ID for a branch record. Returns null if branch does not exist
 * or has no valid tenantId (fail closed).
 */
export function resolveCompanyIdForBranch(state: StoreState, branchId: string | null | undefined): string | null {
  if (!branchId || !branchId.trim()) return null;
  const branch = state.branches.find((b) => b.id === branchId);
  return branch?.tenantId ? branch.tenantId : null;
}

/**
 * Safely resolve owning company/tenant ID for a record that may be legacy (without explicit tenantId).
 * If explicit tenantId is present, that value is authoritative.
 * Otherwise, derives ownership from the record's owning branchId (never blindly defaults across companies).
 */
export function resolveRecordCompanyId(
  state: StoreState,
  record: { tenantId?: string | null; branchId?: string | null },
  options?: { allowSingleTenantLegacyFallback?: boolean },
): string | null {
  if (record.tenantId && record.tenantId.trim()) {
    return record.tenantId.trim();
  }
  if (record.branchId) {
    const branchCompany = resolveCompanyIdForBranch(state, record.branchId);
    if (branchCompany) return branchCompany;
  }
  if (options?.allowSingleTenantLegacyFallback && state.tenantId) {
    const distinctCompanies = new Set(state.branches.map((b) => b.tenantId));
    if (distinctCompanies.size <= 1) {
      return state.tenantId;
    }
  }
  return null;
}

/**
 * Deduplicate and return all active roles assigned to a user within the current company.
 * Preserves the primary `role` first for backward compatibility.
 */
export function getUserRoles(user: { role: UserRole; roles?: UserRole[] }): UserRole[] {
  const set = new Set<UserRole>([user.role, ...(user.roles ?? [])]);
  return Array.from(set);
}

export function normalizeRoleList(primaryRole: UserRole, extraRoles?: UserRole[]): UserRole[] {
  const set = new Set<UserRole>([primaryRole, ...(extraRoles ?? [])]);
  return Array.from(set);
}

/**
 * Check whether an actor holds independent PLATFORM_ADMIN permission.
 * Company-only ADMINs (platformAdmin === false or non-demo users without platformAdmin === true)
 * are strictly denied.
 *
 * Controlled demo-mode compatibility shim:
 * ONLY when NODE_ENV !== 'production' AND config.demoMode === true, legacy seeded admin.demo
 * (demo:true, role:'ADMIN', platformAdmin:undefined) retains platform demo ops access so
 * existing single-tenant regression suites remain compatible until external IdP cutover.
 * In production or DEMO_MODE=false this shim ALWAYS returns false.
 */
export function isPlatformAdminUser(user: PublicUser, config: AppConfig): boolean {
  if (user.platformAdmin === true) return true;
  if (user.platformAdmin === false) return false;
  const isProd = (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  return Boolean(!isProd && config.demoMode && user.demo === true && user.role === 'ADMIN');
}

export function assertPlatformAdmin(user: PublicUser, config: AppConfig): void {
  if (!isPlatformAdminUser(user, config)) {
    throw new HttpError(
      403,
      'FORBIDDEN_PLATFORM_ADMIN_REQUIRED',
      'This platform-level operation requires independent PLATFORM_ADMIN authorization and cannot be performed by a company administrator.',
    );
  }
}

/**
 * Resolve CompanyMembership records for a user.
 * Prefers explicit persisted rows in `state.companyMemberships` (supporting multi-company,
 * multi-role, suspension, and deactivation), and falls back to non-mutating legacy derivation
 * ONLY when a user has no explicit membership rows at all.
 */
export function resolveUserMemberships(user: PublicUser, state: StoreState): CompanyMembership[] {
  const explicitRows = (state.companyMemberships ?? []).filter((m) => m.userId === user.id);
  if (explicitRows.length > 0) {
    return explicitRows.map((m) => {
      const validBranches = m.allowedBranchIds.filter((bid) =>
        state.branches.some((b) => b.id === bid && b.tenantId === m.companyId && b.active !== false),
      );
      return {
        ...m,
        roles: normalizeRoleList(m.role, m.roles),
        allowedBranchIds: validBranches,
      };
    });
  }

  const version = user.membershipVersion ?? 1;
  const status = user.active ? 'ACTIVE' : 'DEACTIVATED';
  const roles = normalizeRoleList(user.role, user.roles);
  const branchesByCompany = new Map<string, string[]>();

  for (const bid of user.allowedBranchIds) {
    const branch = state.branches.find((b) => b.id === bid && b.active !== false);
    if (!branch) continue;
    // If user carries explicit tenantId, do not silently grant memberships in other companies
    if (user.tenantId && branch.tenantId !== user.tenantId) continue;
    const list = branchesByCompany.get(branch.tenantId) ?? [];
    list.push(branch.id);
    branchesByCompany.set(branch.tenantId, list);
  }

  const memberships: CompanyMembership[] = [];
  for (const [companyId, branchIds] of branchesByCompany.entries()) {
    memberships.push({
      id: `mem_${companyId}_${user.id}`,
      companyId,
      userId: user.id,
      role: user.role,
      roles,
      allowedBranchIds: branchIds,
      status,
      membershipVersion: version,
      isLegacyDerived: !user.tenantId,
    });
  }
  return memberships;
}

/**
 * Resolve server-verified TenantSecurityContext from authenticated user and optional session metadata.
 * Fails closed (403/401) when company ownership is missing, ambiguous, suspended, revoked, or version-mismatched.
 */
export function resolveTenantContext(
  user: PublicUser,
  state: StoreState,
  config: AppConfig,
  sessionMeta?: SessionMembershipMeta,
): TenantSecurityContext {
  if (!user.active) {
    throw new HttpError(401, 'USER_INACTIVE', 'Authenticated user is no longer active.');
  }
  if (sessionMeta?.revokedAt) {
    throw new HttpError(401, 'SESSION_REVOKED', 'Session has been revoked.');
  }

  const memberships = resolveUserMemberships(user, state);
  if (memberships.length === 0) {
    throw new HttpError(
      403,
      'TENANT_CONTEXT_MISSING',
      'Authenticated user has no active company or branch membership.',
    );
  }

  let selected: CompanyMembership | undefined;
  if (sessionMeta?.activeCompanyId) {
    selected = memberships.find((m) => m.companyId === sessionMeta.activeCompanyId);
    if (!selected) {
      throw new HttpError(
        403,
        'FORBIDDEN_TENANT_MEMBERSHIP',
        'Active session company membership is no longer valid.',
      );
    }
  } else if (user.tenantId) {
    selected = memberships.find((m) => m.companyId === user.tenantId && m.status === 'ACTIVE') ??
      memberships.find((m) => m.companyId === user.tenantId);
  } else if (memberships.length === 1) {
    selected = memberships[0];
  } else {
    const activeMemberships = memberships.filter((m) => m.status === 'ACTIVE');
    if (activeMemberships.length === 1) {
      selected = activeMemberships[0];
    } else if (activeMemberships.length === 0) {
      throw new HttpError(403, 'TENANT_MEMBERSHIP_INACTIVE', 'Company membership is not active.');
    } else {
      throw new HttpError(
        403,
        'TENANT_CONTEXT_AMBIGUOUS',
        'Multiple company memberships exist with no explicit active company bound to session.',
      );
    }
  }

  if (!selected || selected.status !== 'ACTIVE') {
    throw new HttpError(
      403,
      'TENANT_MEMBERSHIP_INACTIVE',
      'Company membership is not active.',
    );
  }

  const companyRecord = (state.companies ?? []).find((c) => c.id === selected.companyId);
  if (companyRecord && companyRecord.status !== 'ACTIVE') {
    throw new HttpError(403, 'COMPANY_SUSPENDED', 'This workshop company is currently suspended.');
  }

  if (selected.allowedBranchIds.length === 0) {
    throw new HttpError(
      403,
      'NO_ACTIVE_BRANCH_ACCESS',
      'No active branches are currently assigned to your membership.',
    );
  }

  if (
    typeof sessionMeta?.membershipVersion === 'number' &&
    sessionMeta.membershipVersion !== selected.membershipVersion
  ) {
    throw new HttpError(
      401,
      'SESSION_MEMBERSHIP_OUTDATED',
      'User membership privileges have changed; please sign in again.',
    );
  }

  const distinctCompanies = new Set(state.branches.map((b) => b.tenantId));
  return {
    companyId: selected.companyId,
    userId: user.id,
    role: selected.role,
    roles: normalizeRoleList(selected.role, selected.roles),
    membershipId: selected.id,
    membershipVersion: selected.membershipVersion,
    allowedBranchIds: [...selected.allowedBranchIds],
    isPlatformAdmin: isPlatformAdminUser(user, config),
    isLegacySingleTenant: selected.isLegacyDerived && distinctCompanies.size <= 1,
  };
}

/**
 * Extract and reject any client-supplied tenant/company identifier that disagrees with
 * the server-verified authenticated TenantSecurityContext. Client headers/params/body are
 * never trusted as proof of authorization.
 */
export function assertNoForgedTenantContext(req: Request, context: TenantSecurityContext): void {
  const candidates: Array<{ source: string; value: unknown }> = [
    { source: 'header:x-company-id', value: req.get('x-company-id') },
    { source: 'header:x-tenant-id', value: req.get('x-tenant-id') },
    { source: 'query:companyId', value: req.query?.companyId },
    { source: 'query:tenantId', value: req.query?.tenantId },
  ];

  const body = req.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const rec = body as Record<string, unknown>;
    if (rec.companyId !== undefined) {
      candidates.push({ source: 'body:companyId', value: rec.companyId });
    }
    if (rec.tenantId !== undefined) {
      candidates.push({ source: 'body:tenantId', value: rec.tenantId });
    }
  }

  for (const item of candidates) {
    if (item.value === undefined || item.value === null || item.value === '') continue;
    const raw = Array.isArray(item.value) ? item.value[0] : item.value;
    if (typeof raw !== 'string') {
      throw new HttpError(
        403,
        'FORBIDDEN_TENANT_MISMATCH',
        `Invalid tenant context supplied via ${item.source}.`,
      );
    }
    const trimmed = raw.trim();
    if (trimmed !== '' && trimmed !== context.companyId) {
      throw new HttpError(
        403,
        'FORBIDDEN_TENANT_MISMATCH',
        `Client-supplied company context (${item.source}) does not match authenticated company membership.`,
      );
    }
  }
}

export function recordBelongsToCompany(
  state: StoreState,
  companyId: string,
  record: { tenantId?: string | null; branchId?: string | null },
  options?: { allowSingleTenantLegacyFallback?: boolean },
): boolean {
  const owner = resolveRecordCompanyId(state, record, options);
  return owner !== null && owner === companyId;
}

/**
 * Enforce that a record belongs to the authenticated caller's company.
 * By default throws 404 (avoiding cross-tenant existence oracles) unless mode === 'FORBIDDEN'.
 */
export function assertCompanyOwnership(
  state: StoreState,
  context: TenantSecurityContext,
  record: { tenantId?: string | null; branchId?: string | null },
  entityLabel: string,
  mode: 'NOT_FOUND' | 'FORBIDDEN' = 'NOT_FOUND',
): void {
  const belongs = recordBelongsToCompany(state, context.companyId, record, {
    allowSingleTenantLegacyFallback: context.isLegacySingleTenant,
  });
  if (!belongs) {
    if (mode === 'FORBIDDEN') {
      throw new HttpError(
        403,
        'FORBIDDEN_TENANT',
        `Access denied: ${entityLabel} belongs to another company or has unverified ownership.`,
      );
    }
    throw new HttpError(404, 'NOT_FOUND', `${entityLabel} not found.`);
  }
}

/**
 * Enforce both company ownership AND branch authorization for a branch ID.
 */
export function assertBranchInCompany(
  state: StoreState,
  context: TenantSecurityContext,
  branchId: string,
): void {
  const branch = state.branches.find((b) => b.id === branchId);
  if (!branch) {
    throw new HttpError(403, 'FORBIDDEN_BRANCH', `Branch "${branchId}" is not accessible.`);
  }
  if (branch.tenantId !== context.companyId) {
    throw new HttpError(
      403,
      'FORBIDDEN_TENANT',
      `Branch "${branchId}" does not belong to your authenticated company.`,
    );
  }
  if (!context.allowedBranchIds.includes(branchId)) {
    throw new HttpError(
      403,
      'FORBIDDEN_BRANCH',
      `Access denied for branch ${branchId}`,
      { allowedBranchIds: context.allowedBranchIds },
    );
  }
}

export function canUserAccessBranchInCompany(
  state: StoreState,
  context: TenantSecurityContext,
  branchId: string | null | undefined,
): boolean {
  if (!branchId) return false;
  const branch = state.branches.find((b) => b.id === branchId);
  if (!branch || branch.tenantId !== context.companyId) return false;
  return context.allowedBranchIds.includes(branchId);
}

/**
 * Check whether a user participated in executing/performing repair work on a job card,
 * preventing role switches, reassignments, work-log entries, task completions, or non-QC
 * evidence uploads from bypassing independent QC sign-off.
 */
export function findQcIndependenceConflicts(
  state: StoreState,
  job: JobCard,
  reviewerId: string,
): QcIndependenceConflict[] {
  const conflicts: QcIndependenceConflict[] = [];

  if (job.assignedTechnicianId === reviewerId) {
    conflicts.push({
      code: 'ASSIGNED_TECHNICIAN',
      message: 'Assigned technician cannot perform QC approval on their own repair.',
      refId: job.id,
    });
  }

  for (const h of job.assignmentHistory ?? []) {
    if (h.technicianId === reviewerId) {
      conflicts.push({
        code: 'PRIOR_ASSIGNED_TECHNICIAN',
        message: 'A previously assigned technician on this job cannot perform independent QC approval.',
        refId: job.id,
      });
      break;
    }
  }

  const jobTaskSet = new Set(job.taskIds);
  for (const task of state.tasks) {
    if ((task.jobId === job.id || jobTaskSet.has(task.id)) && task.completedBy === reviewerId) {
      conflicts.push({
        code: 'TASK_COMPLETED_BY',
        message: 'User who completed a repair task on this job cannot perform independent QC approval.',
        refId: task.id,
      });
      break;
    }
  }

  for (const log of state.workLogs) {
    if (
      log.jobId === job.id &&
      log.actorId === reviewerId &&
      !NON_EXECUTION_WORK_LOG_ACTIONS.has(log.action.toUpperCase())
    ) {
      conflicts.push({
        code: 'REPAIR_WORK_LOG_ACTOR',
        message: `User who recorded repair execution work log (${log.action}) on this job cannot perform independent QC approval.`,
        refId: log.id,
      });
      break;
    }
  }

  for (const ev of state.evidence) {
    if (
      ev.jobId === job.id &&
      ev.uploadedBy === reviewerId &&
      ev.requirementType !== 'QC_SUPERVISOR'
    ) {
      conflicts.push({
        code: 'NON_QC_EVIDENCE_UPLOADER',
        message: `User who uploaded non-QC repair evidence (${ev.requirementType}) on this job cannot perform independent QC approval.`,
        refId: ev.id,
      });
      break;
    }
  }

  return conflicts;
}

export function assertQcIndependence(
  state: StoreState,
  job: JobCard,
  reviewerId: string,
): void {
  const conflicts = findQcIndependenceConflicts(state, job, reviewerId);
  if (conflicts.length > 0) {
    throw new HttpError(403, 'FORBIDDEN_SELF_QC', conflicts[0].message, {
      conflicts,
    });
  }
}

type SequenceKind = 'job' | 'invoice' | 'report' | 'amendment';

function parseTrailingSeq(displayNumber: string, prefix: string, year: string): number {
  const match = displayNumber.match(new RegExp(`^${prefix}-${year}-(\\d+)$`));
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Atomic company-scoped monotonic sequence generator stored inside StoreState.tenantSequences.
 * Scans existing records belonging strictly to companyId so legacy records without tenantSequences
 * are never collided with and deletions/archiving never cause number reuse.
 */
export function nextCompanySequence(
  draft: StoreState,
  companyId: string,
  kind: SequenceKind,
  year: string = String(new Date().getUTCFullYear()),
): number {
  let maxExisting = 0;

  if (kind === 'job') {
    for (const j of draft.jobs) {
      if (recordBelongsToCompany(draft, companyId, j, { allowSingleTenantLegacyFallback: true })) {
        maxExisting = Math.max(maxExisting, parseTrailingSeq(j.displayNumber, 'JOB', year));
      }
    }
  } else if (kind === 'invoice') {
    for (const inv of draft.invoices) {
      if (recordBelongsToCompany(draft, companyId, inv, { allowSingleTenantLegacyFallback: true })) {
        maxExisting = Math.max(maxExisting, parseTrailingSeq(inv.invoiceNumber, 'INV', year));
      }
    }
  } else if (kind === 'report') {
    for (const rpt of draft.issuedReports ?? []) {
      if (rpt.tenantId === companyId) {
        maxExisting = Math.max(maxExisting, parseTrailingSeq(rpt.reportNumber, 'RPT', year));
      }
    }
  } else if (kind === 'amendment') {
    for (const amd of draft.reportAmendments ?? []) {
      if (amd.tenantId === companyId) {
        maxExisting = Math.max(maxExisting, parseTrailingSeq(amd.amendmentNumber, 'AMD', year));
      }
    }
  }

  draft.tenantSequences = draft.tenantSequences ?? {};
  const bucket = draft.tenantSequences[companyId] ?? {};
  const byYear = bucket[kind] ?? {};
  const storedMax = byYear[year] ?? 0;
  const nextVal = Math.max(maxExisting, storedMax) + 1;
  byYear[year] = nextVal;
  bucket[kind] = byYear;
  draft.tenantSequences[companyId] = bucket;
  return nextVal;
}

export function nextCompanyJobDisplayNumber(
  draft: StoreState,
  companyId: string,
  year: string = String(new Date().getUTCFullYear()),
): string {
  const seq = nextCompanySequence(draft, companyId, 'job', year);
  return `JOB-${year}-${String(seq).padStart(4, '0')}`;
}

export function nextCompanyInvoiceNumber(
  draft: StoreState,
  companyId: string,
  year: string = String(new Date().getUTCFullYear()),
): string {
  const seq = nextCompanySequence(draft, companyId, 'invoice', year);
  return `INV-${year}-${String(seq).padStart(4, '0')}`;
}

export function nextCompanyReportNumber(
  draft: StoreState,
  companyId: string,
  year: string = String(new Date().getUTCFullYear()),
): string {
  const seq = nextCompanySequence(draft, companyId, 'report', year);
  return `RPT-${year}-${String(seq).padStart(4, '0')}`;
}

export function nextCompanyAmendmentNumber(
  draft: StoreState,
  companyId: string,
  year: string = String(new Date().getUTCFullYear()),
): string {
  const seq = nextCompanySequence(draft, companyId, 'amendment', year);
  return `AMD-${year}-${String(seq).padStart(4, '0')}`;
}

/**
 * Sanitize a company identifier into a safe single path segment for tenant-namespaced media storage.
 */
export function sanitizeCompanyPathSegment(companyId: string): string {
  const cleaned = companyId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleaned || cleaned.includes('..')) {
    throw new HttpError(400, 'INVALID_TENANT_PATH', 'Invalid company storage namespace.');
  }
  return cleaned;
}

/**
 * Resolve a private media file path supporting both future tenant-prefixed references
 * (`<companyId>/<uuid>.png`) and existing flat legacy filenames (`<uuid>.png`) without
 * moving, renaming, or deleting live files on disk.
 *
 * Cross-company path escapes (`company-a/../company-b/file.png`) are always rejected.
 */
export function resolveTenantSafeMediaPath(
  baseDir: string,
  companyId: string,
  storedFilename: string,
  options?: { allowLegacyFlat?: boolean },
): string {
  if (!storedFilename || storedFilename.includes('\0') || storedFilename.includes('..') || storedFilename.includes('\\')) {
    throw new HttpError(400, 'INVALID_MEDIA_PATH', 'Invalid media file reference.');
  }

  const root = path.resolve(baseDir);
  if (storedFilename.includes('/')) {
    const parts = storedFilename.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new HttpError(400, 'INVALID_MEDIA_PATH', 'Invalid tenant-scoped media reference.');
    }
    const expectedSeg = sanitizeCompanyPathSegment(companyId);
    if (parts[0] !== expectedSeg) {
      throw new HttpError(
        403,
        'FORBIDDEN_MEDIA_TENANT',
        'Media file reference does not belong to authenticated company namespace.',
      );
    }
    const resolved = path.resolve(root, expectedSeg, parts[1]);
    const companyRoot = path.resolve(root, expectedSeg);
    if (!resolved.startsWith(companyRoot + path.sep)) {
      throw new HttpError(403, 'FORBIDDEN_PATH', 'Resolved media path escapes company directory.');
    }
    return resolved;
  }

  if (options?.allowLegacyFlat === false) {
    throw new HttpError(400, 'TENANT_PREFIX_REQUIRED', 'Flat unscoped media reference is disallowed.');
  }

  const resolved = path.resolve(root, storedFilename);
  if (!resolved.startsWith(root + path.sep)) {
    throw new HttpError(403, 'FORBIDDEN_PATH', 'Resolved media path escapes private storage directory.');
  }
  return resolved;
}

export function roleAllowed(role: UserRole, allowed: readonly UserRole[]): boolean {
  return allowed.includes(role);
}
