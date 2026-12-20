import crypto from 'node:crypto';
import type {
  EvidenceTemplate,
  PublicUser,
  WorkshopBackendChoiceEntity,
  WorkshopChoiceSourceType,
  WorkshopCustomFieldDef,
  WorkshopDropdownMasterItem,
  WorkshopDropdownMasterSeries,
  WorkshopDropdownMasterVersion,
  WorkshopFieldOption,
  WorkshopPinnedDropdownMaster,
  WorkshopSetupRuntimeSnapshot,
  WorkshopSetupScopeType,
} from '../shared/types.ts';
import type { StoreState } from './schema.ts';
import { userCanAccessBranch } from './auth.ts';
import { addAudit, HttpError } from './workflow.ts';

export const ALL_SERVICES_SCOPE = 'ALL';

export const WORKSHOP_SERVICE_TYPES: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: 'All services (default)' },
  { value: 'ROUTINE_SERVICE', label: 'Routine Service' },
  { value: 'GENERAL_INSPECTION', label: 'General Inspection' },
  { value: 'AC_SYSTEM_REPAIR', label: 'AC System Repair' },
  { value: 'BRAKE_SERVICING', label: 'Brake Servicing' },
  { value: 'WHEEL_ALIGNMENT', label: 'Wheel Alignment' },
  { value: 'ENGINE_DIAGNOSTIC', label: 'Engine Diagnostic' },
  { value: 'ELECTRICAL_REPAIR', label: 'Electrical Repair' },
  { value: 'OTHER', label: 'Other / General Service' },
];

export const VALID_SERVICE_TYPE_SET = new Set(WORKSHOP_SERVICE_TYPES.map((s) => s.value));

const UNSAFE_TEXT_PATTERNS: RegExp[] = [
  /<\s*script\b/i,
  /<\s*iframe\b/i,
  /<\s*img\b[^>]*onerror/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /\bon(?:error|load|click|mouseover|focus)\s*=/i,
  /<\s*\/?\s*(?:svg|object|embed|style|link|meta)\b/i,
  /data\s*:\s*text\/html/i,
];

export function hasUnsafeMarkup(input: string): boolean {
  return UNSAFE_TEXT_PATTERNS.some((re) => re.test(input));
}

export function sanitizeSetupText(input: string): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

export function slugifySetupId(raw: string, fallbackPrefix = 'field'): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  if (!cleaned || !/^[a-z0-9]/.test(cleaned)) {
    return `${fallbackPrefix}_${Date.now().toString(36)}`;
  }
  return cleaned;
}

export function assertSafeSetupText(value: string, fieldDesc: string): void {
  if (hasUnsafeMarkup(value)) {
    throw new HttpError(
      422,
      'UNSAFE_SETUP_TEXT',
      `${fieldDesc} contains disallowed HTML, script, or executable link content. Use plain text only.`,
    );
  }
}

export function assertCanManageMasterScope(
  authUser: PublicUser,
  scopeType: WorkshopSetupScopeType,
  branchId: string | null,
): void {
  if (authUser.role !== 'ADMIN' && authUser.role !== 'MANAGER') {
    throw new HttpError(
      403,
      'FORBIDDEN_ROLE',
      'Only workshop managers or administrators can manage Dropdown Master Lists.',
    );
  }
  if (scopeType === 'TENANT') {
    if (authUser.role !== 'ADMIN') {
      throw new HttpError(
        403,
        'FORBIDDEN_SCOPE',
        'Only an administrator can create or edit company-wide (tenant) dropdown master lists.',
      );
    }
    return;
  }
  if (!branchId || !userCanAccessBranch(authUser, branchId)) {
    throw new HttpError(
      403,
      'FORBIDDEN_BRANCH',
      `You are not authorized to manage dropdown master lists for branch "${branchId ?? ''}".`,
    );
  }
}

function resolveMasterCompanyId(
  state: StoreState,
  actorUser?: PublicUser | null,
  branchId?: string | null,
): string {
  if (actorUser?.tenantId) return actorUser.tenantId;
  if (branchId) {
    const branch = state.branches.find((b) => b.id === branchId);
    if (branch?.tenantId) return branch.tenantId;
  }
  return state.tenantId;
}

export function validateDropdownMasterBranch(
  state: StoreState,
  scopeType: WorkshopSetupScopeType,
  branchId: string | null | undefined,
  companyId?: string,
): string | null {
  if (scopeType === 'TENANT') return null;
  const trimmedBranch = (branchId ?? '').trim();
  if (!trimmedBranch) {
    throw new HttpError(422, 'BRANCH_REQUIRED', 'Branch must be selected for a branch-level dropdown master.');
  }
  const targetCompanyId = companyId ?? state.tenantId;
  const branchExists = state.branches.some((b) => b.id === trimmedBranch && b.tenantId === targetCompanyId);
  if (!branchExists) {
    throw new HttpError(404, 'BRANCH_NOT_FOUND', `Branch "${trimmedBranch}" was not found.`);
  }
  return trimmedBranch;
}

export function formatMasterDraftEtag(series: WorkshopDropdownMasterSeries): string {
  return `"master-draft-${series.id}-r${series.draftRevision}"`;
}

export function computeDropdownMasterSha256(payload: {
  masterId: string;
  machineKey: string;
  name: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  parentMasterId?: string | null;
  items: WorkshopDropdownMasterItem[];
}): string {
  const canonical = {
    masterId: payload.masterId,
    machineKey: payload.machineKey,
    name: payload.name,
    scopeType: payload.scopeType,
    branchId: payload.branchId,
    parentMasterId: payload.parentMasterId ?? null,
    items: [...payload.items]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
      .map((item) => ({
        id: item.id,
        label: item.label,
        tamilLabel: item.tamilLabel ?? null,
        active: item.active,
        sortOrder: item.sortOrder,
        parentOptionIds: item.parentOptionIds ? [...item.parentOptionIds].sort() : [],
      })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function validateDropdownMasterContent(
  state: StoreState,
  params: {
    masterId?: string;
    name: string;
    description?: string;
    scopeType: WorkshopSetupScopeType;
    branchId: string | null;
    parentMasterId?: string | null;
    items: WorkshopDropdownMasterItem[];
    enforcePublishRequirements?: boolean;
    companyId?: string;
  },
): {
  name: string;
  description?: string;
  parentMasterId: string | null;
  items: WorkshopDropdownMasterItem[];
} {
  const name = sanitizeSetupText(params.name);
  if (name.length < 2) {
    throw new HttpError(422, 'INVALID_MASTER_NAME', 'Master list name must be at least 2 characters.');
  }
  assertSafeSetupText(name, 'Master list name');

  const description = params.description ? sanitizeSetupText(params.description) : undefined;
  if (description) {
    assertSafeSetupText(description, `Description for "${name}"`);
  }

  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new HttpError(422, 'MASTER_ITEMS_REQUIRED', `Master list "${name}" must define at least one item.`);
  }

  const parentMasterId = params.parentMasterId?.trim() || null;
  let parentItemsSet: Set<string> | null = null;

  if (parentMasterId) {
    if (params.masterId && parentMasterId === params.masterId) {
      throw new HttpError(
        422,
        'INVALID_PARENT_MASTER',
        `Master list "${name}" cannot reference itself as its parent list.`,
      );
    }

    const targetCompanyId = params.companyId ?? resolveMasterCompanyId(state, null, params.branchId);
    const allSeries = state.dropdownMasterSeries ?? [];
    const parentSeries = allSeries.find(
      (m) => m.id === parentMasterId && m.tenantId === targetCompanyId && m.status === 'ACTIVE',
    );
    if (!parentSeries) {
      throw new HttpError(
        422,
        'PARENT_MASTER_NOT_FOUND',
        `Referenced parent master list "${parentMasterId}" was not found or is archived.`,
      );
    }

    if (params.scopeType === 'TENANT' && parentSeries.scopeType === 'BRANCH') {
      throw new HttpError(
        422,
        'SCOPE_BOUNDARY_VIOLATION',
        `Company-wide master list "${name}" cannot depend on branch-scoped master list "${parentSeries.name}".`,
      );
    }
    if (
      params.scopeType === 'BRANCH' &&
      parentSeries.scopeType === 'BRANCH' &&
      parentSeries.branchId !== params.branchId
    ) {
      throw new HttpError(
        422,
        'SCOPE_BOUNDARY_VIOLATION',
        `Branch master list "${name}" cannot reference a master list owned by another branch ("${parentSeries.branchId}").`,
      );
    }

    // Cycle check across parentMasterId chain
    const visited = new Set<string>(params.masterId ? [params.masterId] : []);
    let cursor: WorkshopDropdownMasterSeries | undefined = parentSeries;
    while (cursor) {
      if (visited.has(cursor.id)) {
        throw new HttpError(
          422,
          'DROPDOWN_MASTER_CYCLE',
          `Circular parent master dependency detected involving "${cursor.name}".`,
        );
      }
      visited.add(cursor.id);
      const nextId: string | null = cursor.draft?.parentMasterId ?? cursor.parentMasterId ?? null;
      cursor = nextId ? allSeries.find((s) => s.id === nextId && s.tenantId === targetCompanyId) : undefined;
    }

    const parentVer = parentSeries.activePublishedVersionId
      ? (state.dropdownMasterVersions ?? []).find((v) => v.id === parentSeries.activePublishedVersionId) ?? null
      : null;

    if (params.enforcePublishRequirements && !parentVer) {
      throw new HttpError(
        422,
        'PARENT_MASTER_NOT_PUBLISHED',
        `Parent master list "${parentSeries.name}" must be published before publishing child list "${name}".`,
      );
    }

    const parentItemsSource = parentVer?.items ?? parentSeries.draft?.items ?? [];
    parentItemsSet = new Set(parentItemsSource.map((pi) => pi.id.trim().toLowerCase()));
  }

  const seenIds = new Set<string>();
  const normalizedItems: WorkshopDropdownMasterItem[] = params.items.map((raw, idx) => {
    const id = raw.id.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id)) {
      throw new HttpError(422, 'INVALID_MASTER_ITEM_ID', `Master item ID "${raw.id}" must be an alphanumeric slug.`);
    }
    if (seenIds.has(id)) {
      throw new HttpError(422, 'DUPLICATE_MASTER_ITEM_ID', `Duplicate item ID "${id}" in master list "${name}".`);
    }
    seenIds.add(id);

    const label = sanitizeSetupText(raw.label);
    if (!label) {
      throw new HttpError(422, 'INVALID_MASTER_ITEM_LABEL', `Item "${id}" in "${name}" requires a non-empty label.`);
    }
    assertSafeSetupText(label, `Label for item "${id}" in "${name}"`);

    const tamilLabel = raw.tamilLabel ? sanitizeSetupText(raw.tamilLabel) : undefined;
    if (tamilLabel) {
      assertSafeSetupText(tamilLabel, `Tamil label for item "${id}" in "${name}"`);
    }

    const parentOptionIds = Array.from(
      new Set(
        (raw.parentOptionIds ?? [])
          .map((pid) => pid.trim().toLowerCase())
          .filter((pid) => pid.length > 0),
      ),
    );

    if (parentMasterId && parentItemsSet && parentOptionIds.length > 0) {
      const unknownParents = parentOptionIds.filter((pid) => !parentItemsSet!.has(pid));
      if (unknownParents.length > 0) {
        throw new HttpError(
          422,
          'INVALID_PARENT_OPTION_MAPPING',
          `Item "${label}" references unknown parent option ID(s): ${unknownParents.join(', ')}.`,
        );
      }
    }

    return {
      id,
      label,
      ...(tamilLabel ? { tamilLabel } : {}),
      active: raw.active !== false,
      sortOrder: Number.isFinite(raw.sortOrder) ? Math.max(0, Math.round(raw.sortOrder)) : idx,
      ...(parentOptionIds.length > 0 ? { parentOptionIds } : {}),
    };
  });

  if (params.enforcePublishRequirements && !normalizedItems.some((item) => item.active)) {
    throw new HttpError(
      422,
      'NO_ACTIVE_MASTER_ITEMS',
      `Master list "${name}" must have at least one active option before publishing.`,
    );
  }

  return {
    name,
    ...(description ? { description } : {}),
    parentMasterId,
    items: normalizedItems.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label)),
  };
}

export function createDropdownMasterSeries(
  draft: StoreState,
  authUser: PublicUser,
  input: {
    name: string;
    description?: string;
    scopeType: WorkshopSetupScopeType;
    branchId?: string | null;
    parentMasterId?: string | null;
    items: WorkshopDropdownMasterItem[];
  },
): WorkshopDropdownMasterSeries {
  const companyId = resolveMasterCompanyId(draft, authUser, input.branchId);
  const normalizedBranchId = validateDropdownMasterBranch(draft, input.scopeType, input.branchId ?? null, companyId);
  assertCanManageMasterScope(authUser, input.scopeType, normalizedBranchId);

  const validated = validateDropdownMasterContent(draft, {
    name: input.name,
    description: input.description,
    scopeType: input.scopeType,
    branchId: normalizedBranchId,
    parentMasterId: input.parentMasterId ?? null,
    items: input.items,
    enforcePublishRequirements: false,
    companyId,
  });

  if (!Array.isArray(draft.dropdownMasterSeries)) {
    draft.dropdownMasterSeries = [];
  }

  const baseKey = slugifySetupId(validated.name, 'master');
  let machineKey = baseKey;
  let suffix = 2;
  const existingKeys = new Set(
    draft.dropdownMasterSeries
      .filter((m) => m.tenantId === companyId)
      .map((m) => m.machineKey.toLowerCase()),
  );
  while (existingKeys.has(machineKey.toLowerCase())) {
    machineKey = `${baseKey}_${suffix}`;
    suffix += 1;
  }

  const now = new Date().toISOString();
  const series: WorkshopDropdownMasterSeries = {
    id: crypto.randomUUID(),
    tenantId: companyId,
    machineKey,
    scopeType: input.scopeType,
    branchId: normalizedBranchId,
    name: validated.name,
    ...(validated.description ? { description: validated.description } : {}),
    parentMasterId: validated.parentMasterId,
    activePublishedVersionId: null,
    draftRevision: 1,
    draft: {
      name: validated.name,
      ...(validated.description ? { description: validated.description } : {}),
      scopeType: input.scopeType,
      branchId: normalizedBranchId,
      parentMasterId: validated.parentMasterId,
      items: validated.items,
      updatedAt: now,
      updatedBy: authUser.id,
    },
    status: 'ACTIVE',
    createdAt: now,
    createdBy: authUser.id,
    updatedAt: now,
    updatedBy: authUser.id,
  };

  draft.dropdownMasterSeries.push(series);
  addAudit(draft, authUser, {
    branchId: normalizedBranchId,
    action: 'DROPDOWN_MASTER_CREATED',
    reason: `Created dropdown master draft "${series.name}" (${series.scopeType}${series.branchId ? `:${series.branchId}` : ''}) with ${validated.items.length} item(s)`,
  });

  return series;
}

export function saveDropdownMasterDraft(
  draft: StoreState,
  authUser: PublicUser,
  masterId: string,
  input: {
    expectedDraftRevision: number;
    name: string;
    description?: string;
    scopeType: WorkshopSetupScopeType;
    branchId?: string | null;
    parentMasterId?: string | null;
    items: WorkshopDropdownMasterItem[];
    changeSummary?: string;
  },
  ifMatchHeader?: string,
): WorkshopDropdownMasterSeries {
  const companyId = resolveMasterCompanyId(draft, authUser, input.branchId);
  const series = (draft.dropdownMasterSeries ?? []).find((m) => m.id === masterId && m.tenantId === companyId);
  if (!series) {
    throw new HttpError(404, 'NOT_FOUND', 'Dropdown master list not found.');
  }
  assertCanManageMasterScope(authUser, series.scopeType, series.branchId);
  if (series.status !== 'ACTIVE') {
    throw new HttpError(409, 'MASTER_ARCHIVED', 'Archived dropdown master lists cannot be edited.');
  }

  if (ifMatchHeader && ifMatchHeader.trim()) {
    const expected = formatMasterDraftEtag(series);
    if (ifMatchHeader.trim() !== expected) {
      throw new HttpError(
        412,
        'DRAFT_REVISION_CONFLICT',
        `ETag mismatch (If-Match ${ifMatchHeader.trim()} does not match current ${expected}). Reload before saving.`,
        { expectedEtag: ifMatchHeader.trim(), currentEtag: expected, actualDraftRevision: series.draftRevision },
      );
    }
  }

  if (series.draftRevision !== input.expectedDraftRevision) {
    throw new HttpError(
      409,
      'DRAFT_REVISION_CONFLICT',
      `This master list draft was updated elsewhere (expected rev ${input.expectedDraftRevision}, current rev ${series.draftRevision}). Reload before saving.`,
      { expected: input.expectedDraftRevision, actual: series.draftRevision },
    );
  }

  const normalizedBranchId = validateDropdownMasterBranch(draft, input.scopeType, input.branchId ?? null, companyId);
  assertCanManageMasterScope(authUser, input.scopeType, normalizedBranchId);

  if (
    series.activePublishedVersionId &&
    (input.scopeType !== series.scopeType || normalizedBranchId !== series.branchId)
  ) {
    throw new HttpError(
      422,
      'SCOPE_LOCKED_AFTER_PUBLISH',
      'Scope and branch of a dropdown master list cannot be changed after publishing.',
    );
  }

  const validated = validateDropdownMasterContent(draft, {
    masterId: series.id,
    name: input.name,
    description: input.description,
    scopeType: input.scopeType,
    branchId: normalizedBranchId,
    parentMasterId: input.parentMasterId ?? null,
    items: input.items,
    enforcePublishRequirements: false,
    companyId,
  });

  if (input.changeSummary) {
    assertSafeSetupText(input.changeSummary, 'Change summary');
  }

  const now = new Date().toISOString();
  series.name = validated.name;
  if (validated.description) {
    series.description = validated.description;
  } else {
    delete series.description;
  }
  series.scopeType = input.scopeType;
  series.branchId = normalizedBranchId;
  series.parentMasterId = validated.parentMasterId;
  series.draftRevision += 1;
  series.draft = {
    name: validated.name,
    ...(validated.description ? { description: validated.description } : {}),
    scopeType: input.scopeType,
    branchId: normalizedBranchId,
    parentMasterId: validated.parentMasterId,
    items: validated.items,
    ...(input.changeSummary !== undefined ? { changeSummary: sanitizeSetupText(input.changeSummary) } : {}),
    updatedAt: now,
    updatedBy: authUser.id,
  };
  series.updatedAt = now;
  series.updatedBy = authUser.id;

  return series;
}

export function discardDropdownMasterDraft(
  draft: StoreState,
  authUser: PublicUser,
  masterId: string,
): { deletedSeries: boolean; series: WorkshopDropdownMasterSeries | null } {
  const companyId = resolveMasterCompanyId(draft, authUser, null);
  const idx = (draft.dropdownMasterSeries ?? []).findIndex((m) => m.id === masterId && m.tenantId === companyId);
  if (idx === -1) {
    throw new HttpError(404, 'NOT_FOUND', 'Dropdown master list not found.');
  }
  const series = draft.dropdownMasterSeries[idx];
  assertCanManageMasterScope(authUser, series.scopeType, series.branchId);

  if (!series.activePublishedVersionId) {
    draft.dropdownMasterSeries.splice(idx, 1);
    addAudit(draft, authUser, {
      branchId: series.branchId,
      action: 'DROPDOWN_MASTER_DRAFT_DISCARDED',
      reason: `Discarded unpublished dropdown master draft "${series.name}"`,
    });
    return { deletedSeries: true, series: null };
  }

  series.draft = null;
  series.draftRevision += 1;
  series.updatedAt = new Date().toISOString();
  series.updatedBy = authUser.id;

  addAudit(draft, authUser, {
    branchId: series.branchId,
    action: 'DROPDOWN_MASTER_DRAFT_DISCARDED',
    reason: `Discarded draft edits on dropdown master "${series.name}"`,
  });
  return { deletedSeries: false, series };
}

export function publishDropdownMaster(
  draft: StoreState,
  authUser: PublicUser,
  masterId: string,
  input: {
    expectedDraftRevision: number;
    changeSummary?: string;
  },
  ifMatchHeader?: string,
): { series: WorkshopDropdownMasterSeries; version: WorkshopDropdownMasterVersion } {
  const companyId = resolveMasterCompanyId(draft, authUser, null);
  const series = (draft.dropdownMasterSeries ?? []).find((m) => m.id === masterId && m.tenantId === companyId);
  if (!series) {
    throw new HttpError(404, 'NOT_FOUND', 'Dropdown master list not found.');
  }
  assertCanManageMasterScope(authUser, series.scopeType, series.branchId);
  if (series.status !== 'ACTIVE') {
    throw new HttpError(409, 'MASTER_ARCHIVED', 'Cannot publish an archived dropdown master list.');
  }
  if (!series.draft) {
    throw new HttpError(409, 'NO_DRAFT', 'No unpublished draft changes to publish.');
  }
  if (ifMatchHeader && ifMatchHeader.trim()) {
    const expected = formatMasterDraftEtag(series);
    if (ifMatchHeader.trim() !== expected) {
      throw new HttpError(
        412,
        'DRAFT_REVISION_CONFLICT',
        `ETag mismatch (If-Match ${ifMatchHeader.trim()} does not match current ${expected}). Reload before publishing.`,
        { expectedEtag: ifMatchHeader.trim(), currentEtag: expected, actualDraftRevision: series.draftRevision },
      );
    }
  }
  if (series.draftRevision !== input.expectedDraftRevision) {
    throw new HttpError(
      409,
      'DRAFT_REVISION_CONFLICT',
      `Master list draft changed before publishing (expected rev ${input.expectedDraftRevision}, current rev ${series.draftRevision}). Reload before publishing.`,
      { expected: input.expectedDraftRevision, actual: series.draftRevision },
    );
  }

  assertCanManageMasterScope(authUser, series.draft.scopeType, series.draft.branchId);

  const validated = validateDropdownMasterContent(draft, {
    masterId: series.id,
    name: series.draft.name,
    description: series.draft.description,
    scopeType: series.draft.scopeType,
    branchId: series.draft.branchId,
    parentMasterId: series.draft.parentMasterId ?? null,
    items: series.draft.items,
    enforcePublishRequirements: true,
    companyId,
  });

  if (input.changeSummary) {
    assertSafeSetupText(input.changeSummary, 'Publish change summary');
  }

  if (!Array.isArray(draft.dropdownMasterVersions)) {
    draft.dropdownMasterVersions = [];
  }
  const existingVersions = draft.dropdownMasterVersions.filter((v) => v.masterId === series.id);
  const nextVersionNumber = existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;

  const summaryText =
    sanitizeSetupText(input.changeSummary ?? '') ||
    sanitizeSetupText(series.draft.changeSummary ?? '') ||
    `Published dropdown master v${nextVersionNumber} (${validated.items.filter((i) => i.active).length} active items)`;

  const sha256 = computeDropdownMasterSha256({
    masterId: series.id,
    machineKey: series.machineKey,
    name: validated.name,
    scopeType: series.draft.scopeType,
    branchId: series.draft.branchId,
    parentMasterId: validated.parentMasterId,
    items: validated.items,
  });

  const now = new Date().toISOString();
  const version: WorkshopDropdownMasterVersion = {
    id: crypto.randomUUID(),
    masterId: series.id,
    versionNumber: nextVersionNumber,
    tenantId: companyId,
    machineKey: series.machineKey,
    scopeType: series.draft.scopeType,
    branchId: series.draft.branchId,
    name: validated.name,
    ...(validated.description ? { description: validated.description } : {}),
    parentMasterId: validated.parentMasterId,
    items: validated.items,
    sha256,
    status: 'PUBLISHED',
    changeSummary: summaryText,
    publishedAt: now,
    publishedBy: authUser.id,
    restoredFromVersionId: null,
  };

  draft.dropdownMasterVersions.push(version);
  series.name = version.name;
  if (version.description) {
    series.description = version.description;
  } else {
    delete series.description;
  }
  series.scopeType = version.scopeType;
  series.branchId = version.branchId;
  series.parentMasterId = version.parentMasterId ?? null;
  series.activePublishedVersionId = version.id;
  series.draft = null;
  series.draftRevision += 1;
  series.updatedAt = now;
  series.updatedBy = authUser.id;

  addAudit(draft, authUser, {
    branchId: version.branchId,
    action: 'DROPDOWN_MASTER_PUBLISHED',
    reason: `Published dropdown master "${version.name}" v${version.versionNumber} (${version.items.filter((i) => i.active).length}/${version.items.length} active, sha256:${version.sha256.slice(0, 12)})`,
  });

  return { series, version };
}

export function revertDropdownMaster(
  draft: StoreState,
  authUser: PublicUser,
  masterId: string,
  input: {
    versionId: string;
    changeSummary?: string;
  },
): { series: WorkshopDropdownMasterSeries; version: WorkshopDropdownMasterVersion } {
  const companyId = resolveMasterCompanyId(draft, authUser, null);
  const series = (draft.dropdownMasterSeries ?? []).find((m) => m.id === masterId && m.tenantId === companyId);
  if (!series) {
    throw new HttpError(404, 'NOT_FOUND', 'Dropdown master list not found.');
  }
  assertCanManageMasterScope(authUser, series.scopeType, series.branchId);
  if (series.status !== 'ACTIVE') {
    throw new HttpError(409, 'MASTER_ARCHIVED', 'Cannot restore versions on an archived dropdown master list.');
  }

  const targetVersion = (draft.dropdownMasterVersions ?? []).find(
    (v) => v.id === input.versionId && v.masterId === series.id,
  );
  if (!targetVersion) {
    throw new HttpError(404, 'VERSION_NOT_FOUND', 'Selected dropdown master version was not found.');
  }

  const validated = validateDropdownMasterContent(draft, {
    masterId: series.id,
    name: targetVersion.name,
    description: targetVersion.description,
    scopeType: series.scopeType,
    branchId: series.branchId,
    parentMasterId: targetVersion.parentMasterId ?? null,
    items: structuredClone(targetVersion.items),
    enforcePublishRequirements: true,
    companyId,
  });

  if (input.changeSummary) {
    assertSafeSetupText(input.changeSummary, 'Restore change summary');
  }

  const existingVersions = (draft.dropdownMasterVersions ?? []).filter((v) => v.masterId === series.id);
  const nextVersionNumber = existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;
  const summaryText =
    sanitizeSetupText(input.changeSummary ?? '') ||
    `Restored dropdown master items from v${targetVersion.versionNumber} for future setups and new bookings`;

  const sha256 = computeDropdownMasterSha256({
    masterId: series.id,
    machineKey: series.machineKey,
    name: validated.name,
    scopeType: series.scopeType,
    branchId: series.branchId,
    parentMasterId: validated.parentMasterId,
    items: validated.items,
  });

  const now = new Date().toISOString();
  const restoredVersion: WorkshopDropdownMasterVersion = {
    id: crypto.randomUUID(),
    masterId: series.id,
    versionNumber: nextVersionNumber,
    tenantId: companyId,
    machineKey: series.machineKey,
    scopeType: series.scopeType,
    branchId: series.branchId,
    name: validated.name,
    ...(validated.description ? { description: validated.description } : {}),
    parentMasterId: validated.parentMasterId,
    items: validated.items,
    sha256,
    status: 'PUBLISHED',
    changeSummary: summaryText,
    publishedAt: now,
    publishedBy: authUser.id,
    restoredFromVersionId: targetVersion.id,
  };

  draft.dropdownMasterVersions.push(restoredVersion);
  series.name = restoredVersion.name;
  series.parentMasterId = restoredVersion.parentMasterId ?? null;
  series.activePublishedVersionId = restoredVersion.id;
  series.draft = null;
  series.draftRevision += 1;
  series.updatedAt = now;
  series.updatedBy = authUser.id;

  addAudit(draft, authUser, {
    branchId: series.branchId,
    action: 'DROPDOWN_MASTER_REVERTED',
    reason: `Published dropdown master "${series.name}" v${restoredVersion.versionNumber} restored from v${targetVersion.versionNumber}`,
  });

  return { series, version: restoredVersion };
}

export function archiveDropdownMaster(
  draft: StoreState,
  authUser: PublicUser,
  masterId: string,
): WorkshopDropdownMasterSeries {
  const companyId = resolveMasterCompanyId(draft, authUser, null);
  const series = (draft.dropdownMasterSeries ?? []).find((m) => m.id === masterId && m.tenantId === companyId);
  if (!series) {
    throw new HttpError(404, 'NOT_FOUND', 'Dropdown master list not found.');
  }
  assertCanManageMasterScope(authUser, series.scopeType, series.branchId);

  series.status = 'ARCHIVED';
  series.draft = null;
  series.updatedAt = new Date().toISOString();
  series.updatedBy = authUser.id;

  addAudit(draft, authUser, {
    branchId: series.branchId,
    action: 'DROPDOWN_MASTER_ARCHIVED',
    reason: `Archived dropdown master "${series.name}" (historical pinned snapshots preserved on existing bookings & jobs)`,
  });

  return series;
}

export function collectReferencedMasterIds(fields: WorkshopCustomFieldDef[]): string[] {
  const ids = new Set<string>();
  for (const field of fields) {
    if (!field.active || field.type !== 'SINGLE_CHOICE') continue;
    if ((field.choiceSource === 'MASTER_DATA' || field.choiceSource === 'DEPENDENT') && field.masterId) {
      ids.add(field.masterId.trim());
    }
  }
  return Array.from(ids).sort();
}

export function resolveCurrentPublishedMasters(
  state: StoreState,
  masterIds: string[],
  companyId?: string,
): WorkshopPinnedDropdownMaster[] {
  const targetCompanyId = companyId ?? state.tenantId;
  if (masterIds.length === 0) return [];
  const seriesById = new Map((state.dropdownMasterSeries ?? []).map((s) => [s.id, s]));
  const versionsById = new Map((state.dropdownMasterVersions ?? []).map((v) => [v.id, v]));

  const collectedIds = new Set<string>();
  const queue = [...masterIds];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (!id || collectedIds.has(id)) continue;
    collectedIds.add(id);
    const series = seriesById.get(id);
    const activeVer = series?.activePublishedVersionId ? versionsById.get(series.activePublishedVersionId) : null;
    const parentId = activeVer?.parentMasterId ?? series?.parentMasterId ?? null;
    if (parentId && !collectedIds.has(parentId)) {
      queue.push(parentId);
    }
  }

  const pinned: WorkshopPinnedDropdownMaster[] = [];
  for (const id of Array.from(collectedIds).sort()) {
    const series = seriesById.get(id);
    if (!series || series.tenantId !== targetCompanyId || series.status !== 'ACTIVE' || !series.activePublishedVersionId) {
      continue;
    }
    const ver = versionsById.get(series.activePublishedVersionId);
    if (!ver || ver.status !== 'PUBLISHED') continue;
    pinned.push({
      masterId: ver.masterId,
      masterVersionId: ver.id,
      versionNumber: ver.versionNumber,
      name: ver.name,
      machineKey: ver.machineKey,
      ...(ver.parentMasterId ? { parentMasterId: ver.parentMasterId } : {}),
      sha256: ver.sha256,
      items: structuredClone(ver.items),
    });
  }
  return pinned;
}

function getLatestRepairTemplates(state: StoreState): EvidenceTemplate[] {
  const byType = new Map<string, EvidenceTemplate>();
  for (const tpl of state.evidenceTemplates ?? []) {
    const existing = byType.get(tpl.repairType);
    if (!existing || tpl.version > existing.version) {
      byType.set(tpl.repairType, tpl);
    }
  }
  return Array.from(byType.values()).sort((a, b) => a.name.localeCompare(b.name));
}

const SERVICE_TYPE_TO_REPAIR_TYPES: Record<string, string[]> = {
  ROUTINE_SERVICE: ['OIL_FILTER_REPLACEMENT', 'ENGINE_OIL_REPLACEMENT', 'GENERAL_INSPECTION'],
  GENERAL_INSPECTION: ['GENERAL_INSPECTION'],
  AC_SYSTEM_REPAIR: ['AC_SYSTEM_REPAIR'],
  BRAKE_SERVICING: ['BRAKE_SERVICING'],
  WHEEL_ALIGNMENT: ['WHEEL_ALIGNMENT'],
  ENGINE_DIAGNOSTIC: ['ENGINE_OIL_REPLACEMENT', 'OIL_FILTER_REPLACEMENT', 'GENERAL_INSPECTION'],
  ELECTRICAL_REPAIR: ['ELECTRICAL_REPAIR', 'BATTERY_REPLACEMENT'],
};

function resolveCanonicalBackendOptions(params: {
  state: StoreState;
  actorUser: PublicUser;
  branchId: string;
  entity: WorkshopBackendChoiceEntity;
  parentValue?: string | null;
}): WorkshopFieldOption[] {
  const { state, actorUser, branchId, entity, parentValue } = params;

  if (!userCanAccessBranch(actorUser, branchId)) {
    throw new HttpError(
      403,
      'FORBIDDEN_BRANCH',
      `You are not authorized to access choices for branch "${branchId}".`,
    );
  }

  const trimmedParent = parentValue?.trim() || '';

  const companyId = resolveMasterCompanyId(state, actorUser, branchId);
  if (entity === 'ACCESSIBLE_BRANCHES') {
    return (state.branches ?? [])
      .filter((b) => b.tenantId === companyId && userCanAccessBranch(actorUser, b.id))
      .map((b, idx) => ({ id: b.id, label: b.name, active: true, sortOrder: idx }));
  }

  if (entity === 'SERVICE_TYPES') {
    return WORKSHOP_SERVICE_TYPES.filter((s) => s.value !== ALL_SERVICES_SCOPE).map((s, idx) => ({
      id: s.value,
      label: s.label,
      active: true,
      sortOrder: idx,
    }));
  }

  if (entity === 'REPAIR_TEMPLATES') {
    let templates = getLatestRepairTemplates(state);
    if (trimmedParent) {
      const upperParent = trimmedParent.toUpperCase();
      const mapped = SERVICE_TYPE_TO_REPAIR_TYPES[upperParent];
      if (mapped && mapped.length > 0) {
        const filtered = templates.filter((t) => mapped.includes(t.repairType));
        if (filtered.length > 0) {
          templates = filtered;
        }
      }
    }
    return templates.map((t, idx) => ({
      id: t.repairType,
      label: t.name,
      active: true,
      sortOrder: idx,
    }));
  }

  if (entity === 'BRANCH_TECHNICIANS') {
    let targetBranch = branchId;
    if (trimmedParent && state.branches.some((b) => b.id === trimmedParent && b.tenantId === companyId)) {
      if (!userCanAccessBranch(actorUser, trimmedParent)) {
        throw new HttpError(
          403,
          'FORBIDDEN_BRANCH',
          `You are not authorized to access technicians in branch "${trimmedParent}".`,
        );
      }
      targetBranch = trimmedParent;
    }
    return (state.users ?? [])
      .filter(
        (u) =>
          u.active &&
          u.role === 'TECHNICIAN' &&
          (!u.tenantId || u.tenantId === companyId) &&
          u.allowedBranchIds.includes(targetBranch),
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((u, idx) => ({
        id: u.id,
        label: u.displayName,
        active: true,
        sortOrder: idx,
      }));
  }

  if (entity === 'BRANCH_INVENTORY_SKUS') {
    let targetBranch = branchId;
    let templateSkuFilter: string | null = null;
    if (trimmedParent) {
      if (state.branches.some((b) => b.id === trimmedParent && b.tenantId === companyId)) {
        if (!userCanAccessBranch(actorUser, trimmedParent)) {
          throw new HttpError(
            403,
            'FORBIDDEN_BRANCH',
            `You are not authorized to access inventory in branch "${trimmedParent}".`,
          );
        }
        targetBranch = trimmedParent;
      } else {
        const matchedTpl = getLatestRepairTemplates(state).find(
          (t) => t.repairType.toUpperCase() === trimmedParent.toUpperCase(),
        );
        if (matchedTpl?.defaultDemoSku) {
          templateSkuFilter = matchedTpl.defaultDemoSku;
        }
      }
    }

    let items = (state.inventory ?? []).filter((item) => item.branchId === targetBranch);
    if (templateSkuFilter) {
      const exact = items.filter((i) => i.sku === templateSkuFilter);
      if (exact.length > 0) {
        items = exact;
      }
    }
    return items
      .slice()
      .sort((a, b) => a.sku.localeCompare(b.sku))
      .map((item, idx) => ({
        id: item.sku,
        label: `${item.sku} — ${item.description}`,
        active: true,
        sortOrder: idx,
      }));
  }

  return [];
}

export interface ResolveFieldChoicesResult {
  fieldId: string;
  choiceSource: WorkshopChoiceSourceType;
  options: WorkshopFieldOption[];
  masterId: string | null;
  masterVersionId: string | null;
  masterVersionNumber: number | null;
  parentFieldId: string | null;
  parentRequired: boolean;
  backendEntitySource: WorkshopBackendChoiceEntity | null;
}

export function resolveFieldChoices(params: {
  state: StoreState;
  actorUser: PublicUser;
  branchId: string;
  field: WorkshopCustomFieldDef;
  snapshot?: WorkshopSetupRuntimeSnapshot | null;
  parentValue?: string | null;
  includeInactive?: boolean;
  allowLiveMasterFallback?: boolean;
}): ResolveFieldChoicesResult {
  const {
    state,
    actorUser,
    branchId,
    field,
    snapshot,
    parentValue,
    includeInactive = false,
    allowLiveMasterFallback = false,
  } = params;

  const choiceSource: WorkshopChoiceSourceType = field.choiceSource ?? 'STATIC';
  const parentFieldId = field.parentFieldId?.trim() || null;
  const trimmedParent = parentValue?.trim() || '';
  const needsParent = choiceSource === 'DEPENDENT' || Boolean(parentFieldId);

  const findMasterSource = (): {
    masterId: string;
    masterVersionId: string;
    versionNumber: number;
    items: WorkshopFieldOption[];
  } | null => {
    const mid = field.masterId?.trim();
    if (!mid) return null;

    // 1. Pinned snapshot from booking/job manifest or effective snapshot takes strict precedence
    const pinned = snapshot?.pinnedDropdownMasters?.find((m) => m.masterId === mid);
    if (pinned) {
      return {
        masterId: pinned.masterId,
        masterVersionId: pinned.masterVersionId,
        versionNumber: pinned.versionNumber,
        items: pinned.items,
      };
    }

    // 2. Specific version pinned on the field definition itself
    if (field.masterVersionId) {
      const exactVer = (state.dropdownMasterVersions ?? []).find((v) => v.id === field.masterVersionId);
      if (exactVer) {
        return {
          masterId: exactVer.masterId,
          masterVersionId: exactVer.id,
          versionNumber: exactVer.versionNumber,
          items: exactVer.items,
        };
      }
    }

    // 3. Setup preview / live resolution fallback
    if (allowLiveMasterFallback || !snapshot) {
      const companyId = resolveMasterCompanyId(state, actorUser, branchId);
      const series = (state.dropdownMasterSeries ?? []).find(
        (s) => s.id === mid && s.tenantId === companyId && s.status === 'ACTIVE',
      );
      if (series?.activePublishedVersionId) {
        const ver = (state.dropdownMasterVersions ?? []).find((v) => v.id === series.activePublishedVersionId);
        if (ver) {
          return {
            masterId: ver.masterId,
            masterVersionId: ver.id,
            versionNumber: ver.versionNumber,
            items: ver.items,
          };
        }
      }
      if (series?.draft && allowLiveMasterFallback) {
        return {
          masterId: series.id,
          masterVersionId: 'draft',
          versionNumber: 0,
          items: series.draft.items,
        };
      }
    }

    return null;
  };

  if (choiceSource === 'BACKEND_ENTITY') {
    if (!field.backendEntitySource) {
      return {
        fieldId: field.id,
        choiceSource,
        options: [],
        masterId: null,
        masterVersionId: null,
        masterVersionNumber: null,
        parentFieldId,
        parentRequired: false,
        backendEntitySource: null,
      };
    }
    const options = resolveCanonicalBackendOptions({
      state,
      actorUser,
      branchId,
      entity: field.backendEntitySource,
      parentValue: parentFieldId ? trimmedParent : undefined,
    });
    return {
      fieldId: field.id,
      choiceSource,
      options,
      masterId: null,
      masterVersionId: null,
      masterVersionNumber: null,
      parentFieldId,
      parentRequired: Boolean(parentFieldId && !trimmedParent),
      backendEntitySource: field.backendEntitySource,
    };
  }

  if (choiceSource === 'MASTER_DATA') {
    const master = findMasterSource();
    if (!master) {
      return {
        fieldId: field.id,
        choiceSource,
        options: [],
        masterId: field.masterId ?? null,
        masterVersionId: null,
        masterVersionNumber: null,
        parentFieldId,
        parentRequired: needsParent && !trimmedParent,
        backendEntitySource: null,
      };
    }

    if (parentFieldId && !trimmedParent) {
      return {
        fieldId: field.id,
        choiceSource,
        options: [],
        masterId: master.masterId,
        masterVersionId: master.masterVersionId,
        masterVersionNumber: master.versionNumber,
        parentFieldId,
        parentRequired: true,
        backendEntitySource: null,
      };
    }

    const parentLower = trimmedParent.toLowerCase();
    const filtered = master.items
      .filter((item) => includeInactive || item.active !== false)
      .filter((item) => {
        if (!parentFieldId) return true;
        return (item.parentOptionIds ?? []).some((pid) => pid.toLowerCase() === parentLower);
      })
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.label.localeCompare(b.label));

    return {
      fieldId: field.id,
      choiceSource,
      options: filtered,
      masterId: master.masterId,
      masterVersionId: master.masterVersionId,
      masterVersionNumber: master.versionNumber,
      parentFieldId,
      parentRequired: false,
      backendEntitySource: null,
    };
  }

  if (choiceSource === 'DEPENDENT') {
    if (!trimmedParent) {
      const master = field.masterId ? findMasterSource() : null;
      return {
        fieldId: field.id,
        choiceSource,
        options: [],
        masterId: master?.masterId ?? field.masterId ?? null,
        masterVersionId: master?.masterVersionId ?? field.masterVersionId ?? null,
        masterVersionNumber: master?.versionNumber ?? field.masterVersionNumber ?? null,
        parentFieldId,
        parentRequired: true,
        backendEntitySource: field.backendEntitySource ?? null,
      };
    }

    if (field.backendEntitySource) {
      const options = resolveCanonicalBackendOptions({
        state,
        actorUser,
        branchId,
        entity: field.backendEntitySource,
        parentValue: trimmedParent,
      });
      return {
        fieldId: field.id,
        choiceSource,
        options,
        masterId: null,
        masterVersionId: null,
        masterVersionNumber: null,
        parentFieldId,
        parentRequired: false,
        backendEntitySource: field.backendEntitySource,
      };
    }

    if (field.masterId) {
      const master = findMasterSource();
      if (!master) {
        return {
          fieldId: field.id,
          choiceSource,
          options: [],
          masterId: field.masterId,
          masterVersionId: null,
          masterVersionNumber: null,
          parentFieldId,
          parentRequired: false,
          backendEntitySource: null,
        };
      }
      const parentLower = trimmedParent.toLowerCase();
      const filtered = master.items
        .filter((item) => includeInactive || item.active !== false)
        .filter((item) => (item.parentOptionIds ?? []).some((pid) => pid.toLowerCase() === parentLower))
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.label.localeCompare(b.label));
      return {
        fieldId: field.id,
        choiceSource,
        options: filtered,
        masterId: master.masterId,
        masterVersionId: master.masterVersionId,
        masterVersionNumber: master.versionNumber,
        parentFieldId,
        parentRequired: false,
        backendEntitySource: null,
      };
    }

    // Inline dependent options
    const parentLower = trimmedParent.toLowerCase();
    const filtered = (field.options ?? [])
      .filter((opt) => includeInactive || opt.active !== false)
      .filter((opt) => (opt.parentOptionIds ?? []).some((pid) => pid.toLowerCase() === parentLower))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.label.localeCompare(b.label));

    return {
      fieldId: field.id,
      choiceSource,
      options: filtered,
      masterId: null,
      masterVersionId: null,
      masterVersionNumber: null,
      parentFieldId,
      parentRequired: false,
      backendEntitySource: null,
    };
  }

  // STATIC default
  if (parentFieldId && !trimmedParent) {
    return {
      fieldId: field.id,
      choiceSource: 'STATIC',
      options: [],
      masterId: null,
      masterVersionId: null,
      masterVersionNumber: null,
      parentFieldId,
      parentRequired: true,
      backendEntitySource: null,
    };
  }
  const parentLower = trimmedParent.toLowerCase();
  const staticOptions = (field.options ?? [])
    .filter((opt) => includeInactive || opt.active !== false)
    .filter((opt) => {
      if (!parentFieldId) return true;
      return (opt.parentOptionIds ?? []).some((pid) => pid.toLowerCase() === parentLower);
    })
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  return {
    fieldId: field.id,
    choiceSource: 'STATIC',
    options: staticOptions,
    masterId: null,
    masterVersionId: null,
    masterVersionNumber: null,
    parentFieldId,
    parentRequired: false,
    backendEntitySource: null,
  };
}
