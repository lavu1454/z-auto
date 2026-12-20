import crypto from 'node:crypto';
import type {
  Branch,
  BranchTransferLog,
  Company,
  CompanyMemberSummary,
  CompanyMembership,
  CompanyOverviewResponse,
  CompanyProvisioningRequest,
  MembershipInvitation,
  MembershipStatus,
  PublicInvitationSummary,
  PublicUser,
  StoredUser,
  UserCompanySummary,
  UserRole,
} from '../shared/types.ts';
import type { AppConfig } from './config.ts';
import type { SessionManager } from './auth.ts';
import { getAuthProviderStatus, normalizeEmail } from './identityProvider.ts';
import { HttpError } from './httpError.ts';
import { hashPassword } from './seed.ts';
import {
  getDefaultBrandingContent,
  getDefaultReportTemplateContent,
} from './reportDesigner.ts';
import type { StoreState } from './schema.ts';
import {
  getUserRoles,
  normalizeRoleList,
  resolveUserMemberships,
} from './tenantSecurity.ts';

export const STANDARD_CONFIG_PACK_VERSION = 'zauto-std-pack-v1';

const TERMINAL_JOB_STAGES = new Set(['DELIVERED', 'CLOSED', 'CANCELLED']);

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function slugifyBranchSegment(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || 'main';
}

function ensureArrays(draft: StoreState): void {
  draft.companies = draft.companies ?? [];
  draft.companyProvisioningRequests = draft.companyProvisioningRequests ?? [];
  draft.companyMemberships = draft.companyMemberships ?? [];
  draft.membershipInvitations = draft.membershipInvitations ?? [];
  draft.branchTransferLogs = draft.branchTransferLogs ?? [];
  draft.workshopSetupSeries = draft.workshopSetupSeries ?? [];
  draft.workshopSetupVersions = draft.workshopSetupVersions ?? [];
  draft.dropdownMasterSeries = draft.dropdownMasterSeries ?? [];
  draft.dropdownMasterVersions = draft.dropdownMasterVersions ?? [];
  draft.brandingSeries = draft.brandingSeries ?? [];
  draft.brandingVersions = draft.brandingVersions ?? [];
  draft.reportTemplateSeries = draft.reportTemplateSeries ?? [];
  draft.reportTemplateVersions = draft.reportTemplateVersions ?? [];
  draft.tenantSequences = draft.tenantSequences ?? {};
}

function countActiveCompanyAdmins(state: StoreState, companyId: string): number {
  const explicit = (state.companyMemberships ?? []).filter((m) => m.companyId === companyId);
  if (explicit.length > 0) {
    return explicit.filter((m) => {
      if (m.status !== 'ACTIVE') return false;
      const roles = normalizeRoleList(m.role, m.roles);
      const user = state.users.find((u) => u.id === m.userId && u.active);
      return Boolean(user && roles.includes('ADMIN'));
    }).length;
  }
  return state.users.filter((u) => {
    if (!u.active) return false;
    const ms = resolveUserMemberships(u, state);
    return ms.some(
      (m) =>
        m.companyId === companyId &&
        m.status === 'ACTIVE' &&
        normalizeRoleList(m.role, m.roles).includes('ADMIN'),
    );
  }).length;
}

function countOpenAssignedJobs(state: StoreState, companyId: string, userId: string): number {
  return state.jobs.filter((j) => {
    const branch = state.branches.find((b) => b.id === j.branchId);
    const jobTenant = j.tenantId ?? branch?.tenantId;
    if (jobTenant !== companyId) return false;
    if (TERMINAL_JOB_STAGES.has(j.stage)) return false;
    return j.assignedTechnicianId === userId;
  }).length;
}

function toPublicInvitation(inv: MembershipInvitation): PublicInvitationSummary {
  const expired =
    inv.status === 'PENDING' && Date.parse(inv.expiresAt) <= Date.now();
  return {
    id: inv.id,
    companyId: inv.companyId,
    email: inv.email,
    role: inv.role,
    roles: normalizeRoleList(inv.role, inv.roles),
    branchIds: [...inv.branchIds],
    status: expired ? 'EXPIRED' : inv.status,
    invitedByName: inv.invitedByName,
    createdAt: inv.createdAt,
    expiresAt: inv.expiresAt,
    acceptedAt: inv.acceptedAt ?? null,
    revokedAt: inv.revokedAt ?? null,
    deliveryMode: inv.deliveryMode,
  };
}

/**
 * Initialize the standard Z Auto configuration pack inside the newly provisioned company ONLY.
 * Reuses existing immutable version schemas (dropdown master, workshop setup, branding, report
 * template) without copying any other company's private configs, customers, inventory, or records.
 */
function seedStandardConfigPackForCompany(
  draft: StoreState,
  company: Company,
  firstBranch: Branch,
  ownerUser: StoredUser,
  now: string,
): {
  masterSeriesId: string;
  setupSeriesId: string;
  brandingSeriesId: string;
  reportTemplateSeriesId: string;
} {
  const suffix = crypto.randomUUID().slice(0, 8);

  // 1. Standard Dropdown Master (service concern categories)
  const masterId = `mst_std_${suffix}`;
  const masterVersionId = `mstv_std_${suffix}_v1`;
  const masterItems = [
    { id: 'cooling_issue', label: 'Cooling / AC performance', active: true, sortOrder: 0 },
    { id: 'noise_vibration', label: 'Noise / vibration', active: true, sortOrder: 1 },
    { id: 'electrical_warning', label: 'Electrical / warning light', active: true, sortOrder: 2 },
    { id: 'periodic_service', label: 'Scheduled periodic service', active: true, sortOrder: 3 },
  ];
  const masterSha = sha256Hex(JSON.stringify(masterItems));
  draft.dropdownMasterVersions.push({
    id: masterVersionId,
    masterId,
    versionNumber: 1,
    tenantId: company.id,
    machineKey: 'service_concern_category',
    scopeType: 'TENANT',
    branchId: null,
    name: 'Standard Service Concern Categories',
    description: 'Default concern categories supplied by the Z Auto standard setup pack.',
    parentMasterId: null,
    items: masterItems,
    sha256: masterSha,
    status: 'PUBLISHED',
    changeSummary: `Initialized from ${STANDARD_CONFIG_PACK_VERSION}`,
    publishedAt: now,
    publishedBy: ownerUser.id,
    restoredFromVersionId: null,
  });
  draft.dropdownMasterSeries.push({
    id: masterId,
    tenantId: company.id,
    machineKey: 'service_concern_category',
    scopeType: 'TENANT',
    branchId: null,
    name: 'Standard Service Concern Categories',
    description: 'Default concern categories supplied by the Z Auto standard setup pack.',
    parentMasterId: null,
    activePublishedVersionId: masterVersionId,
    draftRevision: 0,
    draft: null,
    status: 'ACTIVE',
    createdAt: now,
    createdBy: ownerUser.id,
    updatedAt: now,
    updatedBy: ownerUser.id,
  });

  // 2. Standard Workshop Setup (intake field, checklist, task check, standard service preset)
  const setupSeriesId = `wser_std_${suffix}`;
  const setupVersionId = `wver_std_${suffix}_v1`;
  draft.workshopSetupVersions.push({
    id: setupVersionId,
    seriesId: setupSeriesId,
    versionNumber: 1,
    tenantId: company.id,
    scopeType: 'TENANT',
    branchId: null,
    serviceType: 'ALL',
    name: `${company.name} Standard Setup`,
    mergeMode: 'EXTEND',
    dependencyDigest: null,
    pinnedDropdownMasters: [
      {
        masterId,
        masterVersionId,
        versionNumber: 1,
        name: 'Standard Service Concern Categories',
        machineKey: 'service_concern_category',
        parentMasterId: null,
        sha256: masterSha,
        items: masterItems,
      },
    ],
    status: 'PUBLISHED',
    fields: [
      {
        id: 'primary_concern_category',
        fieldId: 'primary_concern_category',
        machineKey: 'primary_concern_category',
        formId: 'form.booking.intake',
        extensionPointId: 'booking.intake_form',
        label: 'Primary concern category',
        helperText: 'Optional category to help organize intake requests.',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'MASTER_DATA',
        masterId,
        masterVersionId,
        masterVersionNumber: 1,
        requiredAtIntake: false,
        required: false,
        validationCheckpoint: 'COMPLETE_INTAKE_INSPECTION',
        allowNotApplicable: true,
        customerDisplayAllowed: false,
        policyLayer: 'COMPANY',
        order: 0,
        active: true,
      },
    ],
    checklistItems: [
      {
        id: 'std_walkaround_visual',
        machineKey: 'std_walkaround_visual',
        formId: 'form.booking.intake_checklist',
        extensionPointId: 'booking.intake_checklist',
        section: 'INTAKE',
        label: 'Exterior walkaround & dashboard warning check',
        requiredAtIntake: false,
        allowNotApplicable: true,
        customerDisplayAllowed: false,
        policyLayer: 'COMPANY',
        order: 0,
        active: true,
      },
      {
        id: 'std_post_repair_road_test',
        machineKey: 'std_post_repair_road_test',
        formId: 'form.task.repair_checklist',
        extensionPointId: 'task.repair_checklist',
        section: 'TASK',
        label: 'Post-repair functional check completed',
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: true,
        policyLayer: 'COMPANY',
        order: 1,
        active: true,
      },
    ],
    servicePresets: [
      {
        id: 'std_periodic_inspection',
        machineKey: 'std_periodic_inspection',
        formId: 'form.job.estimate_presets',
        extensionPointId: 'job.estimate_presets',
        name: 'Standard Diagnostic Inspection',
        serviceType: 'ALL',
        policyLayer: 'COMPANY',
        active: true,
        items: [
          {
            repairType: 'GENERAL_INSPECTION',
            description: 'Initial diagnostic scan and multi-point inspection',
            defaultLabourPaise: 50000,
            noPartsRequired: true,
          },
        ],
      },
    ],
    changeSummary: `Initialized from ${STANDARD_CONFIG_PACK_VERSION}`,
    importProvenance: null,
    publishedAt: now,
    publishedBy: ownerUser.id,
    restoredFromVersionId: null,
  });
  draft.workshopSetupSeries.push({
    id: setupSeriesId,
    tenantId: company.id,
    scopeType: 'TENANT',
    branchId: null,
    serviceType: 'ALL',
    name: `${company.name} Standard Setup`,
    activePublishedVersionId: setupVersionId,
    draftRevision: 0,
    draft: null,
    status: 'ACTIVE',
    createdAt: now,
    createdBy: ownerUser.id,
    updatedAt: now,
    updatedBy: ownerUser.id,
  });

  // 3. Default Company Branding
  const brandingSeriesId = `bser_std_${suffix}`;
  const brandingVersionId = `bver_std_${suffix}_v1`;
  const defaultBrand = getDefaultBrandingContent(company.name);
  draft.brandingVersions.push({
    ...defaultBrand,
    displayWorkshopName: company.name,
    addressText: firstBranch.city ? `${firstBranch.name}, ${firstBranch.city}` : firstBranch.name,
    id: brandingVersionId,
    seriesId: brandingSeriesId,
    tenantId: company.id,
    name: `${company.name} Default Branding`,
    versionNumber: 1,
    scopeType: 'TENANT',
    branchId: null,
    changeSummary: `Initialized from ${STANDARD_CONFIG_PACK_VERSION}`,
    restoredFromVersionId: null,
    publishedAt: now,
    publishedBy: ownerUser.id,
    publishedByName: ownerUser.displayName,
    logoSha256Snapshot: null,
  });
  draft.brandingSeries.push({
    id: brandingSeriesId,
    tenantId: company.id,
    name: `${company.name} Default Branding`,
    scopeType: 'TENANT',
    branchId: null,
    status: 'ACTIVE',
    draft: null,
    draftRevision: 0,
    activePublishedVersionId: brandingVersionId,
    versionIds: [brandingVersionId],
    createdAt: now,
    createdBy: ownerUser.id,
    updatedAt: now,
    updatedBy: ownerUser.id,
  });

  // 4. Default Report Template
  const reportTemplateSeriesId = `rser_std_${suffix}`;
  const reportTemplateVersionId = `rver_std_${suffix}_v1`;
  const defaultTemplate = getDefaultReportTemplateContent();
  draft.reportTemplateVersions.push({
    ...defaultTemplate,
    id: reportTemplateVersionId,
    seriesId: reportTemplateSeriesId,
    tenantId: company.id,
    name: `${company.name} Default Passport Template`,
    versionNumber: 1,
    scopeType: 'TENANT',
    branchId: null,
    serviceType: null,
    changeSummary: `Initialized from ${STANDARD_CONFIG_PACK_VERSION}`,
    restoredFromVersionId: null,
    publishedAt: now,
    publishedBy: ownerUser.id,
    publishedByName: ownerUser.displayName,
  });
  draft.reportTemplateSeries.push({
    id: reportTemplateSeriesId,
    tenantId: company.id,
    name: `${company.name} Default Passport Template`,
    scopeType: 'TENANT',
    branchId: null,
    serviceType: null,
    status: 'ACTIVE',
    draft: null,
    draftRevision: 0,
    activePublishedVersionId: reportTemplateVersionId,
    versionIds: [reportTemplateVersionId],
    createdAt: now,
    createdBy: ownerUser.id,
    updatedAt: now,
    updatedBy: ownerUser.id,
  });

  // 5. Independent zeroed company numbering sequences for the current year
  const year = String(new Date(now).getUTCFullYear());
  draft.tenantSequences = draft.tenantSequences ?? {};
  draft.tenantSequences[company.id] = {
    job: { [year]: 0 },
    invoice: { [year]: 0 },
    report: { [year]: 0 },
    amendment: { [year]: 0 },
  };

  return {
    masterSeriesId: masterId,
    setupSeriesId,
    brandingSeriesId,
    reportTemplateSeriesId,
  };
}

export interface ProvisionCompanyInput {
  idempotencyKey: string;
  companyName: string;
  slug: string;
  firstBranchName: string;
  firstBranchCode?: string;
  firstBranchCity?: string;
  countryCode: string;
  currencyCode: string;
  timezone: string;
  ownerName?: string;
  ownerEmail?: string;
  ownerUsername?: string;
  ownerPassword?: string;
  existingAuthenticatedUserId?: string | null;
  devIdentityConfirmed?: boolean;
  isDemo?: boolean;
  /** Internal test hook to simulate a failure mid-transaction and prove atomic rollback. */
  __testInjectFailureAfterCompanyInsert?: boolean;
}

export interface ProvisionCompanyResult {
  company: Company;
  firstBranch: Branch;
  membership: CompanyMembership;
  ownerUser: PublicUser;
  idempotentReplay: boolean;
  standardPackVersion: string;
  configIds: {
    masterSeriesId: string;
    setupSeriesId: string;
    brandingSeriesId: string;
    reportTemplateSeriesId: string;
  } | null;
}

/**
 * Atomically provisions a new company, its first branch, verified owner ADMIN membership,
 * and standard Z Auto configuration pack inside a single `store.mutate` transaction.
 * Repeated submissions carrying the same idempotencyKey return the existing provisioned company.
 */
export function provisionCompanyInDraft(
  draft: StoreState,
  input: ProvisionCompanyInput,
): ProvisionCompanyResult {
  ensureArrays(draft);
  const now = new Date().toISOString();
  const normalizedSlug = input.slug.trim().toLowerCase();
  const normalizedKey = input.idempotencyKey.trim();

  // Idempotency replay check
  const priorReq = draft.companyProvisioningRequests.find(
    (r) => r.idempotencyKey === normalizedKey,
  );
  if (priorReq) {
    const company = draft.companies.find((c) => c.id === priorReq.companyId);
    const branch = draft.branches.find((b) => b.id === priorReq.branchId);
    const membership = draft.companyMemberships.find((m) => m.id === priorReq.membershipId);
    const user = membership
      ? draft.users.find((u) => u.id === membership.userId)
      : undefined;
    if (company && branch && membership && user) {
      return {
        company,
        firstBranch: branch,
        membership,
        ownerUser: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          role: membership.role,
          roles: normalizeRoleList(membership.role, membership.roles),
          allowedBranchIds: [...membership.allowedBranchIds],
          active: user.active,
          demo: user.demo,
          tenantId: company.id,
          companyName: company.name,
          ...(user.email ? { email: user.email } : {}),
          ...(user.emailVerified !== undefined ? { emailVerified: user.emailVerified } : {}),
          ...(user.authProvider ? { authProvider: user.authProvider } : {}),
          membershipVersion: membership.membershipVersion,
        },
        idempotentReplay: true,
        standardPackVersion: company.standardPackVersion,
        configIds: null,
      };
    }
  }

  // Prevent duplicate company slugs (also check legacy tenantId)
  if (
    draft.companies.some((c) => c.slug === normalizedSlug) ||
    draft.branches.some((b) => b.tenantId === normalizedSlug)
  ) {
    throw new HttpError(
      409,
      'COMPANY_SLUG_EXISTS',
      `A workshop company with identifier "${normalizedSlug}" already exists.`,
    );
  }

  // Resolve or create verified owner user (NEVER sets platformAdmin: true)
  let ownerUser: StoredUser | undefined;
  if (input.existingAuthenticatedUserId) {
    ownerUser = draft.users.find((u) => u.id === input.existingAuthenticatedUserId && u.active);
    if (!ownerUser) {
      throw new HttpError(401, 'USER_INACTIVE', 'Authenticated owner account is not active.');
    }
  } else {
    const email = input.ownerEmail ? normalizeEmail(input.ownerEmail) : '';
    const username = input.ownerUsername?.trim().toLowerCase() ?? '';
    if (!email || !username || !input.ownerName?.trim() || !input.ownerPassword) {
      throw new HttpError(
        400,
        'OWNER_DETAILS_REQUIRED',
        'Owner name, email, username, and password (min 8 characters) are required to register a new workshop.',
      );
    }
    if (draft.users.some((u) => u.username.toLowerCase() === username)) {
      throw new HttpError(
        409,
        'USERNAME_EXISTS',
        `Username "${username}" is already registered.`,
      );
    }
    if (draft.users.some((u) => u.email && normalizeEmail(u.email) === email)) {
      throw new HttpError(
        409,
        'EMAIL_EXISTS',
        'An account with this email address already exists. Sign in first to create an additional workshop.',
      );
    }

    const { hash, salt } = hashPassword(input.ownerPassword);
    ownerUser = {
      id: `USR-${crypto.randomUUID().slice(0, 12).toUpperCase()}`,
      username,
      displayName: input.ownerName.trim(),
      role: 'ADMIN',
      roles: ['ADMIN'],
      allowedBranchIds: ['__pending__'],
      passwordHash: hash,
      salt,
      active: true,
      demo: Boolean(input.isDemo),
      email,
      emailVerified: Boolean(input.devIdentityConfirmed),
      authProvider: input.devIdentityConfirmed ? 'DEV_TEST_IDENTITY' : 'LOCAL_PASSWORD',
      platformAdmin: false,
      membershipVersion: 1,
    };
  }

  const companyId = `cmp-${normalizedSlug}-${crypto.randomUUID().slice(0, 6)}`;
  const branchId = `${companyId}-${slugifyBranchSegment(input.firstBranchCode || input.firstBranchName)}-${crypto.randomUUID().slice(0, 4)}`;

  const company: Company = {
    id: companyId,
    name: input.companyName.trim(),
    slug: normalizedSlug,
    countryCode: input.countryCode.trim().toUpperCase(),
    currencyCode: input.currencyCode.trim().toUpperCase(),
    timezone: input.timezone.trim(),
    status: 'ACTIVE',
    standardPackVersion: STANDARD_CONFIG_PACK_VERSION,
    createdAt: now,
    createdBy: ownerUser.id,
    updatedAt: now,
    updatedBy: ownerUser.id,
    demo: Boolean(input.isDemo),
  };

  const firstBranch: Branch = {
    id: branchId,
    name: input.firstBranchName.trim(),
    tenantId: companyId,
    demo: Boolean(input.isDemo),
    ...(input.firstBranchCode?.trim() ? { code: input.firstBranchCode.trim().toUpperCase() } : {}),
    ...(input.firstBranchCity?.trim() ? { city: input.firstBranchCity.trim() } : {}),
    active: true,
    createdAt: now,
    createdBy: ownerUser.id,
  };

  draft.companies.push(company);
  draft.branches.push(firstBranch);

  if (input.__testInjectFailureAfterCompanyInsert) {
    throw new HttpError(500, 'PROVISIONING_TEST_FAILURE', 'Simulated mid-provisioning failure for atomic rollback verification.');
  }

  // Persist user record if newly created, OR ensure existing user retains its original explicit memberships
  if (!input.existingAuthenticatedUserId) {
    ownerUser.tenantId = companyId;
    ownerUser.companyName = company.name;
    ownerUser.allowedBranchIds = [branchId];
    draft.users.push(ownerUser);
  } else {
    // Materialize legacy-derived memberships for an existing user BEFORE adding the second explicit membership
    const hasExplicit = draft.companyMemberships.some((m) => m.userId === ownerUser!.id);
    if (!hasExplicit) {
      const legacy = resolveUserMemberships(ownerUser, draft);
      for (const m of legacy) {
        draft.companyMemberships.push({
          ...m,
          isLegacyDerived: true,
          createdAt: now,
          updatedAt: now,
          updatedBy: ownerUser.id,
        });
      }
    }
  }

  const membership: CompanyMembership = {
    id: `mem_${crypto.randomUUID().slice(0, 12)}`,
    companyId,
    userId: ownerUser.id,
    role: 'ADMIN',
    roles: ['ADMIN'],
    allowedBranchIds: [branchId],
    status: 'ACTIVE',
    membershipVersion: 1,
    isLegacyDerived: false,
    createdAt: now,
    updatedAt: now,
    updatedBy: ownerUser.id,
  };
  draft.companyMemberships.push(membership);

  const configIds = seedStandardConfigPackForCompany(draft, company, firstBranch, ownerUser, now);

  const reqRecord: CompanyProvisioningRequest = {
    idempotencyKey: normalizedKey,
    actorUserId: ownerUser.id,
    companyId,
    branchId,
    membershipId: membership.id,
    slug: normalizedSlug,
    status: 'COMPLETED',
    createdAt: now,
  };
  draft.companyProvisioningRequests.push(reqRecord);

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: companyId,
    actorId: ownerUser.id,
    actorRole: 'ADMIN',
    branchId,
    action: 'COMPANY_PROVISIONED',
    jobId: null,
    beforeStage: null,
    afterStage: null,
    reason: `Provisioned company "${company.name}" (${normalizedSlug}) with branch "${firstBranch.name}" and standard pack ${STANDARD_CONFIG_PACK_VERSION}`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return {
    company,
    firstBranch,
    membership,
    ownerUser: {
      id: ownerUser.id,
      username: ownerUser.username,
      displayName: ownerUser.displayName,
      role: 'ADMIN',
      roles: ['ADMIN'],
      allowedBranchIds: [branchId],
      active: ownerUser.active,
      demo: ownerUser.demo,
      tenantId: companyId,
      companyName: company.name,
      ...(ownerUser.email ? { email: ownerUser.email } : {}),
      ...(ownerUser.emailVerified !== undefined ? { emailVerified: ownerUser.emailVerified } : {}),
      ...(ownerUser.authProvider ? { authProvider: ownerUser.authProvider } : {}),
      membershipVersion: 1,
    },
    idempotentReplay: false,
    standardPackVersion: STANDARD_CONFIG_PACK_VERSION,
    configIds,
  };
}

export function createBranchForCompanyInDraft(
  draft: StoreState,
  companyId: string,
  actor: PublicUser,
  input: { name: string; code?: string; city?: string },
): Branch {
  ensureArrays(draft);
  const now = new Date().toISOString();
  const normalizedName = input.name.trim().toLowerCase();
  if (
    draft.branches.some(
      (b) => b.tenantId === companyId && b.name.trim().toLowerCase() === normalizedName,
    )
  ) {
    throw new HttpError(409, 'BRANCH_EXISTS', `Branch "${input.name.trim()}" already exists in this company.`);
  }

  const branchId = `${companyId}-${slugifyBranchSegment(input.code || input.name)}-${crypto.randomUUID().slice(0, 4)}`;
  const branch: Branch = {
    id: branchId,
    name: input.name.trim(),
    tenantId: companyId,
    demo: Boolean(actor.demo),
    ...(input.code?.trim() ? { code: input.code.trim().toUpperCase() } : {}),
    ...(input.city?.trim() ? { city: input.city.trim() } : {}),
    active: true,
    createdAt: now,
    createdBy: actor.id,
  };
  draft.branches.push(branch);

  // Grant the creating company admin access to the new branch (without disturbing other companies)
  const adminMembership = draft.companyMemberships.find(
    (m) => m.companyId === companyId && m.userId === actor.id,
  );
  if (adminMembership) {
    if (!adminMembership.allowedBranchIds.includes(branchId)) {
      adminMembership.allowedBranchIds.push(branchId);
      adminMembership.updatedAt = now;
      adminMembership.updatedBy = actor.id;
    }
  } else {
    const userRow = draft.users.find((u) => u.id === actor.id);
    if (userRow && (!userRow.tenantId || userRow.tenantId === companyId)) {
      if (!userRow.allowedBranchIds.includes(branchId)) {
        userRow.allowedBranchIds.push(branchId);
      }
    }
  }

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: companyId,
    actorId: actor.id,
    actorRole: actor.role,
    branchId,
    action: 'BRANCH_CREATED',
    jobId: null,
    beforeStage: null,
    afterStage: null,
    reason: `Created branch "${branch.name}" (${branchId})`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return branch;
}

export function createInvitationInDraft(
  draft: StoreState,
  companyId: string,
  actor: PublicUser,
  config: AppConfig,
  input: {
    email: string;
    role: UserRole;
    roles?: UserRole[];
    branchIds: string[];
    expiresInHours: number;
  },
): { invitation: PublicInvitationSummary; devInviteToken: string } {
  ensureArrays(draft);
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const email = normalizeEmail(input.email);
  const roles = normalizeRoleList(input.role, input.roles);
  const actorRoles = getUserRoles(actor);
  const isCompanyAdmin = actorRoles.includes('ADMIN');

  // Managers may only invite non-ADMIN roles into branches they themselves can access
  if (!isCompanyAdmin && roles.includes('ADMIN')) {
    throw new HttpError(
      403,
      'FORBIDDEN_ROLE_ESCALATION',
      'Only a company administrator may invite another administrator.',
    );
  }

  const uniqueBranchIds = Array.from(new Set(input.branchIds.map((b) => b.trim()).filter(Boolean)));
  for (const bid of uniqueBranchIds) {
    const branch = draft.branches.find((b) => b.id === bid && b.active !== false);
    if (!branch || branch.tenantId !== companyId) {
      throw new HttpError(
        403,
        'FORBIDDEN_BRANCH',
        `Branch "${bid}" does not belong to your active company.`,
      );
    }
    if (!isCompanyAdmin && !actor.allowedBranchIds.includes(bid)) {
      throw new HttpError(
        403,
        'FORBIDDEN_BRANCH',
        `You are not authorized to invite employees to branch "${branch.name}".`,
      );
    }
  }

  // Prevent duplicate active pending invites for same company + email
  const existingPending = draft.membershipInvitations.find(
    (inv) =>
      inv.companyId === companyId &&
      inv.email === email &&
      inv.status === 'PENDING' &&
      Date.parse(inv.expiresAt) > nowDate.getTime(),
  );
  if (existingPending) {
    throw new HttpError(
      409,
      'INVITATION_ALREADY_PENDING',
      'A pending invitation already exists for this email address in your company.',
    );
  }

  // Prevent inviting someone who already holds an active membership in this company
  const existingMember = draft.users.find(
    (u) => u.email && normalizeEmail(u.email) === email,
  );
  if (existingMember) {
    const ms = resolveUserMemberships(existingMember, draft);
    if (ms.some((m) => m.companyId === companyId && m.status === 'ACTIVE')) {
      throw new HttpError(
        409,
        'MEMBER_ALREADY_ACTIVE',
        'This person is already an active member of your company.',
      );
    }
  }

  // Generate high-entropy single-use token; persist ONLY SHA-256 hash
  const plaintextToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(plaintextToken);
  const expiresAt = new Date(nowDate.getTime() + input.expiresInHours * 3600 * 1000).toISOString();
  const isProd = (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';

  const invitation: MembershipInvitation = {
    id: `inv_${crypto.randomUUID().slice(0, 12)}`,
    companyId,
    email,
    role: input.role,
    roles,
    branchIds: uniqueBranchIds,
    tokenHash,
    status: 'PENDING',
    invitedBy: actor.id,
    invitedByName: actor.displayName,
    createdAt: now,
    expiresAt,
    acceptedAt: null,
    acceptedByUserId: null,
    revokedAt: null,
    revokedBy: null,
    deliveryMode: !isProd && config.demoMode ? 'DEV_TEST_LINK' : 'EMAIL_NOT_CONFIGURED',
  };

  draft.membershipInvitations.push(invitation);

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: companyId,
    actorId: actor.id,
    actorRole: actor.role,
    branchId: uniqueBranchIds[0] ?? null,
    action: 'EMPLOYEE_INVITED',
    jobId: null,
    beforeStage: null,
    afterStage: null,
    reason: `Invited ${email} as ${roles.join('/')} for branch(es): ${uniqueBranchIds.join(', ')} (email delivery not configured)`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return {
    invitation: toPublicInvitation(invitation),
    devInviteToken: plaintextToken,
  };
}

export function revokeInvitationInDraft(
  draft: StoreState,
  companyId: string,
  actor: PublicUser,
  invitationId: string,
): PublicInvitationSummary {
  ensureArrays(draft);
  const inv = draft.membershipInvitations.find(
    (item) => item.id === invitationId && item.companyId === companyId,
  );
  if (!inv) {
    throw new HttpError(404, 'INVITATION_NOT_FOUND', 'Invitation not found in this company.');
  }
  if (inv.status !== 'PENDING') {
    throw new HttpError(409, 'INVITATION_NOT_PENDING', `Cannot revoke an invitation with status ${inv.status}.`);
  }
  const actorRoles = getUserRoles(actor);
  if (!actorRoles.includes('ADMIN')) {
    if (normalizeRoleList(inv.role, inv.roles).includes('ADMIN')) {
      throw new HttpError(403, 'FORBIDDEN_ROLE', 'Only a company administrator may revoke an administrator invitation.');
    }
    if (inv.branchIds.some((bid) => !actor.allowedBranchIds.includes(bid))) {
      throw new HttpError(403, 'FORBIDDEN_BRANCH', 'Invitation covers branches outside your access.');
    }
  }

  const now = new Date().toISOString();
  inv.status = 'REVOKED';
  inv.revokedAt = now;
  inv.revokedBy = actor.id;

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: companyId,
    actorId: actor.id,
    actorRole: actor.role,
    branchId: inv.branchIds[0] ?? null,
    action: 'INVITATION_REVOKED',
    jobId: null,
    beforeStage: null,
    afterStage: null,
    reason: `Revoked pending invitation for ${inv.email}`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return toPublicInvitation(inv);
}

export function acceptInvitationInDraft(
  draft: StoreState,
  input: {
    token: string;
    authenticatedUser?: StoredUser | null;
    email?: string;
    displayName?: string;
    username?: string;
    password?: string;
    devIdentityConfirmed?: boolean;
  },
): {
  company: Company | null;
  membership: CompanyMembership;
  user: StoredUser;
} {
  ensureArrays(draft);
  const tokenHash = sha256Hex(input.token.trim());
  const inv = draft.membershipInvitations.find((item) => item.tokenHash === tokenHash);
  if (!inv) {
    throw new HttpError(404, 'INVITATION_NOT_FOUND', 'Invitation link or token is invalid.');
  }
  if (inv.status === 'ACCEPTED') {
    throw new HttpError(409, 'INVITATION_ALREADY_ACCEPTED', 'This invitation has already been used.');
  }
  if (inv.status === 'REVOKED') {
    throw new HttpError(410, 'INVITATION_REVOKED', 'This invitation has been revoked by the workshop.');
  }
  if (inv.status === 'EXPIRED' || Date.parse(inv.expiresAt) <= Date.now()) {
    inv.status = 'EXPIRED';
    throw new HttpError(410, 'INVITATION_EXPIRED', 'This invitation has expired. Request a new invitation.');
  }

  const company = draft.companies.find((c) => c.id === inv.companyId) ?? null;
  if (company && company.status !== 'ACTIVE') {
    throw new HttpError(403, 'COMPANY_SUSPENDED', 'This workshop company is currently suspended.');
  }

  const expectedEmail = normalizeEmail(inv.email);
  let targetUser: StoredUser | undefined;

  if (input.authenticatedUser) {
    const authEmail = input.authenticatedUser.email
      ? normalizeEmail(input.authenticatedUser.email)
      : '';
    if (!authEmail || authEmail !== expectedEmail) {
      throw new HttpError(
        403,
        'INVITATION_EMAIL_MISMATCH',
        'This invitation was issued for a different email address than your signed-in account.',
      );
    }
    targetUser = draft.users.find((u) => u.id === input.authenticatedUser!.id && u.active);
    if (!targetUser) {
      throw new HttpError(401, 'USER_INACTIVE', 'Authenticated user account is inactive.');
    }
  } else {
    const suppliedEmail = input.email ? normalizeEmail(input.email) : '';
    if (!suppliedEmail || suppliedEmail !== expectedEmail) {
      throw new HttpError(
        403,
        'INVITATION_EMAIL_MISMATCH',
        'The email address does not match this invitation.',
      );
    }
    // Check if an account already exists for that email (cannot silently hijack existing account without signing in)
    const existingByEmail = draft.users.find(
      (u) => u.email && normalizeEmail(u.email) === expectedEmail,
    );
    if (existingByEmail) {
      throw new HttpError(
        409,
        'SIGN_IN_REQUIRED_TO_ACCEPT',
        'An account with this email already exists. Sign in first, then accept this invitation.',
      );
    }
    if (!input.displayName?.trim() || !input.username?.trim() || !input.password) {
      throw new HttpError(
        400,
        'ACCOUNT_DETAILS_REQUIRED',
        'Full name, username, and password (min 8 characters) are required to complete onboarding.',
      );
    }
    const cleanUsername = input.username.trim().toLowerCase();
    if (draft.users.some((u) => u.username.toLowerCase() === cleanUsername)) {
      throw new HttpError(409, 'USERNAME_EXISTS', `Username "${cleanUsername}" is already taken.`);
    }

    const { hash, salt } = hashPassword(input.password);
    targetUser = {
      id: `USR-${crypto.randomUUID().slice(0, 12).toUpperCase()}`,
      username: cleanUsername,
      displayName: input.displayName.trim(),
      role: inv.role,
      roles: normalizeRoleList(inv.role, inv.roles),
      allowedBranchIds: [...inv.branchIds],
      passwordHash: hash,
      salt,
      active: true,
      demo: false,
      tenantId: inv.companyId,
      ...(company ? { companyName: company.name } : {}),
      email: expectedEmail,
      emailVerified: Boolean(input.devIdentityConfirmed),
      authProvider: input.devIdentityConfirmed ? 'DEV_TEST_IDENTITY' : 'LOCAL_PASSWORD',
      platformAdmin: false,
      membershipVersion: 1,
    };
    draft.users.push(targetUser);
  }

  // Validate all invited branches still belong to inv.companyId
  const validBranches = inv.branchIds.filter((bid) =>
    draft.branches.some((b) => b.id === bid && b.tenantId === inv.companyId && b.active !== false),
  );
  if (validBranches.length === 0) {
    throw new HttpError(422, 'INVITATION_BRANCH_INVALID', 'The invited branches are no longer active.');
  }

  const now = new Date().toISOString();

  // Materialize legacy-derived memberships if existing user is gaining a second company membership
  if (input.authenticatedUser && !draft.companyMemberships.some((m) => m.userId === targetUser!.id)) {
    for (const m of resolveUserMemberships(targetUser, draft)) {
      draft.companyMemberships.push({
        ...m,
        isLegacyDerived: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: targetUser.id,
      });
    }
  }

  // Re-activate existing inactive membership in this company or create a brand-new one
  let membership = draft.companyMemberships.find(
    (m) => m.companyId === inv.companyId && m.userId === targetUser!.id,
  );
  if (membership) {
    membership.role = inv.role;
    membership.roles = normalizeRoleList(inv.role, inv.roles);
    membership.allowedBranchIds = validBranches;
    membership.status = 'ACTIVE';
    membership.membershipVersion = membership.membershipVersion + 1;
    membership.updatedAt = now;
    membership.updatedBy = inv.invitedBy;
  } else {
    membership = {
      id: `mem_${crypto.randomUUID().slice(0, 12)}`,
      companyId: inv.companyId,
      userId: targetUser.id,
      role: inv.role,
      roles: normalizeRoleList(inv.role, inv.roles),
      allowedBranchIds: validBranches,
      status: 'ACTIVE',
      membershipVersion: 1,
      isLegacyDerived: false,
      createdAt: now,
      updatedAt: now,
      updatedBy: inv.invitedBy,
    };
    draft.companyMemberships.push(membership);
  }

  inv.status = 'ACCEPTED';
  inv.acceptedAt = now;
  inv.acceptedByUserId = targetUser.id;

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: inv.companyId,
    actorId: targetUser.id,
    actorRole: membership.role,
    branchId: validBranches[0] ?? null,
    action: 'INVITATION_ACCEPTED',
    jobId: null,
    beforeStage: null,
    afterStage: null,
    reason: `Accepted invitation for ${expectedEmail} as ${normalizeRoleList(membership.role, membership.roles).join('/')}`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return { company, membership, user: targetUser };
}

function getOrMaterializeCompanyMembership(
  draft: StoreState,
  companyId: string,
  membershipId: string,
): { membership: CompanyMembership; user: StoredUser } {
  ensureArrays(draft);
  const direct = draft.companyMemberships.find(
    (m) => m.id === membershipId && m.companyId === companyId,
  );
  if (direct) {
    const user = draft.users.find((u) => u.id === direct.userId);
    if (!user) {
      throw new HttpError(404, 'MEMBERSHIP_NOT_FOUND', 'Employee membership not found in this company.');
    }
    return { membership: direct, user };
  }

  // Handle legacy-derived membership IDs (`mem_<companyId>_<userId>`)
  const prefix = `mem_${companyId}_`;
  if (membershipId.startsWith(prefix)) {
    const userId = membershipId.slice(prefix.length);
    const user = draft.users.find((u) => u.id === userId);
    if (user) {
      const derived = resolveUserMemberships(user, draft).find((m) => m.companyId === companyId);
      if (derived) {
        const now = new Date().toISOString();
        const persisted: CompanyMembership = {
          ...derived,
          isLegacyDerived: true,
          createdAt: now,
          updatedAt: now,
          updatedBy: user.id,
        };
        draft.companyMemberships.push(persisted);
        return { membership: persisted, user };
      }
    }
  }

  throw new HttpError(404, 'MEMBERSHIP_NOT_FOUND', 'Employee membership not found in this company.');
}

export function updateMembershipInDraft(
  draft: StoreState,
  companyId: string,
  actor: PublicUser,
  membershipId: string,
  input: { role: UserRole; roles?: UserRole[]; branchIds: string[]; reason?: string },
): { membership: CompanyMembership; userId: string } {
  const { membership, user } = getOrMaterializeCompanyMembership(draft, companyId, membershipId);
  const nextRoles = normalizeRoleList(input.role, input.roles);
  const prevRoles = normalizeRoleList(membership.role, membership.roles);

  const uniqueBranches = Array.from(new Set(input.branchIds.map((b) => b.trim()).filter(Boolean)));
  for (const bid of uniqueBranches) {
    const branch = draft.branches.find((b) => b.id === bid && b.active !== false);
    if (!branch || branch.tenantId !== companyId) {
      throw new HttpError(
        403,
        'FORBIDDEN_BRANCH',
        `Branch "${bid}" does not belong to your active company.`,
      );
    }
  }

  // Protect last active company ADMIN
  if (prevRoles.includes('ADMIN') && !nextRoles.includes('ADMIN') && membership.status === 'ACTIVE') {
    if (countActiveCompanyAdmins(draft, companyId) <= 1) {
      throw new HttpError(
        409,
        'LAST_ADMIN_PROTECTED',
        'A company must retain at least one active administrator.',
      );
    }
  }

  const now = new Date().toISOString();
  const prevBranches = [...membership.allowedBranchIds];
  membership.role = input.role;
  membership.roles = nextRoles;
  membership.allowedBranchIds = uniqueBranches;
  membership.membershipVersion = membership.membershipVersion + 1;
  membership.updatedAt = now;
  membership.updatedBy = actor.id;

  // Keep legacy user fields aligned only for users whose primary tenant is this company
  if (user.tenantId === companyId || !user.tenantId) {
    user.role = input.role;
    user.roles = nextRoles;
    user.allowedBranchIds = [...uniqueBranches];
    user.membershipVersion = membership.membershipVersion;
  }

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: companyId,
    actorId: actor.id,
    actorRole: actor.role,
    branchId: uniqueBranches[0] ?? null,
    action: 'MEMBERSHIP_UPDATED',
    jobId: null,
    beforeStage: `${prevRoles.join('/')} [${prevBranches.join(',')}]`,
    afterStage: `${nextRoles.join('/')} [${uniqueBranches.join(',')}]`,
    reason: input.reason?.trim() || `Updated roles/branches for ${user.displayName}`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return { membership: { ...membership }, userId: user.id };
}

export function setMembershipStatusInDraft(
  draft: StoreState,
  companyId: string,
  actor: PublicUser,
  membershipId: string,
  input: { status: MembershipStatus; reason: string },
): { membership: CompanyMembership; userId: string } {
  const { membership, user } = getOrMaterializeCompanyMembership(draft, companyId, membershipId);
  const prevStatus = membership.status;
  const roles = normalizeRoleList(membership.role, membership.roles);

  if (
    prevStatus === 'ACTIVE' &&
    input.status !== 'ACTIVE' &&
    roles.includes('ADMIN') &&
    countActiveCompanyAdmins(draft, companyId) <= 1
  ) {
    throw new HttpError(
      409,
      'LAST_ADMIN_PROTECTED',
      'Cannot deactivate or suspend the last active administrator of a company.',
    );
  }

  const now = new Date().toISOString();
  membership.status = input.status;
  membership.membershipVersion = membership.membershipVersion + 1;
  membership.updatedAt = now;
  membership.updatedBy = actor.id;

  if (user.tenantId === companyId || !user.tenantId) {
    user.membershipVersion = membership.membershipVersion;
  }

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: companyId,
    actorId: actor.id,
    actorRole: actor.role,
    branchId: membership.allowedBranchIds[0] ?? null,
    action: input.status === 'ACTIVE' ? 'MEMBERSHIP_REACTIVATED' : 'MEMBERSHIP_DEACTIVATED',
    jobId: null,
    beforeStage: prevStatus,
    afterStage: input.status,
    reason: `${input.status} membership for ${user.displayName}: ${input.reason.trim()}`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return { membership: { ...membership }, userId: user.id };
}

export function transferMembershipBranchesInDraft(
  draft: StoreState,
  companyId: string,
  actor: PublicUser,
  membershipId: string,
  input: { toBranchIds: string[]; reason: string; effectiveAt?: string },
): { membership: CompanyMembership; transferLog: BranchTransferLog; userId: string } {
  const { membership, user } = getOrMaterializeCompanyMembership(draft, companyId, membershipId);
  const fromBranchIds = [...membership.allowedBranchIds];
  const toBranchIds = Array.from(new Set(input.toBranchIds.map((b) => b.trim()).filter(Boolean)));

  for (const bid of toBranchIds) {
    const branch = draft.branches.find((b) => b.id === bid && b.active !== false);
    if (!branch || branch.tenantId !== companyId) {
      throw new HttpError(
        403,
        'FORBIDDEN_BRANCH',
        `Destination branch "${bid}" does not belong to your active company.`,
      );
    }
  }

  const now = new Date().toISOString();
  const effectiveAt = input.effectiveAt || now;
  const openJobsFlaggedForReview = draft.jobs.filter((j) => {
    const branch = draft.branches.find((b) => b.id === j.branchId);
    const jobTenant = j.tenantId ?? branch?.tenantId;
    return (
      jobTenant === companyId &&
      !TERMINAL_JOB_STAGES.has(j.stage) &&
      j.assignedTechnicianId === user.id &&
      !toBranchIds.includes(j.branchId)
    );
  }).length;

  membership.allowedBranchIds = toBranchIds;
  membership.membershipVersion = membership.membershipVersion + 1;
  membership.updatedAt = now;
  membership.updatedBy = actor.id;

  if (user.tenantId === companyId || !user.tenantId) {
    user.allowedBranchIds = [...toBranchIds];
    user.membershipVersion = membership.membershipVersion;
  }

  const transferLog: BranchTransferLog = {
    id: `trf_${crypto.randomUUID().slice(0, 12)}`,
    companyId,
    membershipId: membership.id,
    userId: user.id,
    userDisplayName: user.displayName,
    fromBranchIds,
    toBranchIds,
    reason: input.reason.trim(),
    approvedBy: actor.id,
    approvedByName: actor.displayName,
    effectiveAt,
    createdAt: now,
    openJobsFlaggedForReview,
  };
  draft.branchTransferLogs.push(transferLog);

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    tenantId: companyId,
    actorId: actor.id,
    actorRole: actor.role,
    branchId: toBranchIds[0] ?? null,
    action: 'BRANCH_TRANSFER',
    jobId: null,
    beforeStage: fromBranchIds.join(','),
    afterStage: toBranchIds.join(','),
    reason: `Transferred ${user.displayName} to branch(es) [${toBranchIds.join(', ')}]: ${input.reason.trim()}${
      openJobsFlaggedForReview > 0
        ? ` (${openJobsFlaggedForReview} open job(s) flagged for manager reassignment)`
        : ''
    }`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return { membership: { ...membership }, transferLog, userId: user.id };
}

export function listUserCompanySummaries(user: PublicUser, state: StoreState): UserCompanySummary[] {
  const memberships = resolveUserMemberships(user, state);
  return memberships.map((m) => {
    const company = (state.companies ?? []).find((c) => c.id === m.companyId);
    const branchFallback = state.branches.find((b) => b.tenantId === m.companyId);
    return {
      companyId: m.companyId,
      companyName:
        company?.name ??
        (m.companyId === state.tenantId ? 'Z Auto Workshop (Default)' : branchFallback?.name ?? m.companyId),
      membershipId: m.id,
      role: m.role,
      roles: normalizeRoleList(m.role, m.roles),
      allowedBranchIds: [...m.allowedBranchIds],
      status: m.status,
    };
  });
}

export function buildCompanyOverview(
  state: StoreState,
  companyId: string,
  config: AppConfig,
): CompanyOverviewResponse {
  const companyRec = (state.companies ?? []).find((c) => c.id === companyId);
  const branches = state.branches.filter((b) => b.tenantId === companyId);
  const memberByUserId = new Map<string, CompanyMembership>();

  // Explicit persisted memberships for this company
  for (const m of state.companyMemberships ?? []) {
    if (m.companyId === companyId) {
      memberByUserId.set(m.userId, m);
    }
  }
  // Legacy-derived memberships for users without explicit rows for this company
  for (const u of state.users) {
    if (memberByUserId.has(u.id)) continue;
    const derived = resolveUserMemberships(u, state).find((m) => m.companyId === companyId);
    if (derived) {
      memberByUserId.set(u.id, derived);
    }
  }

  const members: CompanyMemberSummary[] = [];
  for (const m of memberByUserId.values()) {
    const u = state.users.find((item) => item.id === m.userId);
    if (!u) continue;
    members.push({
      membershipId: m.id,
      userId: u.id,
      username: u.username,
      displayName: u.displayName,
      email: u.email ?? null,
      emailVerified: Boolean(u.emailVerified),
      role: m.role,
      roles: normalizeRoleList(m.role, m.roles),
      allowedBranchIds: [...m.allowedBranchIds],
      status: m.status,
      membershipVersion: m.membershipVersion,
      isLegacyDerived: m.isLegacyDerived,
      userActive: u.active,
      demo: u.demo,
      openAssignedJobCount: countOpenAssignedJobs(state, companyId, u.id),
      updatedAt: m.updatedAt ?? null,
    });
  }

  members.sort((a, b) => a.displayName.localeCompare(b.displayName));

  const invitations = (state.membershipInvitations ?? [])
    .filter((inv) => inv.companyId === companyId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toPublicInvitation);

  const transferLogs = (state.branchTransferLogs ?? [])
    .filter((t) => t.companyId === companyId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    company: companyRec
      ? {
          id: companyRec.id,
          name: companyRec.name,
          slug: companyRec.slug,
          countryCode: companyRec.countryCode,
          currencyCode: companyRec.currencyCode,
          timezone: companyRec.timezone,
          status: companyRec.status,
          standardPackVersion: companyRec.standardPackVersion,
          isLegacyRecord: false,
          createdAt: companyRec.createdAt,
        }
      : {
          id: companyId,
          name: companyId === state.tenantId ? 'Z Auto Workshop (Default)' : companyId,
          slug: companyId,
          countryCode: 'IN',
          currencyCode: 'INR',
          timezone: 'Asia/Kolkata',
          status: 'ACTIVE',
          standardPackVersion: 'legacy-baseline',
          isLegacyRecord: true,
          createdAt: null,
        },
    branches,
    members,
    invitations,
    transferLogs,
    authStatus: getAuthProviderStatus(config),
    configSummary: {
      publishedSetupCount: (state.workshopSetupSeries ?? []).filter(
        (s) => s.tenantId === companyId && s.status === 'ACTIVE' && Boolean(s.activePublishedVersionId),
      ).length,
      publishedMasterCount: (state.dropdownMasterSeries ?? []).filter(
        (m) => m.tenantId === companyId && m.status === 'ACTIVE' && Boolean(m.activePublishedVersionId),
      ).length,
      publishedBrandingCount: (state.brandingSeries ?? []).filter(
        (b) => b.tenantId === companyId && b.status === 'ACTIVE' && Boolean(b.activePublishedVersionId),
      ).length,
      publishedReportTemplateCount: (state.reportTemplateSeries ?? []).filter(
        (r) => r.tenantId === companyId && r.status === 'ACTIVE' && Boolean(r.activePublishedVersionId),
      ).length,
    },
  };
}

/**
 * Helper to revoke active sessions whenever membership role/branch/status changes.
 */
export async function revokeMemberSessions(
  sessions: SessionManager,
  userId: string,
  companyId: string,
): Promise<number> {
  return sessions.revokeAllSessionsForUser(userId, companyId);
}
