import crypto from 'node:crypto';
import type {
  CanonicalFieldCatalogEntry,
  EvidenceTemplate,
  IntakeAttachment,
  PublicUser,
  RepairTask,
  VehicleSpec,
  WorkshopAdditionalEvidenceRule,
  WorkshopChecklistItemDef,
  WorkshopChoiceSourceType,
  WorkshopConfigurationManifest,
  WorkshopCustomChecklistValue,
  WorkshopCustomChecklistValueInput,
  WorkshopCustomFieldDef,
  WorkshopCustomFieldValue,
  WorkshopCustomFieldValueInput,
  WorkshopDependencyRef,
  WorkshopFieldOption,
  WorkshopFieldRuleGroup,
  WorkshopPolicyConflict,
  WorkshopPolicyLayer,
  WorkshopScopeLayerTrace,
  WorkshopServicePackage,
  WorkshopServicePreset,
  WorkshopServicePresetItem,
  WorkshopServicePresetPart,
  WorkshopSetupChangeSummary,
  WorkshopSetupContent,
  WorkshopSetupEffectiveResponse,
  WorkshopSetupMergeMode,
  WorkshopSetupRuntimeSnapshot,
  WorkshopSetupScopeType,
  WorkshopSetupSection,
  WorkshopSetupVersion,
  WorkshopTaskConfigRef,
  WorkshopTaskConfigSnapshot,
  WorkshopValidationCheckpoint,
  WorkshopVehicleFilter,
} from '../shared/types.ts';
import {
  evaluateCustomFieldsState,
  isValueConsideredEmpty,
  validateDropdownParentChildFields,
  validateFieldConditionalRules,
  type FieldRuleInputValue,
} from '../shared/conditionalRules.ts';
import type { StoreState } from './schema.ts';
import { HttpError } from './workflow.ts';
import {
  PLATFORM_POLICY_VERSION,
  PLATFORM_PROTECTED_INVARIANTS,
  validateFieldAgainstExtensionRegistry,
} from './extensionRegistry.ts';
import {
  ALL_SERVICES_SCOPE,
  VALID_SERVICE_TYPE_SET,
  WORKSHOP_SERVICE_TYPES,
  assertSafeSetupText,
  collectReferencedMasterIds,
  hasUnsafeMarkup,
  resolveCurrentPublishedMasters,
  resolveFieldChoices,
  sanitizeSetupText,
  slugifySetupId,
} from './dropdownMasters.ts';

export {
  ALL_SERVICES_SCOPE,
  VALID_SERVICE_TYPE_SET,
  WORKSHOP_SERVICE_TYPES,
  assertSafeSetupText,
  hasUnsafeMarkup,
  sanitizeSetupText,
  slugifySetupId,
};

export const CANONICAL_FIELD_CATALOG: CanonicalFieldCatalogEntry[] = [
  {
    id: 'vehicle_registration',
    label: 'Vehicle Registration Number',
    section: 'VEHICLE',
    description: 'Unique vehicle license plate / registration number stored on the vehicle profile.',
    locked: true,
    lockReason: 'Required to identify the vehicle across bookings, jobs, and Repair Passports.',
    aliases: [
      'vehicle reg',
      'vehicle reg no',
      'vehicle registration',
      'reg no',
      'registration number',
      'registration no',
      'number plate',
      'plate number',
      'license plate',
      'vrn',
      'car reg',
    ],
    embeddingText: 'Vehicle registration number license plate car reg no identifier',
    locationLabel: 'Customer & Vehicle profile',
  },
  {
    id: 'vehicle_make_model',
    label: 'Vehicle Make / Model / Year',
    section: 'VEHICLE',
    description: 'Vehicle manufacturer, model, year, engine variant, and fuel type.',
    locked: true,
    lockReason: 'Required for parts compatibility and historical repair case matching.',
    aliases: [
      'vehicle model',
      'make and model',
      'car model',
      'vehicle details',
      'make model',
      'model year',
      'vehicle make',
      'make / model',
    ],
    embeddingText: 'Vehicle make model year engine variant fuel type car specification',
    locationLabel: 'Customer & Vehicle profile',
  },
  {
    id: 'customer_name',
    label: 'Customer Name',
    section: 'CUSTOMER',
    description: 'Name of the vehicle owner or customer contact.',
    locked: true,
    lockReason: 'Required for booking ownership, estimate approval, and invoicing.',
    aliases: ['customer name', 'owner name', 'client name', 'name of customer', 'customer'],
    embeddingText: 'Customer name vehicle owner full name client',
    locationLabel: 'Customer & Vehicle profile',
  },
  {
    id: 'customer_contact',
    label: 'Customer Phone / Contact',
    section: 'CUSTOMER',
    description: 'Primary phone number or contact detail for the customer.',
    locked: true,
    lockReason: 'Stored securely on the customer record for booking updates and approvals.',
    aliases: [
      'phone',
      'phone number',
      'mobile',
      'mobile number',
      'contact number',
      'customer contact',
      'customer phone',
      'telephone',
      'contact no',
      'tel',
    ],
    embeddingText: 'Customer phone mobile telephone contact number',
    locationLabel: 'Customer & Vehicle profile',
  },
  {
    id: 'odometer_km',
    label: 'Odometer Reading (km)',
    section: 'INTAKE',
    description: 'Vehicle mileage / kilometer reading captured during intake inspection.',
    locked: true,
    lockReason: 'Required during intake inspection for service history and warranty tracking.',
    aliases: [
      'odometer',
      'odometer reading',
      'odometer km',
      'km reading',
      'mileage',
      'kilometer reading',
      'kilometre reading',
      'current km',
      'odo reading',
      'odo km',
      'kms driven',
      'distance reading',
    ],
    embeddingText: 'Odometer reading mileage kilometers km driven dashboard reading',
    locationLabel: 'Intake & Inspection',
  },
  {
    id: 'fuel_level',
    label: 'Fuel Level',
    section: 'INTAKE',
    description: 'Fuel tank level recorded at vehicle intake (Empty to Full).',
    locked: true,
    lockReason: 'Required during intake inspection to prevent custody disputes.',
    aliases: ['fuel level', 'fuel gauge', 'fuel reading', 'petrol level', 'diesel level', 'tank level'],
    embeddingText: 'Fuel level gauge reading tank petrol diesel indicator',
    locationLabel: 'Intake & Inspection',
  },
  {
    id: 'complaint',
    label: 'Customer Complaint / Issue',
    section: 'BOOKING',
    description: 'Primary symptom or reason for visit recorded on booking and job card.',
    locked: true,
    lockReason: 'Required for job creation and repair case similarity search.',
    aliases: [
      'complaint',
      'customer complaint',
      'reported issue',
      'problem description',
      'service request',
      'reason for visit',
      'customer concern',
      'reported problem',
      'issue reported',
    ],
    embeddingText: 'Customer complaint reported problem symptom reason for visit concern',
    locationLabel: 'Booking & Job Card',
  },
  {
    id: 'symptom_duration',
    label: 'Symptom Duration',
    section: 'BOOKING',
    description: 'How long the customer has noticed the reported issue.',
    locked: false,
    lockReason: 'Core booking field available during intake.',
    aliases: ['symptom duration', 'since when', 'duration of issue', 'how long issue'],
    embeddingText: 'Symptom duration how long problem has been occurring since when',
    locationLabel: 'Booking & Job Card',
  },
  {
    id: 'existing_condition',
    label: 'Existing Vehicle Condition',
    section: 'INTAKE',
    description: 'Overall exterior/interior condition summary at check-in.',
    locked: false,
    lockReason: 'Core intake inspection field.',
    aliases: [
      'existing condition',
      'vehicle condition',
      'exterior condition',
      'body condition',
      'general condition',
      'car condition',
    ],
    embeddingText: 'Existing vehicle exterior interior body condition at intake check-in',
    locationLabel: 'Intake & Inspection',
  },
  {
    id: 'damage_notes',
    label: 'Damage / Scratch Notes',
    section: 'INTAKE',
    description: 'Pre-existing scratches, dents, or visible damage recorded at check-in.',
    locked: false,
    lockReason: 'Core intake inspection field.',
    aliases: [
      'damage notes',
      'scratches',
      'dents',
      'body damage',
      'visible damage',
      'existing damage',
      'scratch dents',
    ],
    embeddingText: 'Pre-existing scratches dents visible body damage notes at intake',
    locationLabel: 'Intake & Inspection',
  },
  {
    id: 'intake_notes',
    label: 'Inspection Condition Notes',
    section: 'INTAKE',
    description: 'Mandatory general notes entered during initial vehicle inspection.',
    locked: true,
    lockReason: 'Required when saving initial vehicle inspection.',
    aliases: ['inspection notes', 'condition notes', 'intake notes', 'remarks', 'advisor notes'],
    embeddingText: 'Intake inspection condition notes advisor remarks summary',
    locationLabel: 'Intake & Inspection',
  },
  {
    id: 'diagnosis_notes',
    label: 'Technician Findings / Diagnosis',
    section: 'DIAGNOSIS',
    description: 'Detailed diagnostic summary written by the technician or advisor.',
    locked: true,
    lockReason: 'Core field feeding estimates and repair documentation.',
    aliases: [
      'diagnosis',
      'diagnostic notes',
      'technician findings',
      'findings',
      'tech remarks',
      'diagnostic summary',
      'inspection findings',
    ],
    embeddingText: 'Technician diagnostic findings inspection notes summary',
    locationLabel: 'Diagnosis & Intelligence',
  },
  {
    id: 'dtc_codes',
    label: 'Diagnostic Trouble Codes (DTC)',
    section: 'DIAGNOSIS',
    description: 'OBD / fault codes recorded during vehicle scanning.',
    locked: false,
    lockReason: 'Core diagnosis field used by repair intelligence matching.',
    aliases: ['dtc', 'dtc codes', 'fault codes', 'error codes', 'obd codes', 'scan codes'],
    embeddingText: 'OBD diagnostic trouble codes DTC fault error scan codes',
    locationLabel: 'Diagnosis & Intelligence',
  },
  {
    id: 'affected_system',
    label: 'Affected Vehicle System',
    section: 'DIAGNOSIS',
    description: 'Primary subsystem associated with the fault (e.g., HVAC, Braking, Electrical).',
    locked: false,
    lockReason: 'Core diagnosis field used by repair case matching.',
    aliases: ['affected system', 'system', 'subsystem', 'vehicle system', 'component system'],
    embeddingText: 'Affected vehicle subsystem brake HVAC electrical engine cooling',
    locationLabel: 'Diagnosis & Intelligence',
  },
  {
    id: 'root_cause',
    label: 'Confirmed Root Cause',
    section: 'DIAGNOSIS',
    description: 'Verified root cause of the customer complaint.',
    locked: false,
    lockReason: 'Core diagnosis field recorded before repair completion.',
    aliases: ['root cause', 'confirmed cause', 'actual cause', 'cause of fault', 'fault cause'],
    embeddingText: 'Confirmed actual root cause of vehicle fault issue',
    locationLabel: 'Diagnosis & Intelligence',
  },
];

// Text safety and slug helpers are imported and re-exported from ./dropdownMasters.ts

export function computeEvidenceTemplateSha256(tpl: EvidenceTemplate): string {
  const canonical = {
    repairType: tpl.repairType,
    name: tpl.name,
    version: tpl.version,
    requirements: tpl.requirements.map((r) => ({
      requirementKey: r.requirementKey,
      type: r.type,
      label: r.label,
      allowedRoles: [...r.allowedRoles].sort(),
      required: r.required,
    })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function buildStandardBaselineSnapshot(
  branchId: string | null,
  serviceType: string,
): WorkshopSetupRuntimeSnapshot {
  return {
    setupVersionId: null,
    seriesId: null,
    setupVersionNumber: 0,
    setupSeriesName: 'Standard Z Auto Setup',
    scopeType: 'STANDARD',
    branchId: branchId ?? null,
    serviceType: serviceType || ALL_SERVICES_SCOPE,
    precedenceLevel: 5,
    precedenceLabel: 'Built-in standard setup (no custom override)',
    isStandardBaseline: true,
    mergeModeApplied: 'LEGACY_REPLACE',
    platformPolicyVersion: PLATFORM_POLICY_VERSION,
    protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
    fields: [],
    checklistItems: [],
    servicePresets: [],
    servicePackages: [],
    additionalEvidenceRules: [],
  };
}

export function versionToRuntimeSnapshot(
  version: WorkshopSetupVersion,
  precedenceLevel: number,
  precedenceLabel: string,
): WorkshopSetupRuntimeSnapshot {
  return {
    setupVersionId: version.id,
    seriesId: version.seriesId,
    setupVersionNumber: version.versionNumber,
    setupSeriesName: version.name,
    scopeType: version.scopeType,
    branchId: version.branchId,
    serviceType: version.serviceType,
    precedenceLevel,
    precedenceLabel,
    isStandardBaseline: false,
    mergeModeApplied: version.mergeMode ?? 'LEGACY_REPLACE',
    platformPolicyVersion: PLATFORM_POLICY_VERSION,
    protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
    fields: structuredClone(version.fields),
    checklistItems: structuredClone(version.checklistItems),
    servicePresets: structuredClone(version.servicePresets),
    servicePackages: structuredClone(version.servicePackages ?? []),
    additionalEvidenceRules: structuredClone(version.additionalEvidenceRules ?? []),
  };
}

export function computeScopeDependencies(
  state: StoreState,
  branchId: string | null,
  serviceType?: string | null,
  options?: { overrideSeriesVersion?: { seriesId: string; version: WorkshopSetupVersion }; companyId?: string },
): { dependencies: WorkshopDependencyRef[]; dependencyDigest: string } {
  const normalizedService =
    serviceType && serviceType.trim() ? serviceType.trim().toUpperCase() : ALL_SERVICES_SCOPE;
  const resolvedCompanyId =
    options?.companyId ??
    (branchId ? state.branches.find((b) => b.id === branchId)?.tenantId : undefined) ??
    state.tenantId;

  const activeSeries = (state.workshopSetupSeries ?? []).filter(
    (s) => s.status === 'ACTIVE' && s.tenantId === resolvedCompanyId,
  );
  const versionsById = new Map((state.workshopSetupVersions ?? []).map((v) => [v.id, v]));
  if (options?.overrideSeriesVersion) {
    versionsById.set(
      options.overrideSeriesVersion.version.id,
      options.overrideSeriesVersion.version,
    );
  }

  const relevantSeries = activeSeries.filter((s) => {
    const activeVerId =
      options?.overrideSeriesVersion?.seriesId === s.id
        ? options.overrideSeriesVersion.version.id
        : s.activePublishedVersionId;
    if (!activeVerId) return false;
    if (s.scopeType === 'TENANT') {
      if (branchId === null) {
        return (
          normalizedService === ALL_SERVICES_SCOPE ||
          s.serviceType === ALL_SERVICES_SCOPE ||
          s.serviceType === normalizedService
        );
      }
      return s.serviceType === ALL_SERVICES_SCOPE || s.serviceType === normalizedService;
    }
    if (branchId === null) {
      return (
        normalizedService === ALL_SERVICES_SCOPE ||
        s.serviceType === ALL_SERVICES_SCOPE ||
        s.serviceType === normalizedService
      );
    }
    return (
      s.branchId === branchId &&
      (s.serviceType === ALL_SERVICES_SCOPE || s.serviceType === normalizedService)
    );
  });

  const deps: WorkshopDependencyRef[] = [
    {
      kind: 'PLATFORM_POLICY',
      versionId: PLATFORM_POLICY_VERSION,
    },
  ];

  const sortedSeries = [...relevantSeries].sort((a, b) => {
    const ka = `${a.scopeType}:${a.branchId ?? ''}:${a.serviceType}:${a.id}`;
    const kb = `${b.scopeType}:${b.branchId ?? ''}:${b.serviceType}:${b.id}`;
    return ka.localeCompare(kb);
  });

  const referencedFields: WorkshopCustomFieldDef[] = [];
  for (const s of sortedSeries) {
    const activeVerId =
      options?.overrideSeriesVersion?.seriesId === s.id
        ? options.overrideSeriesVersion.version.id
        : s.activePublishedVersionId;
    if (!activeVerId) continue;
    const ver = versionsById.get(activeVerId);
    if (!ver || ver.status !== 'PUBLISHED') continue;
    referencedFields.push(...ver.fields);
    deps.push({
      kind: 'SETUP_VERSION',
      scopeType: s.scopeType,
      branchId: s.branchId ?? null,
      serviceType: s.serviceType,
      seriesId: s.id,
      versionId: ver.id,
      versionNumber: ver.versionNumber,
      mergeMode: ver.mergeMode ?? 'LEGACY_REPLACE',
    });
  }

  const masterIds = collectReferencedMasterIds(referencedFields);
  const pinnedMasters = resolveCurrentPublishedMasters(state, masterIds);
  for (const pm of pinnedMasters) {
    deps.push({
      kind: 'DROPDOWN_MASTER',
      masterId: pm.masterId,
      versionId: pm.masterVersionId,
      versionNumber: pm.versionNumber,
      sha256: pm.sha256,
    });
  }

  const latestTemplatesByType = new Map<string, EvidenceTemplate>();
  for (const tpl of state.evidenceTemplates ?? []) {
    const existing = latestTemplatesByType.get(tpl.repairType);
    if (!existing || tpl.version > existing.version) {
      latestTemplatesByType.set(tpl.repairType, tpl);
    }
  }
  for (const tpl of [...latestTemplatesByType.values()].sort((a, b) =>
    a.repairType.localeCompare(b.repairType),
  )) {
    deps.push({
      kind: 'EVIDENCE_TEMPLATE',
      repairType: tpl.repairType,
      versionId: `${tpl.repairType}:v${tpl.version}`,
      versionNumber: tpl.version,
      sha256: computeEvidenceTemplateSha256(tpl),
    });
  }

  const dependencyDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify(deps))
    .digest('hex');

  return { dependencies: deps, dependencyDigest };
}

function getFieldIdentityKeys(field: WorkshopCustomFieldDef): string[] {
  const ext =
    field.extensionPointId ??
    (field.section === 'DIAGNOSIS'
      ? 'job.diagnosis_form'
      : field.section === 'TASK'
        ? 'task.diagnostic_fields'
        : field.type === 'PHOTO_ATTACHMENT'
          ? 'booking.intake_media'
          : 'booking.intake_form');
  const keys = [`${ext}::id::${(field.fieldId ?? field.id).toLowerCase()}`];
  if (field.machineKey) {
    keys.push(`${ext}::mk::${field.machineKey.toLowerCase()}`);
  }
  if (field.mappedCoreFieldId) {
    keys.push(`${ext}::core::${field.mappedCoreFieldId.toLowerCase()}`);
  }
  return keys;
}

function fieldMatchesIdentity(a: WorkshopCustomFieldDef, b: WorkshopCustomFieldDef): boolean {
  const aKeys = new Set(getFieldIdentityKeys(a));
  return getFieldIdentityKeys(b).some((k) => aKeys.has(k));
}

function checklistMatchesIdentity(
  a: WorkshopChecklistItemDef,
  b: WorkshopChecklistItemDef,
): boolean {
  const aId = a.id.toLowerCase();
  const bId = b.id.toLowerCase();
  if (aId === bId) return true;
  if (a.machineKey && b.machineKey && a.machineKey.toLowerCase() === b.machineKey.toLowerCase()) {
    return true;
  }
  return false;
}

function presetMatchesIdentity(a: WorkshopServicePreset, b: WorkshopServicePreset): boolean {
  if (a.id.toLowerCase() === b.id.toLowerCase()) return true;
  if (a.machineKey && b.machineKey && a.machineKey.toLowerCase() === b.machineKey.toLowerCase()) {
    return true;
  }
  return false;
}

function packageMatchesIdentity(a: WorkshopServicePackage, b: WorkshopServicePackage): boolean {
  if (a.id.toLowerCase() === b.id.toLowerCase()) return true;
  if (a.machineKey && b.machineKey && a.machineKey.toLowerCase() === b.machineKey.toLowerCase()) {
    return true;
  }
  return false;
}

function additionalRuleMatchesIdentity(
  a: WorkshopAdditionalEvidenceRule,
  b: WorkshopAdditionalEvidenceRule,
): boolean {
  if (a.id.toLowerCase() === b.id.toLowerCase()) return true;
  if (
    a.repairType.toUpperCase() === b.repairType.toUpperCase() &&
    a.requirementKey.toUpperCase() === b.requirementKey.toUpperCase()
  ) {
    return true;
  }
  return false;
}

function tagFieldPolicyLayer(
  field: WorkshopCustomFieldDef,
  version: WorkshopSetupVersion,
): WorkshopCustomFieldDef {
  return {
    ...structuredClone(field),
    policyLayer: field.policyLayer ?? (version.scopeType === 'TENANT' ? 'COMPANY' : 'BRANCH_SERVICE'),
  };
}

function tagChecklistPolicyLayer(
  item: WorkshopChecklistItemDef,
  version: WorkshopSetupVersion,
): WorkshopChecklistItemDef {
  return {
    ...structuredClone(item),
    policyLayer: item.policyLayer ?? (version.scopeType === 'TENANT' ? 'COMPANY' : 'BRANCH_SERVICE'),
  };
}

function tagPresetPolicyLayer(
  preset: WorkshopServicePreset,
  version: WorkshopSetupVersion,
): WorkshopServicePreset {
  return {
    ...structuredClone(preset),
    policyLayer: preset.policyLayer ?? (version.scopeType === 'TENANT' ? 'COMPANY' : 'BRANCH_SERVICE'),
  };
}

function tagPackagePolicyLayer(
  pkg: WorkshopServicePackage,
  version: WorkshopSetupVersion,
): WorkshopServicePackage {
  const layer = pkg.policyLayer ?? (version.scopeType === 'TENANT' ? 'COMPANY' : 'BRANCH_SERVICE');
  return {
    ...structuredClone(pkg),
    policyLayer: layer,
    additionalEvidenceRules: (pkg.additionalEvidenceRules ?? []).map((r) => ({
      ...r,
      policyLayer: r.policyLayer ?? layer,
    })),
  };
}

function tagAdditionalRulePolicyLayer(
  rule: WorkshopAdditionalEvidenceRule,
  version: WorkshopSetupVersion,
): WorkshopAdditionalEvidenceRule {
  return {
    ...structuredClone(rule),
    policyLayer: rule.policyLayer ?? (version.scopeType === 'TENANT' ? 'COMPANY' : 'BRANCH_SERVICE'),
  };
}

function isMandatoryOrLockedCompanyField(field: WorkshopCustomFieldDef): boolean {
  return (
    field.policyLayer === 'COMPANY' &&
    Boolean(field.requiredAtIntake || field.required || field.lockedRequired || field.lockedPrivacy)
  );
}

function isMandatoryOrLockedCompanyChecklist(item: WorkshopChecklistItemDef): boolean {
  return (
    item.policyLayer === 'COMPANY' &&
    Boolean(item.requiredAtIntake || item.lockedRequired || item.lockedPrivacy)
  );
}

function isMandatoryCompanyAdditionalRule(rule: WorkshopAdditionalEvidenceRule): boolean {
  return rule.policyLayer === 'COMPANY' && Boolean(rule.required);
}

function checkAdditionalRuleMergeConflicts(
  parent: WorkshopAdditionalEvidenceRule,
  child: WorkshopAdditionalEvidenceRule,
  parentVersionId: string,
  childVersionId: string,
  conflicts: WorkshopPolicyConflict[],
): void {
  if (parent.required && !child.required) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot make mandatory evidence rule "${parent.label}" optional.`,
      fieldId: parent.id,
      machineKey: parent.machineKey,
      extensionPointId: 'task.evidence_policy',
      parentVersionId,
      childVersionId,
    });
  }
  if (parent.required && child.active === false) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot disable mandatory evidence rule "${parent.label}".`,
      fieldId: parent.id,
      machineKey: parent.machineKey,
      extensionPointId: 'task.evidence_policy',
      parentVersionId,
      childVersionId,
    });
  }
  if (parent.required && parent.customerDisplayAllowed === false && child.customerDisplayAllowed === true) {
    conflicts.push({
      code: 'PRIVACY_LOCK_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot expose internal evidence rule "${parent.label}" on customer-facing reports.`,
      fieldId: parent.id,
      machineKey: parent.machineKey,
      extensionPointId: 'task.evidence_policy',
      parentVersionId,
      childVersionId,
    });
  }
}

function checkFieldMergeConflicts(
  parent: WorkshopCustomFieldDef,
  child: WorkshopCustomFieldDef,
  parentVersionId: string,
  childVersionId: string,
  conflicts: WorkshopPolicyConflict[],
): void {
  const ext = parent.extensionPointId ?? child.extensionPointId;
  const fieldId = parent.fieldId ?? parent.id;
  const machineKey = parent.machineKey ?? child.machineKey;

  if (child.type !== parent.type) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot change type of inherited field "${parent.label}" from ${parent.type} to ${child.type}.`,
      fieldId,
      machineKey,
      extensionPointId: ext,
      parentVersionId,
      childVersionId,
    });
  }

  const parentReq = Boolean(parent.requiredAtIntake || parent.required || parent.lockedRequired);
  const childReq = Boolean(child.requiredAtIntake || child.required);

  if (parentReq && !childReq) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot relax mandatory requirement on inherited field "${parent.label}".`,
      fieldId,
      machineKey,
      extensionPointId: ext,
      parentVersionId,
      childVersionId,
    });
  }

  if (parentReq && child.visibilityRule && child.visibilityRule.clauses.length > 0) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot add a hide/show visibility rule to mandatory inherited field "${parent.label}".`,
      fieldId,
      machineKey,
      extensionPointId: ext,
      parentVersionId,
      childVersionId,
    });
  }

  if (parentReq && child.active === false) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot disable required inherited field "${parent.label}".`,
      fieldId,
      machineKey,
      extensionPointId: ext,
      parentVersionId,
      childVersionId,
    });
  }

  if (
    (parent.requiredAtIntake || parent.lockedRequired) &&
    parent.allowNotApplicable === false &&
    child.allowNotApplicable === true
  ) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot enable "Not applicable" on strictly required inherited field "${parent.label}".`,
      fieldId,
      machineKey,
      extensionPointId: ext,
      parentVersionId,
      childVersionId,
    });
  }

  const parentLockedPrivate =
    Boolean(parent.lockedPrivacy) ||
    (parent.policyLayer === 'COMPANY' &&
      Boolean(parent.requiredAtIntake || parent.lockedRequired) &&
      parent.customerDisplayAllowed === false);

  if (parentLockedPrivate && parent.customerDisplayAllowed === false && child.customerDisplayAllowed === true) {
    conflicts.push({
      code: 'PRIVACY_LOCK_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot expose privacy-locked internal field "${parent.label}" on customer-facing reports.`,
      fieldId,
      machineKey,
      extensionPointId: ext,
      parentVersionId,
      childVersionId,
    });
  }
}

function checkChecklistMergeConflicts(
  parent: WorkshopChecklistItemDef,
  child: WorkshopChecklistItemDef,
  parentVersionId: string,
  childVersionId: string,
  conflicts: WorkshopPolicyConflict[],
): void {
  if ((parent.requiredAtIntake || parent.lockedRequired) && !child.requiredAtIntake) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot relax mandatory requirement on inherited checklist item "${parent.label}".`,
      fieldId: parent.id,
      machineKey: parent.machineKey,
      extensionPointId: 'booking.intake_checklist',
      parentVersionId,
      childVersionId,
    });
  }
  if ((parent.requiredAtIntake || parent.lockedRequired) && child.active === false) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot disable required inherited checklist item "${parent.label}".`,
      fieldId: parent.id,
      machineKey: parent.machineKey,
      extensionPointId: 'booking.intake_checklist',
      parentVersionId,
      childVersionId,
    });
  }
  if (
    (parent.requiredAtIntake || parent.lockedRequired) &&
    parent.allowNotApplicable === false &&
    child.allowNotApplicable === true
  ) {
    conflicts.push({
      code: 'POLICY_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot enable "Not applicable" on strictly required checklist item "${parent.label}".`,
      fieldId: parent.id,
      machineKey: parent.machineKey,
      extensionPointId: 'booking.intake_checklist',
      parentVersionId,
      childVersionId,
    });
  }
  if (parent.lockedPrivacy && parent.customerDisplayAllowed === false && child.customerDisplayAllowed === true) {
    conflicts.push({
      code: 'PRIVACY_LOCK_CONFLICT',
      severity: 'ERROR',
      message: `Child override cannot expose privacy-locked checklist item "${parent.label}" on customer-facing reports.`,
      fieldId: parent.id,
      machineKey: parent.machineKey,
      extensionPointId: 'booking.intake_checklist',
      parentVersionId,
      childVersionId,
    });
  }
}

/**
 * Deterministic 5-level scope precedence resolution with explicit Phase 2 EXTEND / REPLACE
 * 3-layer composition and backwards-compatible LEGACY_REPLACE preservation.
 *
 * Precedence order (highest to lowest):
 * 1. BRANCH + exact serviceType
 * 2. TENANT + exact serviceType
 * 3. BRANCH + ALL
 * 4. TENANT + ALL
 * 5. Built-in standard setup
 */
export function resolveEffectiveSetupWithTrace(
  state: StoreState,
  branchId: string,
  serviceType?: string | null,
  options?: { overrideVersion?: WorkshopSetupVersion; companyId?: string },
): WorkshopSetupEffectiveResponse {
  const normalizedService =
    serviceType && serviceType.trim() ? serviceType.trim().toUpperCase() : ALL_SERVICES_SCOPE;
  const resolvedCompanyId =
    options?.companyId ??
    state.branches.find((b) => b.id === branchId)?.tenantId ??
    state.tenantId;

  const activeSeries = (state.workshopSetupSeries ?? []).filter(
    (s) => s.status === 'ACTIVE' && s.tenantId === resolvedCompanyId,
  );
  const versionsById = new Map((state.workshopSetupVersions ?? []).map((v) => [v.id, v]));
  if (options?.overrideVersion) {
    versionsById.set(options.overrideVersion.id, options.overrideVersion);
  }

  const pick = (
    scopeType: WorkshopSetupScopeType,
    targetBranchId: string | null,
    targetService: string,
  ): WorkshopSetupVersion | null => {
    if (
      options?.overrideVersion &&
      options.overrideVersion.scopeType === scopeType &&
      (options.overrideVersion.branchId ?? null) === targetBranchId &&
      options.overrideVersion.serviceType === targetService &&
      options.overrideVersion.status === 'PUBLISHED'
    ) {
      return options.overrideVersion;
    }
    const match = activeSeries.find(
      (s) =>
        s.scopeType === scopeType &&
        (s.branchId ?? null) === targetBranchId &&
        s.serviceType === targetService,
    );
    if (!match || !match.activePublishedVersionId) return null;
    const version = versionsById.get(match.activePublishedVersionId);
    if (!version || version.status !== 'PUBLISHED') return null;
    return version;
  };

  const tenantAll = pick('TENANT', null, ALL_SERVICES_SCOPE);
  const branchAll = pick('BRANCH', branchId, ALL_SERVICES_SCOPE);
  const tenantExact =
    normalizedService !== ALL_SERVICES_SCOPE ? pick('TENANT', null, normalizedService) : null;
  const branchExact =
    normalizedService !== ALL_SERVICES_SCOPE ? pick('BRANCH', branchId, normalizedService) : null;

  let winning: WorkshopSetupVersion | null = null;
  let precedenceLevel = 5;
  let precedenceLabel = 'Built-in standard setup (no custom override)';
  let chain: WorkshopSetupVersion[] = [];

  if (branchExact) {
    winning = branchExact;
    precedenceLevel = 1;
    precedenceLabel = `Branch + ${normalizedService} override`;
    chain = [tenantAll, branchAll, tenantExact, branchExact].filter(
      (v): v is WorkshopSetupVersion => Boolean(v),
    );
  } else if (tenantExact) {
    winning = tenantExact;
    precedenceLevel = 2;
    precedenceLabel = `Tenant-wide + ${normalizedService} override`;
    chain = [tenantAll, tenantExact].filter((v): v is WorkshopSetupVersion => Boolean(v));
  } else if (branchAll) {
    winning = branchAll;
    precedenceLevel = 3;
    precedenceLabel = 'Branch + All services override';
    chain = [tenantAll, branchAll].filter((v): v is WorkshopSetupVersion => Boolean(v));
  } else if (tenantAll) {
    winning = tenantAll;
    precedenceLevel = 4;
    precedenceLabel = 'Tenant-wide + All services override';
    chain = [tenantAll];
  }

  const { dependencies, dependencyDigest } = computeScopeDependencies(
    state,
    branchId,
    normalizedService,
    options?.overrideVersion
      ? {
          overrideSeriesVersion: {
            seriesId: options.overrideVersion.seriesId,
            version: options.overrideVersion,
          },
        }
      : undefined,
  );

  const platformTrace: WorkshopScopeLayerTrace = {
    layer: 'PLATFORM',
    sourceLabel: `Z Auto Platform Invariants (${PLATFORM_POLICY_VERSION})`,
    scopeType: 'PLATFORM',
    branchId: null,
    serviceType: ALL_SERVICES_SCOPE,
    seriesId: null,
    versionId: PLATFORM_POLICY_VERSION,
    versionNumber: 1,
    mergeModeApplied: 'PLATFORM_LOCKED',
    applied: true,
  };

  if (!winning) {
    const effective = buildStandardBaselineSnapshot(branchId, normalizedService);
    effective.appliedLayers = [platformTrace];
    effective.dependencyDigest = dependencyDigest;
    effective.dependencies = dependencies;
    return {
      effective,
      appliedLayers: [platformTrace],
      conflicts: [],
      dependencyDigest,
      dependencies,
      protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
    };
  }

  // Refinement #3: Legacy published versions (mergeMode === undefined) preserve exact legacy REPLACE semantics.
  if (winning.mergeMode === undefined) {
    const appliedLayers: WorkshopScopeLayerTrace[] = [
      platformTrace,
      ...chain.map((v) => ({
        layer: (v.scopeType === 'TENANT' ? 'COMPANY' : 'BRANCH_SERVICE') as WorkshopPolicyLayer,
        sourceLabel: `${v.name} (v${v.versionNumber})`,
        scopeType: v.scopeType,
        branchId: v.branchId,
        serviceType: v.serviceType,
        seriesId: v.seriesId,
        versionId: v.id,
        versionNumber: v.versionNumber,
        mergeModeApplied: (v.mergeMode ?? 'LEGACY_REPLACE') as WorkshopSetupMergeMode | 'LEGACY_REPLACE',
        applied: v.id === winning!.id,
      })),
    ];
    const effective = versionToRuntimeSnapshot(winning, precedenceLevel, precedenceLabel);
    effective.appliedLayers = appliedLayers;
    effective.dependencyDigest = dependencyDigest;
    effective.dependencies = dependencies;
    const legacyMasterIds = collectReferencedMasterIds(effective.fields);
    const legacyPinnedMasters = resolveCurrentPublishedMasters(state, legacyMasterIds);
    if (legacyPinnedMasters.length > 0) {
      effective.pinnedDropdownMasters = legacyPinnedMasters;
    }
    return {
      effective,
      appliedLayers,
      conflicts: [],
      dependencyDigest,
      dependencies,
      protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
    };
  }

  // Phase 2+ explicit composition across parent -> child chain
  const conflicts: WorkshopPolicyConflict[] = [];
  let accFields: Array<{ field: WorkshopCustomFieldDef; versionId: string }> = [];
  let accChecklist: Array<{ item: WorkshopChecklistItemDef; versionId: string }> = [];
  let accPresets: WorkshopServicePreset[] = [];
  let accPackages: WorkshopServicePackage[] = [];
  let accAdditionalRules: Array<{ rule: WorkshopAdditionalEvidenceRule; versionId: string }> = [];
  const appliedLayers: WorkshopScopeLayerTrace[] = [platformTrace];

  for (let i = 0; i < chain.length; i += 1) {
    const ver = chain[i];
    const modeForVer: WorkshopSetupMergeMode | 'LEGACY_REPLACE' =
      i === 0 ? (ver.mergeMode ?? 'LEGACY_REPLACE') : (ver.mergeMode ?? 'REPLACE');

    appliedLayers.push({
      layer: ver.scopeType === 'TENANT' ? 'COMPANY' : 'BRANCH_SERVICE',
      sourceLabel: `${ver.name} (v${ver.versionNumber})`,
      scopeType: ver.scopeType,
      branchId: ver.branchId,
      serviceType: ver.serviceType,
      seriesId: ver.seriesId,
      versionId: ver.id,
      versionNumber: ver.versionNumber,
      mergeModeApplied: modeForVer,
      applied: true,
    });

    const taggedFields = ver.fields.map((f) => tagFieldPolicyLayer(f, ver));
    const taggedChecklist = ver.checklistItems.map((c) => tagChecklistPolicyLayer(c, ver));
    const taggedPresets = ver.servicePresets.map((p) => tagPresetPolicyLayer(p, ver));
    const taggedPackages = (ver.servicePackages ?? []).map((p) => tagPackagePolicyLayer(p, ver));
    const taggedAdditionalRules = (ver.additionalEvidenceRules ?? []).map((r) =>
      tagAdditionalRulePolicyLayer(r, ver),
    );

    if (i === 0) {
      accFields = taggedFields.map((field) => ({ field, versionId: ver.id }));
      accChecklist = taggedChecklist.map((item) => ({ item, versionId: ver.id }));
      accPresets = taggedPresets;
      accPackages = taggedPackages;
      accAdditionalRules = taggedAdditionalRules.map((rule) => ({ rule, versionId: ver.id }));
      continue;
    }

    if (modeForVer === 'REPLACE' || modeForVer === 'LEGACY_REPLACE') {
      // Preserve mandatory / privacy-locked Layer B (COMPANY) items unless explicitly replaced without conflict.
      const preservedMandatoryFields = accFields.filter(({ field }) =>
        isMandatoryOrLockedCompanyField(field),
      );
      const preservedMandatoryChecklist = accChecklist.filter(({ item }) =>
        isMandatoryOrLockedCompanyChecklist(item),
      );
      const preservedMandatoryRules = accAdditionalRules.filter(({ rule }) =>
        isMandatoryCompanyAdditionalRule(rule),
      );

      const nextFields: Array<{ field: WorkshopCustomFieldDef; versionId: string }> = [];
      for (const { field: parentField, versionId: parentVersionId } of preservedMandatoryFields) {
        const overrideIdx = taggedFields.findIndex((cf) => fieldMatchesIdentity(parentField, cf));
        if (overrideIdx >= 0) {
          const cf = taggedFields[overrideIdx];
          checkFieldMergeConflicts(parentField, cf, parentVersionId, ver.id, conflicts);
          nextFields.push({
            field: {
              ...cf,
              fieldId: parentField.fieldId ?? parentField.id,
              machineKey: parentField.machineKey ?? cf.machineKey,
              lockedPrivacy: Boolean(parentField.lockedPrivacy || cf.lockedPrivacy),
              lockedRequired: Boolean(parentField.lockedRequired || cf.lockedRequired),
              policyLayer: parentField.policyLayer ?? cf.policyLayer,
              historicalLabels: Array.from(
                new Set([
                  ...(parentField.historicalLabels ?? []),
                  ...(parentField.label !== cf.label ? [parentField.label] : []),
                  ...(cf.historicalLabels ?? []),
                ]),
              ),
            },
            versionId: ver.id,
          });
        } else {
          nextFields.push({ field: parentField, versionId: parentVersionId });
        }
      }
      for (const cf of taggedFields) {
        if (!nextFields.some((nf) => fieldMatchesIdentity(nf.field, cf))) {
          nextFields.push({ field: cf, versionId: ver.id });
        }
      }
      accFields = nextFields;

      const nextChecklist: Array<{ item: WorkshopChecklistItemDef; versionId: string }> = [];
      for (const { item: parentItem, versionId: parentVersionId } of preservedMandatoryChecklist) {
        const overrideIdx = taggedChecklist.findIndex((ci) => checklistMatchesIdentity(parentItem, ci));
        if (overrideIdx >= 0) {
          const ci = taggedChecklist[overrideIdx];
          checkChecklistMergeConflicts(parentItem, ci, parentVersionId, ver.id, conflicts);
          nextChecklist.push({
            item: {
              ...ci,
              machineKey: parentItem.machineKey ?? ci.machineKey,
              lockedPrivacy: Boolean(parentItem.lockedPrivacy || ci.lockedPrivacy),
              lockedRequired: Boolean(parentItem.lockedRequired || ci.lockedRequired),
              policyLayer: parentItem.policyLayer ?? ci.policyLayer,
            },
            versionId: ver.id,
          });
        } else {
          nextChecklist.push({ item: parentItem, versionId: parentVersionId });
        }
      }
      for (const ci of taggedChecklist) {
        if (!nextChecklist.some((nc) => checklistMatchesIdentity(nc.item, ci))) {
          nextChecklist.push({ item: ci, versionId: ver.id });
        }
      }
      accChecklist = nextChecklist;
      accPresets = taggedPresets;
      accPackages = taggedPackages;

      const nextRules: Array<{ rule: WorkshopAdditionalEvidenceRule; versionId: string }> = [];
      for (const { rule: parentRule, versionId: parentVersionId } of preservedMandatoryRules) {
        const overrideIdx = taggedAdditionalRules.findIndex((cr) =>
          additionalRuleMatchesIdentity(parentRule, cr),
        );
        if (overrideIdx >= 0) {
          const cr = taggedAdditionalRules[overrideIdx];
          checkAdditionalRuleMergeConflicts(parentRule, cr, parentVersionId, ver.id, conflicts);
          nextRules.push({
            rule: {
              ...cr,
              machineKey: parentRule.machineKey ?? cr.machineKey,
              policyLayer: parentRule.policyLayer ?? cr.policyLayer,
            },
            versionId: ver.id,
          });
        } else {
          nextRules.push({ rule: parentRule, versionId: parentVersionId });
        }
      }
      for (const cr of taggedAdditionalRules) {
        if (!nextRules.some((nr) => additionalRuleMatchesIdentity(nr.rule, cr))) {
          nextRules.push({ rule: cr, versionId: ver.id });
        }
      }
      accAdditionalRules = nextRules;
      continue;
    }

    // EXTEND mode: compose parent + child deduplicated by immutable identity, forbidding weakening of locked rules.
    for (const cf of taggedFields) {
      const existingIdx = accFields.findIndex((entry) => fieldMatchesIdentity(entry.field, cf));
      if (existingIdx >= 0) {
        const { field: parentField, versionId: parentVersionId } = accFields[existingIdx];
        checkFieldMergeConflicts(parentField, cf, parentVersionId, ver.id, conflicts);
        accFields[existingIdx] = {
          field: {
            ...cf,
            fieldId: parentField.fieldId ?? parentField.id,
            machineKey: parentField.machineKey ?? cf.machineKey,
            lockedPrivacy: Boolean(parentField.lockedPrivacy || cf.lockedPrivacy),
            lockedRequired: Boolean(parentField.lockedRequired || cf.lockedRequired),
            policyLayer: parentField.policyLayer ?? cf.policyLayer,
            historicalLabels: Array.from(
              new Set([
                ...(parentField.historicalLabels ?? []),
                ...(parentField.label !== cf.label ? [parentField.label] : []),
                ...(cf.historicalLabels ?? []),
              ]),
            ),
          },
          versionId: ver.id,
        };
      } else {
        accFields.push({ field: cf, versionId: ver.id });
      }
    }

    for (const ci of taggedChecklist) {
      const existingIdx = accChecklist.findIndex((entry) =>
        checklistMatchesIdentity(entry.item, ci),
      );
      if (existingIdx >= 0) {
        const { item: parentItem, versionId: parentVersionId } = accChecklist[existingIdx];
        checkChecklistMergeConflicts(parentItem, ci, parentVersionId, ver.id, conflicts);
        accChecklist[existingIdx] = {
          item: {
            ...ci,
            machineKey: parentItem.machineKey ?? ci.machineKey,
            lockedPrivacy: Boolean(parentItem.lockedPrivacy || ci.lockedPrivacy),
            lockedRequired: Boolean(parentItem.lockedRequired || ci.lockedRequired),
            policyLayer: parentItem.policyLayer ?? ci.policyLayer,
            historicalLabels: Array.from(
              new Set([
                ...(parentItem.historicalLabels ?? []),
                ...(parentItem.label !== ci.label ? [parentItem.label] : []),
                ...(ci.historicalLabels ?? []),
              ]),
            ),
          },
          versionId: ver.id,
        };
      } else {
        accChecklist.push({ item: ci, versionId: ver.id });
      }
    }

    for (const cp of taggedPresets) {
      const existingIdx = accPresets.findIndex((p) => presetMatchesIdentity(p, cp));
      if (existingIdx >= 0) {
        accPresets[existingIdx] = cp;
      } else {
        accPresets.push(cp);
      }
    }

    for (const cpkg of taggedPackages) {
      const existingIdx = accPackages.findIndex((p) => packageMatchesIdentity(p, cpkg));
      if (existingIdx >= 0) {
        accPackages[existingIdx] = cpkg;
      } else {
        accPackages.push(cpkg);
      }
    }

    for (const cr of taggedAdditionalRules) {
      const existingIdx = accAdditionalRules.findIndex((entry) =>
        additionalRuleMatchesIdentity(entry.rule, cr),
      );
      if (existingIdx >= 0) {
        const { rule: parentRule, versionId: parentVersionId } = accAdditionalRules[existingIdx];
        checkAdditionalRuleMergeConflicts(parentRule, cr, parentVersionId, ver.id, conflicts);
        accAdditionalRules[existingIdx] = {
          rule: {
            ...cr,
            machineKey: parentRule.machineKey ?? cr.machineKey,
            policyLayer: parentRule.policyLayer ?? cr.policyLayer,
          },
          versionId: ver.id,
        };
      } else {
        accAdditionalRules.push({ rule: cr, versionId: ver.id });
      }
    }
  }

  const resolvedFields = accFields.map((e) => e.field).sort((a, b) => a.order - b.order);
  const pinnedMasters = resolveCurrentPublishedMasters(state, collectReferencedMasterIds(resolvedFields));

  const effective: WorkshopSetupRuntimeSnapshot = {
    setupVersionId: winning.id,
    seriesId: winning.seriesId,
    setupVersionNumber: winning.versionNumber,
    setupSeriesName: winning.name,
    scopeType: winning.scopeType,
    branchId: winning.branchId,
    serviceType: winning.serviceType,
    precedenceLevel,
    precedenceLabel,
    isStandardBaseline: false,
    mergeModeApplied: winning.mergeMode ?? 'LEGACY_REPLACE',
    platformPolicyVersion: PLATFORM_POLICY_VERSION,
    protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
    appliedLayers,
    dependencyDigest,
    dependencies,
    ...(pinnedMasters.length > 0 ? { pinnedDropdownMasters: pinnedMasters } : {}),
    fields: resolvedFields,
    checklistItems: accChecklist.map((e) => e.item).sort((a, b) => a.order - b.order),
    servicePresets: accPresets,
    servicePackages: accPackages,
    additionalEvidenceRules: accAdditionalRules.map((e) => e.rule),
  };

  return {
    effective,
    appliedLayers,
    conflicts,
    dependencyDigest,
    dependencies,
    protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
  };
}

/**
 * Resolves the effective setup snapshot for booking/job consumption.
 */
export function resolveEffectiveSetup(
  state: StoreState,
  branchId: string,
  serviceType?: string | null,
): WorkshopSetupRuntimeSnapshot {
  return resolveEffectiveSetupWithTrace(state, branchId, serviceType).effective;
}

export function getPinnedSnapshotForRecord(
  state: StoreState,
  record: { configManifestId?: string | null; setupSnapshot?: WorkshopSetupRuntimeSnapshot | null },
): WorkshopSetupRuntimeSnapshot | null {
  if (record.configManifestId) {
    const manifest = (state.configManifests ?? []).find(
      (m) => m.manifestId === record.configManifestId,
    );
    if (manifest) {
      return manifest.effectiveSnapshot;
    }
  }
  return record.setupSnapshot ?? null;
}

function buildManifestExtensionPoints(
  snapshot: WorkshopSetupRuntimeSnapshot,
  taskPolicies: WorkshopConfigurationManifest['extensionPoints']['task.evidence_policy']['taskPolicies'],
): WorkshopConfigurationManifest['extensionPoints'] {
  const intakeFields = snapshot.fields.filter(
    (f) => f.active && f.section === 'INTAKE' && f.type !== 'PHOTO_ATTACHMENT',
  );
  const intakeMedia = snapshot.fields.filter(
    (f) => f.active && f.section === 'INTAKE' && f.type === 'PHOTO_ATTACHMENT',
  );
  const diagnosisFields = snapshot.fields.filter((f) => f.active && f.section === 'DIAGNOSIS');
  const taskFields = snapshot.fields.filter((f) => f.active && f.section === 'TASK');
  const activeIntakeChecklist = snapshot.checklistItems.filter(
    (c) => c.active && (c.section ?? 'INTAKE') !== 'TASK',
  );
  const activeTaskChecklist = snapshot.checklistItems.filter(
    (c) => c.active && c.section === 'TASK',
  );
  const activePresets = snapshot.servicePresets.filter((p) => p.active);
  const activePackages = (snapshot.servicePackages ?? []).filter((p) => p.active);
  const activeRuleIds = [
    ...(snapshot.additionalEvidenceRules ?? []).filter((r) => r.active).map((r) => r.id),
    ...activePackages.flatMap((p) => p.additionalEvidenceRules.filter((r) => r.active).map((r) => r.id)),
  ];

  return {
    'booking.intake_form': {
      formId: 'form.booking.intake',
      versionId: snapshot.setupVersionId,
      fieldIds: intakeFields.map((f) => f.fieldId ?? f.id),
      machineKeys: intakeFields.map((f) => f.machineKey ?? f.id),
    },
    'booking.intake_checklist': {
      formId: 'form.booking.intake_checklist',
      versionId: snapshot.setupVersionId,
      itemIds: activeIntakeChecklist.map((c) => c.id),
    },
    'booking.intake_media': {
      formId: 'form.booking.intake_media',
      versionId: snapshot.setupVersionId,
      fieldIds: intakeMedia.map((f) => f.fieldId ?? f.id),
    },
    'job.diagnosis_form': {
      formId: 'form.job.diagnosis',
      versionId: snapshot.setupVersionId,
      fieldIds: diagnosisFields.map((f) => f.fieldId ?? f.id),
      machineKeys: diagnosisFields.map((f) => f.machineKey ?? f.id),
    },
    'job.estimate_presets': {
      formId: 'form.job.estimate_presets',
      versionId: snapshot.setupVersionId,
      presetIds: activePresets.map((p) => p.id),
    },
    'task.evidence_policy': {
      policyVersion: PLATFORM_POLICY_VERSION,
      taskPolicies,
    },
    'task.diagnostic_fields': {
      formId: 'form.task.diagnostic_fields',
      versionId: snapshot.setupVersionId,
      fieldIds: taskFields.map((f) => f.fieldId ?? f.id),
      machineKeys: taskFields.map((f) => f.machineKey ?? f.id),
    },
    'task.repair_checklist': {
      formId: 'form.task.repair_checklist',
      versionId: snapshot.setupVersionId,
      itemIds: activeTaskChecklist.map((c) => c.id),
    },
    'services.packages': {
      versionId: snapshot.setupVersionId,
      packageIds: activePackages.map((p) => p.id),
      additionalRuleIds: Array.from(new Set(activeRuleIds)),
    },
    'qc.review_checklist': {
      policyVersion: PLATFORM_POLICY_VERSION,
      independentQcRequired: true,
    },
    'delivery.handover_checklist': {
      policyVersion: PLATFORM_POLICY_VERSION,
      releaseGateInvariants: 8,
    },
    'report.passport_template': {
      policyVersion: PLATFORM_POLICY_VERSION,
      customerOptInDefaultOff: true,
    },
  };
}

export function createInitialBookingManifest(params: {
  trace: WorkshopSetupEffectiveResponse;
  tenantId: string;
  branchId: string;
  serviceType: string;
  bookingId: string;
  actorId: string;
  now: string;
}): WorkshopConfigurationManifest {
  const { trace, tenantId, branchId, serviceType, bookingId, actorId, now } = params;
  const snapshot = trace.effective;
  return {
    manifestId: crypto.randomUUID(),
    manifestRevision: 1,
    previousManifestId: null,
    tenantId,
    branchId,
    serviceType,
    bookingId,
    jobId: null,
    estimateVersion: null,
    createdAt: now,
    createdBy: actorId,
    reason: 'BOOKING_CREATED',
    platformPolicyVersion: PLATFORM_POLICY_VERSION,
    resolvedFromVersionId: snapshot.setupVersionId,
    resolvedFromSeriesId: snapshot.seriesId,
    resolvedFromVersionNumber: snapshot.setupVersionNumber,
    mergeModeApplied: snapshot.mergeModeApplied ?? 'LEGACY_REPLACE',
    dependencyDigest: trace.dependencyDigest,
    dependencyVersions: structuredClone(trace.dependencies),
    extensionPoints: buildManifestExtensionPoints(snapshot, []),
    effectiveSnapshot: structuredClone(snapshot),
  };
}

export function createSuccessorManifestForApproval(params: {
  state: StoreState;
  priorManifest: WorkshopConfigurationManifest | null;
  fallbackSnapshot: WorkshopSetupRuntimeSnapshot;
  jobId: string;
  bookingId: string | null;
  branchId: string;
  serviceType: string;
  estimateVersion: number;
  taskPolicies: WorkshopConfigurationManifest['extensionPoints']['task.evidence_policy']['taskPolicies'];
  actorId: string;
  now: string;
  manifestId?: string;
}): WorkshopConfigurationManifest {
  const {
    state,
    priorManifest,
    fallbackSnapshot,
    jobId,
    bookingId,
    branchId,
    serviceType,
    estimateVersion,
    taskPolicies,
    actorId,
    now,
    manifestId,
  } = params;

  const baseSnapshot = priorManifest ? priorManifest.effectiveSnapshot : fallbackSnapshot;
  const baseDeps = priorManifest
    ? priorManifest.dependencyVersions
    : computeScopeDependencies(state, branchId, serviceType).dependencies;

  // Keep setup dependencies from the pinned job/booking plus exact approved task template hashes
  const setupAndPolicyDeps = baseDeps.filter((d) => d.kind !== 'EVIDENCE_TEMPLATE');
  const templateDeps: WorkshopDependencyRef[] = taskPolicies.map((tp) => ({
    kind: 'EVIDENCE_TEMPLATE',
    repairType: tp.repairType,
    versionId: tp.repairType,
    versionNumber: tp.templateVersion,
    sha256: tp.templateSha256,
  }));
  const dependencyVersions = [...structuredClone(setupAndPolicyDeps), ...templateDeps];
  const dependencyDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify(dependencyVersions))
    .digest('hex');

  return {
    manifestId: manifestId ?? crypto.randomUUID(),
    manifestRevision: priorManifest ? priorManifest.manifestRevision + 1 : 1,
    previousManifestId: priorManifest ? priorManifest.manifestId : null,
    tenantId: state.branches.find((b) => b.id === branchId)?.tenantId ?? state.tenantId,
    branchId,
    serviceType,
    bookingId,
    jobId,
    estimateVersion,
    createdAt: now,
    createdBy: actorId,
    reason: 'ESTIMATE_APPROVED',
    platformPolicyVersion: PLATFORM_POLICY_VERSION,
    resolvedFromVersionId: baseSnapshot.setupVersionId,
    resolvedFromSeriesId: baseSnapshot.seriesId,
    resolvedFromVersionNumber: baseSnapshot.setupVersionNumber,
    mergeModeApplied: baseSnapshot.mergeModeApplied ?? 'LEGACY_REPLACE',
    dependencyDigest,
    dependencyVersions,
    extensionPoints: buildManifestExtensionPoints(baseSnapshot, taskPolicies),
    effectiveSnapshot: structuredClone(baseSnapshot),
  };
}

export function validateScopeAndService(
  state: StoreState,
  scopeType: WorkshopSetupScopeType,
  branchId: string | null | undefined,
  serviceType: string,
  companyId?: string,
): { normalizedBranchId: string | null; normalizedServiceType: string } {
  const normalizedServiceType = serviceType.trim().toUpperCase();
  if (!VALID_SERVICE_TYPE_SET.has(normalizedServiceType)) {
    throw new HttpError(
      422,
      'INVALID_SERVICE_TYPE',
      `Unsupported service type "${serviceType}". Choose an existing Z Auto service type or All services.`,
      { allowedServiceTypes: WORKSHOP_SERVICE_TYPES.map((s) => s.value) },
    );
  }

  if (scopeType === 'TENANT') {
    return { normalizedBranchId: null, normalizedServiceType };
  }

  const trimmedBranch = (branchId ?? '').trim();
  if (!trimmedBranch) {
    throw new HttpError(422, 'BRANCH_REQUIRED', 'Branch must be selected for a branch-level setup.');
  }
  const branchObj = state.branches.find((b) => b.id === trimmedBranch);
  if (!branchObj || (companyId && branchObj.tenantId !== companyId)) {
    throw new HttpError(404, 'BRANCH_NOT_FOUND', `Branch "${trimmedBranch}" was not found.`);
  }
  return { normalizedBranchId: trimmedBranch, normalizedServiceType };
}

export interface ValidateSetupContentOptions {
  companyId?: string;
  scopeType?: WorkshopSetupScopeType;
  branchId?: string | null;
  enforcePublishRequirements?: boolean;
  existingFields?: WorkshopCustomFieldDef[];
  publishedFieldIds?: Set<string>;
  existingChecklist?: WorkshopChecklistItemDef[];
  existingPresets?: WorkshopServicePreset[];
  existingPackages?: WorkshopServicePackage[];
  existingEvidenceRules?: WorkshopAdditionalEvidenceRule[];
  enforceTypeImmutability?: boolean;
}

export function collectPublishedFieldIdsForSeries(state: StoreState, seriesId: string): Set<string> {
  const result = new Set<string>();
  const seriesVersions = (state.workshopSetupVersions ?? []).filter((v) => v.seriesId === seriesId);
  const versionIds = new Set(seriesVersions.map((v) => v.id));

  for (const ver of seriesVersions) {
    for (const f of ver.fields) {
      result.add(f.id.toLowerCase());
      if (f.fieldId) result.add(f.fieldId.toLowerCase());
    }
  }

  for (const b of state.bookings ?? []) {
    if (b.setupVersionId && versionIds.has(b.setupVersionId)) {
      for (const val of b.inspection?.customFieldValues ?? []) {
        result.add(val.fieldId.toLowerCase());
      }
    }
  }

  const seriesJobIds = new Set<string>();
  for (const j of state.jobs ?? []) {
    if (j.setupVersionId && versionIds.has(j.setupVersionId)) {
      seriesJobIds.add(j.id);
      for (const val of j.customDiagnosticValues ?? []) {
        result.add(val.fieldId.toLowerCase());
      }
    }
  }

  for (const t of state.tasks ?? []) {
    if (seriesJobIds.has(t.jobId)) {
      for (const val of t.customTaskValues ?? []) {
        result.add(val.fieldId.toLowerCase());
      }
    }
  }

  return result;
}

const RESERVED_PLATFORM_REQUIREMENT_KEYS = new Set([
  'MATERIAL_ISSUE',
  'PART_CODE',
  'QC_SUPERVISOR',
]);

function normalizePresetItemsList(
  state: StoreState,
  items: WorkshopServicePresetItem[],
  containerLabel: string,
  validRepairTypes: Set<string>,
  options?: ValidateSetupContentOptions,
): WorkshopServicePresetItem[] {
  return items.map((item) => {
    const repairType = item.repairType.trim().toUpperCase();
    if (!validRepairTypes.has(repairType)) {
      throw new HttpError(
        422,
        'UNSUPPORTED_REPAIR_TEMPLATE',
        `${containerLabel} references unsupported repair template "${item.repairType}". Select an existing Z Auto repair template.`,
      );
    }
    const description = sanitizeSetupText(item.description);
    assertSafeSetupText(description, `Item description in ${containerLabel}`);

    const defaultParts: WorkshopServicePresetPart[] = (item.defaultParts ?? []).map((p) => {
      const sku = sanitizeSetupText(p.sku).toUpperCase();
      if (!sku) {
        throw new HttpError(422, 'INVALID_PRESET_PART', `Default part SKU in ${containerLabel} cannot be empty.`);
      }
      assertSafeSetupText(sku, `Part SKU in ${containerLabel}`);
      if (!Number.isInteger(p.qty) || p.qty <= 0) {
        throw new HttpError(422, 'INVALID_PRESET_PART', `Quantity for SKU "${sku}" in ${containerLabel} must be a positive integer.`);
      }
      if (options?.scopeType === 'TENANT') {
        throw new HttpError(
          422,
          'SCOPE_BOUNDARY_VIOLATION',
          `Company-wide (tenant) setup cannot embed branch inventory SKU "${sku}" in ${containerLabel}. Remove default parts or configure at branch scope.`,
          { sku },
        );
      }
      if (
        options?.scopeType === 'BRANCH' &&
        options.branchId &&
        state.inventory.length > 0 &&
        !state.inventory.some((i) => i.branchId === options.branchId && i.sku === sku)
      ) {
        throw new HttpError(
          422,
          'UNKNOWN_BRANCH_SKU',
          `Preset SKU "${sku}" does not exist in branch ${options.branchId} inventory.`,
          { sku, branchId: options.branchId },
        );
      }
      return {
        sku,
        qty: Math.round(p.qty),
        ...(p.unitPricePaise !== undefined && p.unitPricePaise !== null
          ? { unitPricePaise: Math.max(0, Math.round(p.unitPricePaise)) }
          : {}),
      };
    });

    const noPartsRequired = Boolean(item.noPartsRequired);
    if (noPartsRequired && defaultParts.length > 0) {
      throw new HttpError(
        422,
        'INVALID_PARTS_CONFIG',
        `${containerLabel} (${repairType}) cannot mark "No parts required" while also specifying default parts.`,
      );
    }

    return {
      repairType,
      description,
      defaultLabourPaise:
        item.defaultLabourPaise === null || item.defaultLabourPaise === undefined
          ? null
          : Math.round(item.defaultLabourPaise),
      estimatedDurationMinutes:
        item.estimatedDurationMinutes === null || item.estimatedDurationMinutes === undefined
          ? null
          : Math.round(item.estimatedDurationMinutes),
      noPartsRequired,
      ...(defaultParts.length > 0 ? { defaultParts } : {}),
    };
  });
}

function normalizeAdditionalEvidenceRulesList(
  rules: WorkshopAdditionalEvidenceRule[],
  priorMap: Map<string, WorkshopAdditionalEvidenceRule>,
  validRepairTypes: Set<string>,
  scopeType: WorkshopSetupScopeType | undefined,
  contextLabel: string,
): WorkshopAdditionalEvidenceRule[] {
  const seenIds = new Set<string>();
  const seenRepairKeyPairs = new Set<string>();
  return rules.map((raw) => {
    const id = raw.id.trim().toLowerCase();
    if (seenIds.has(id)) {
      throw new HttpError(422, 'DUPLICATE_RULE_ID', `Duplicate additional evidence rule ID "${id}" in ${contextLabel}.`);
    }
    seenIds.add(id);

    const repairType = raw.repairType.trim().toUpperCase();
    if (!validRepairTypes.has(repairType)) {
      throw new HttpError(
        422,
        'UNSUPPORTED_REPAIR_TEMPLATE',
        `Additional evidence rule "${raw.label}" references unsupported repair template "${raw.repairType}".`,
      );
    }

    const reqKey = sanitizeSetupText(raw.requirementKey).toUpperCase().replace(/\s+/g, '_');
    if (!reqKey || !/^[A-Z0-9][A-Z0-9_-]*$/.test(reqKey)) {
      throw new HttpError(
        422,
        'INVALID_REQUIREMENT_KEY',
        `Requirement key "${raw.requirementKey}" must use uppercase letters, numbers, or underscores.`,
      );
    }
    if (RESERVED_PLATFORM_REQUIREMENT_KEYS.has(reqKey)) {
      throw new HttpError(
        422,
        'PROTECTED_REQUIREMENT_KEY',
        `Requirement key "${reqKey}" is platform-protected and cannot be overridden or duplicated by custom rules.`,
      );
    }
    const pairKey = `${repairType}::${reqKey}`;
    if (seenRepairKeyPairs.has(pairKey)) {
      throw new HttpError(
        422,
        'DUPLICATE_REQUIREMENT_KEY',
        `Duplicate additional evidence key "${reqKey}" for ${repairType} in ${contextLabel}.`,
      );
    }
    seenRepairKeyPairs.add(pairKey);

    const label = sanitizeSetupText(raw.label);
    if (!label) {
      throw new HttpError(422, 'INVALID_RULE_LABEL', 'Every additional evidence rule must have a label.');
    }
    assertSafeSetupText(label, `Evidence rule label "${label}"`);

    const helperText = raw.helperText ? sanitizeSetupText(raw.helperText) : undefined;
    if (helperText) assertSafeSetupText(helperText, `Helper text for "${label}"`);

    const prior = priorMap.get(id);
    const machineKey = (prior?.machineKey ?? raw.machineKey ?? slugifySetupId(id, 'rule'))
      .trim()
      .toLowerCase();
    const defaultLayer: WorkshopPolicyLayer | undefined =
      scopeType === 'TENANT'
        ? 'COMPANY'
        : scopeType === 'BRANCH'
          ? 'BRANCH_SERVICE'
          : prior?.policyLayer ?? raw.policyLayer;

    return {
      id,
      machineKey,
      repairType,
      requirementKey: reqKey,
      type: raw.type,
      label,
      ...(helperText ? { helperText } : {}),
      required: Boolean(raw.required),
      customerDisplayAllowed: Boolean(raw.customerDisplayAllowed ?? false),
      ...(defaultLayer ? { policyLayer: defaultLayer } : {}),
      active: Boolean(raw.active),
    };
  });
}

export function validateSetupContent(
  state: StoreState,
  name: string,
  content: WorkshopSetupContent,
  options?: ValidateSetupContentOptions,
): WorkshopSetupContent {
  assertSafeSetupText(name, 'Setup name');

  const validRepairTypes = new Set(state.evidenceTemplates.map((t) => t.repairType));
  const fieldIds = new Set<string>();
  const immutableFieldIds = new Set<string>();
  const machineKeysByExt = new Set<string>();
  const mappedCoreByExt = new Set<string>();
  const coreFieldIds = new Set(CANONICAL_FIELD_CATALOG.map((c) => c.id));

  const existingFieldsById = new Map<string, WorkshopCustomFieldDef>();
  for (const ef of options?.existingFields ?? []) {
    existingFieldsById.set(ef.id.toLowerCase(), ef);
    if (ef.fieldId) existingFieldsById.set(ef.fieldId.toLowerCase(), ef);
  }
  const existingChecklistById = new Map<string, WorkshopChecklistItemDef>(
    (options?.existingChecklist ?? []).map((c) => [c.id.toLowerCase(), c]),
  );
  const existingPresetsById = new Map<string, WorkshopServicePreset>(
    (options?.existingPresets ?? []).map((p) => [p.id.toLowerCase(), p]),
  );
  const existingPackagesById = new Map<string, WorkshopServicePackage>(
    (options?.existingPackages ?? []).map((p) => [p.id.toLowerCase(), p]),
  );
  const existingRulesById = new Map<string, WorkshopAdditionalEvidenceRule>(
    (options?.existingEvidenceRules ?? []).map((r) => [r.id.toLowerCase(), r]),
  );

  const normalizedFields: WorkshopCustomFieldDef[] = content.fields.map((raw, idx) => {
    const id = raw.id.trim().toLowerCase();
    const label = sanitizeSetupText(raw.label);
    if (!label) {
      throw new HttpError(422, 'INVALID_FIELD_LABEL', 'Every custom field must have a non-empty label.');
    }
    assertSafeSetupText(label, `Field label "${label}"`);
    if (fieldIds.has(id)) {
      throw new HttpError(422, 'DUPLICATE_FIELD_ID', `Duplicate field ID "${id}" in setup.`);
    }
    fieldIds.add(id);

    const prior = existingFieldsById.get(id) ?? (raw.fieldId ? existingFieldsById.get(raw.fieldId.trim().toLowerCase()) : undefined);

    if (
      prior &&
      prior.type !== raw.type &&
      options?.enforceTypeImmutability !== false &&
      (options?.publishedFieldIds?.has(id) ||
        (prior.fieldId ? options?.publishedFieldIds?.has(prior.fieldId.toLowerCase()) : false))
    ) {
      throw new HttpError(
        422,
        'FIELD_TYPE_CHANGE_DISALLOWED',
        `Cannot change data type of published field "${label}" from ${prior.type} to ${raw.type}. Deactivate it and create a new field instead.`,
        {
          fieldId: prior.fieldId ?? prior.id,
          previousType: prior.type,
          attemptedType: raw.type,
        },
      );
    }

    const helperText = raw.helperText ? sanitizeSetupText(raw.helperText) : undefined;
    if (helperText) assertSafeSetupText(helperText, `Helper text for "${label}"`);

    const tamilLabel = raw.tamilLabel ? sanitizeSetupText(raw.tamilLabel) : undefined;
    if (tamilLabel) assertSafeSetupText(tamilLabel, `Tamil label for "${label}"`);

    const unit = raw.unit ? sanitizeSetupText(raw.unit) : undefined;
    if (unit) assertSafeSetupText(unit, `Unit for "${label}"`);

    const extMeta = validateFieldAgainstExtensionRegistry({
      label,
      section: raw.section,
      type: raw.type,
      requestedExtensionPointId: raw.extensionPointId ?? null,
      requestedCheckpoint: raw.validationCheckpoint ?? null,
    });

    // Refinement #4: assign immutable fieldId & machineKey once and never regenerate from edited labels
    const stableFieldId = (prior?.fieldId ?? raw.fieldId ?? id).trim().toLowerCase();
    const stableMachineKey = (
      prior?.machineKey ??
      raw.machineKey ??
      slugifySetupId(id, 'field')
    )
      .trim()
      .toLowerCase();

    if (immutableFieldIds.has(stableFieldId)) {
      throw new HttpError(
        422,
        'DUPLICATE_FIELD_IDENTITY',
        `Duplicate immutable field identity "${stableFieldId}" in setup.`,
      );
    }
    immutableFieldIds.add(stableFieldId);

    const extMachinePair = `${extMeta.extensionPointId}::${stableMachineKey}`;
    if (machineKeysByExt.has(extMachinePair)) {
      throw new HttpError(
        422,
        'DUPLICATE_FIELD_IDENTITY',
        `Duplicate machine key "${stableMachineKey}" on extension point "${extMeta.extensionPointId}".`,
      );
    }
    machineKeysByExt.add(extMachinePair);

    const historicalLabels = Array.from(
      new Set([
        ...(prior?.historicalLabels ?? []),
        ...(raw.historicalLabels ?? []),
        ...(prior && prior.label !== label ? [prior.label] : []),
      ]),
    );

    if (raw.type === 'NUMBER') {
      if (raw.min !== undefined && !Number.isFinite(raw.min)) {
        throw new HttpError(422, 'INVALID_FIELD_BOUNDS', `Minimum value for "${label}" must be a finite number.`);
      }
      if (raw.max !== undefined && !Number.isFinite(raw.max)) {
        throw new HttpError(422, 'INVALID_FIELD_BOUNDS', `Maximum value for "${label}" must be a finite number.`);
      }
      if (raw.min !== undefined && raw.max !== undefined && raw.min > raw.max) {
        throw new HttpError(422, 'INVALID_FIELD_BOUNDS', `Minimum value cannot exceed maximum value for "${label}".`);
      }
    }

    let normalizedOptions: WorkshopFieldOption[] | undefined = undefined;
    let choiceSource: WorkshopChoiceSourceType | undefined = undefined;
    let masterId: string | null | undefined = undefined;
    let masterVersionId: string | null | undefined = undefined;
    let masterVersionNumber: number | null | undefined = undefined;
    let parentFieldId: string | null | undefined = undefined;
    let backendEntitySource = raw.backendEntitySource ?? null;

    if (raw.type === 'SINGLE_CHOICE') {
      choiceSource = raw.choiceSource ?? 'STATIC';
      parentFieldId = raw.parentFieldId?.trim().toLowerCase() || null;

      if (Array.isArray(raw.options) && raw.options.length > 0) {
        const optIds = new Set<string>();
        normalizedOptions = raw.options.map((opt, optIdx) => {
          const oid = opt.id.trim().toLowerCase();
          const olabel = sanitizeSetupText(opt.label);
          if (!olabel) {
            throw new HttpError(422, 'INVALID_OPTION_LABEL', `Choice option label for "${label}" cannot be empty.`);
          }
          assertSafeSetupText(olabel, `Choice option for "${label}"`);
          const otamil = opt.tamilLabel ? sanitizeSetupText(opt.tamilLabel) : undefined;
          if (otamil) assertSafeSetupText(otamil, `Tamil choice option for "${label}"`);
          if (optIds.has(oid)) {
            throw new HttpError(422, 'DUPLICATE_OPTION_ID', `Duplicate option ID "${oid}" in field "${label}".`);
          }
          optIds.add(oid);
          const parentOptionIds = Array.from(
            new Set((opt.parentOptionIds ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean)),
          );
          return {
            id: oid,
            label: olabel,
            ...(otamil ? { tamilLabel: otamil } : {}),
            ...(opt.active !== undefined ? { active: opt.active } : {}),
            ...(opt.sortOrder !== undefined ? { sortOrder: opt.sortOrder } : { sortOrder: optIdx }),
            ...(parentOptionIds.length > 0 ? { parentOptionIds } : {}),
          };
        });
      }

      if (choiceSource === 'MASTER_DATA' || (choiceSource === 'DEPENDENT' && raw.masterId?.trim())) {
        const requestedMasterId = raw.masterId?.trim() || '';
        if (!requestedMasterId) {
          throw new HttpError(
            422,
            'DROPDOWN_MASTER_REQUIRED',
            `Master-data field "${label}" must select a reusable Dropdown Master list.`,
          );
        }
        const resolvedCompanyId =
          options?.companyId ??
          (options?.branchId ? state.branches.find((b) => b.id === options.branchId)?.tenantId : undefined) ??
          state.tenantId;
        const masterSeries = (state.dropdownMasterSeries ?? []).find(
          (m) => m.id === requestedMasterId && m.tenantId === resolvedCompanyId && m.status === 'ACTIVE',
        );
        if (!masterSeries) {
          throw new HttpError(
            422,
            'DROPDOWN_MASTER_NOT_FOUND',
            `Dropdown master list referenced by "${label}" was not found or is archived.`,
          );
        }
        if (options?.scopeType === 'TENANT' && masterSeries.scopeType === 'BRANCH') {
          throw new HttpError(
            422,
            'SCOPE_BOUNDARY_VIOLATION',
            `Company-wide (tenant) setup cannot reference branch-specific master list "${masterSeries.name}".`,
          );
        }
        if (
          options?.scopeType === 'BRANCH' &&
          options.branchId &&
          masterSeries.scopeType === 'BRANCH' &&
          masterSeries.branchId !== options.branchId
        ) {
          throw new HttpError(
            422,
            'SCOPE_BOUNDARY_VIOLATION',
            `Branch setup cannot reference master list "${masterSeries.name}" owned by another branch ("${masterSeries.branchId}").`,
          );
        }

        const activeVer = masterSeries.activePublishedVersionId
          ? (state.dropdownMasterVersions ?? []).find((v) => v.id === masterSeries.activePublishedVersionId) ?? null
          : null;
        if (options?.enforcePublishRequirements && raw.active && !activeVer) {
          throw new HttpError(
            422,
            'MASTER_DATA_NOT_PUBLISHED',
            `Dropdown master list "${masterSeries.name}" referenced by "${label}" must be published before publishing this form.`,
          );
        }
        masterId = masterSeries.id;
        masterVersionId = activeVer?.id ?? null;
        masterVersionNumber = activeVer?.versionNumber ?? null;
      } else if (choiceSource === 'BACKEND_ENTITY') {
        if (!backendEntitySource) {
          throw new HttpError(
            422,
            'BACKEND_ENTITY_SOURCE_REQUIRED',
            `Backend-driven dropdown "${label}" must select an authorized Z Auto data source.`,
          );
        }
      } else if (choiceSource === 'DEPENDENT') {
        if (!parentFieldId) {
          throw new HttpError(
            422,
            'PARENT_FIELD_REQUIRED',
            `Dependent dropdown "${label}" must select a parent Single Choice field.`,
          );
        }
        const hasInline = Boolean(normalizedOptions && normalizedOptions.length > 0);
        if (!raw.masterId?.trim() && !backendEntitySource && !hasInline) {
          throw new HttpError(
            422,
            'OPTIONS_REQUIRED',
            `Dependent dropdown "${label}" must specify inline dependent options, a master list, or a backend data source.`,
          );
        }
      } else {
        // STATIC
        if (!normalizedOptions || normalizedOptions.length === 0) {
          throw new HttpError(
            422,
            'OPTIONS_REQUIRED',
            `Single-choice field "${label}" must define at least one choice option.`,
          );
        }
      }
    }

    const mappedCoreFieldId = raw.mappedCoreFieldId?.trim() || null;
    if (mappedCoreFieldId) {
      if (!coreFieldIds.has(mappedCoreFieldId)) {
        throw new HttpError(
          422,
          'UNKNOWN_CORE_FIELD',
          `Mapped core field "${mappedCoreFieldId}" does not exist in Z Auto.`,
        );
      }
      const coreKey = `${extMeta.extensionPointId}::${mappedCoreFieldId.toLowerCase()}`;
      if (mappedCoreByExt.has(coreKey)) {
        throw new HttpError(
          422,
          'DUPLICATE_FIELD_IDENTITY',
          `Canonical core field "${mappedCoreFieldId}" is mapped more than once on "${extMeta.extensionPointId}".`,
        );
      }
      mappedCoreByExt.add(coreKey);
    }

    // Diagnosis fields cannot block intake (requiredAtIntake stays false) while allowing diagnosis-checkpoint required
    const requiredAtIntake = raw.section === 'INTAKE' ? Boolean(raw.requiredAtIntake) : false;
    const requiredAtSection =
      raw.section === 'INTAKE' ? requiredAtIntake : Boolean(raw.required ?? false);
    const customerDisplayAllowed = Boolean(raw.customerDisplayAllowed ?? false);
    const defaultLayer: WorkshopPolicyLayer | undefined =
      options?.scopeType === 'TENANT'
        ? 'COMPANY'
        : options?.scopeType === 'BRANCH'
          ? 'BRANCH_SERVICE'
          : prior?.policyLayer ?? raw.policyLayer;

    const sanitizeRuleGroup = (
      grp: WorkshopFieldRuleGroup | null | undefined,
      ruleLabel: string,
    ): WorkshopFieldRuleGroup | null => {
      if (!grp || !Array.isArray(grp.clauses) || grp.clauses.length === 0) return null;
      return {
        combinator: grp.combinator === 'OR' ? 'OR' : 'AND',
        ...(grp.behavior ? { behavior: grp.behavior } : {}),
        clauses: grp.clauses.map((cl) => {
          let cleanedVal = cl.value;
          if (typeof cleanedVal === 'string') {
            cleanedVal = sanitizeSetupText(cleanedVal);
            assertSafeSetupText(cleanedVal, `${ruleLabel} condition value for "${label}"`);
          }
          return {
            id: cl.id.trim(),
            sourceFieldId: cl.sourceFieldId.trim().toLowerCase(),
            operator: cl.operator,
            ...(cleanedVal !== undefined ? { value: cleanedVal } : {}),
          };
        }),
      };
    };

    const visibilityRule = sanitizeRuleGroup(raw.visibilityRule, 'Visibility rule');
    const requiredRule = sanitizeRuleGroup(raw.requiredRule, 'Required rule');

    const applicableRepairTypes = Array.from(
      new Set((raw.applicableRepairTypes ?? []).map((r) => r.trim().toUpperCase()).filter(Boolean)),
    );
    for (const rt of applicableRepairTypes) {
      if (!validRepairTypes.has(rt)) {
        throw new HttpError(
          422,
          'UNSUPPORTED_REPAIR_TEMPLATE',
          `Field "${label}" references unsupported repair template "${rt}".`,
        );
      }
    }

    return {
      id,
      fieldId: stableFieldId,
      machineKey: stableMachineKey,
      formId: extMeta.formId,
      extensionPointId: extMeta.extensionPointId,
      label,
      ...(tamilLabel ? { tamilLabel } : {}),
      ...(historicalLabels.length > 0 ? { historicalLabels } : {}),
      ...(helperText ? { helperText } : {}),
      section: raw.section,
      type: raw.type,
      ...(raw.type === 'NUMBER' && unit ? { unit } : {}),
      ...(raw.type === 'NUMBER' && raw.min !== undefined ? { min: raw.min } : {}),
      ...(raw.type === 'NUMBER' && raw.max !== undefined ? { max: raw.max } : {}),
      ...(normalizedOptions ? { options: normalizedOptions } : {}),
      ...(raw.type === 'SINGLE_CHOICE' && choiceSource ? { choiceSource } : {}),
      ...(raw.type === 'SINGLE_CHOICE' && masterId ? { masterId } : {}),
      ...(raw.type === 'SINGLE_CHOICE' && masterVersionId ? { masterVersionId } : {}),
      ...(raw.type === 'SINGLE_CHOICE' && masterVersionNumber ? { masterVersionNumber } : {}),
      ...(raw.type === 'SINGLE_CHOICE' && parentFieldId ? { parentFieldId } : {}),
      ...(raw.type === 'SINGLE_CHOICE' && backendEntitySource ? { backendEntitySource } : {}),
      requiredAtIntake,
      ...(raw.section === 'DIAGNOSIS' || raw.section === 'TASK'
        ? { required: requiredAtSection }
        : {}),
      validationCheckpoint: extMeta.validationCheckpoint,
      allowNotApplicable: Boolean(raw.allowNotApplicable),
      customerDisplayAllowed,
      ...(raw.lockedPrivacy ? { lockedPrivacy: true } : {}),
      ...(raw.lockedRequired ? { lockedRequired: true } : {}),
      ...(defaultLayer ? { policyLayer: defaultLayer } : {}),
      dataClassification:
        raw.dataClassification ??
        (customerDisplayAllowed
          ? 'CUSTOMER_VISIBLE'
          : raw.section === 'DIAGNOSIS' || raw.section === 'TASK'
            ? 'INTERNAL_TECHNICAL'
            : 'PRIVATE_OPERATIONAL'),
      order: Number.isFinite(raw.order) ? raw.order : idx,
      active: Boolean(raw.active),
      mappedCoreFieldId,
      ...(applicableRepairTypes.length > 0 ? { applicableRepairTypes } : {}),
      ...(visibilityRule ? { visibilityRule } : {}),
      ...(requiredRule ? { requiredRule } : {}),
    };
  });

  const parentChildErrors = validateDropdownParentChildFields(normalizedFields);
  if (parentChildErrors.length > 0) {
    const first = parentChildErrors[0];
    throw new HttpError(422, first.code, first.message, {
      fieldId: first.fieldId,
      parentChildErrors,
    });
  }

  // Build static + master choice lookup so conditional rules referencing MASTER_DATA/DEPENDENT/BACKEND_ENTITY work seamlessly
  const resolvedChoicesByFieldId: Record<string, WorkshopFieldOption[]> = {};
  for (const nf of normalizedFields) {
    if (nf.type !== 'SINGLE_CHOICE') continue;
    if (nf.masterId) {
      const mSeries = (state.dropdownMasterSeries ?? []).find((m) => m.id === nf.masterId);
      const mVer = mSeries?.activePublishedVersionId
        ? (state.dropdownMasterVersions ?? []).find((v) => v.id === mSeries.activePublishedVersionId)
        : null;
      const items = mVer?.items ?? mSeries?.draft?.items ?? [];
      resolvedChoicesByFieldId[nf.id] = items;
    } else if (nf.options && nf.options.length > 0) {
      resolvedChoicesByFieldId[nf.id] = nf.options;
    }
  }

  const conditionErrors = validateFieldConditionalRules(normalizedFields, resolvedChoicesByFieldId);
  if (conditionErrors.length > 0) {
    const first = conditionErrors[0];
    throw new HttpError(422, first.code, first.message, {
      fieldId: first.fieldId,
      cyclePath: first.cyclePath,
      conditionErrors,
    });
  }

  const checklistIds = new Set<string>();
  const checklistMachineKeys = new Set<string>();
  const normalizedChecklist: WorkshopChecklistItemDef[] = content.checklistItems.map((raw, idx) => {
    const id = raw.id.trim().toLowerCase();
    const label = sanitizeSetupText(raw.label);
    if (!label) {
      throw new HttpError(422, 'INVALID_CHECKLIST_LABEL', 'Every checklist item must have a non-empty label.');
    }
    assertSafeSetupText(label, `Checklist label "${label}"`);
    if (checklistIds.has(id)) {
      throw new HttpError(422, 'DUPLICATE_CHECKLIST_ID', `Duplicate checklist item ID "${id}".`);
    }
    checklistIds.add(id);

    const priorChk = existingChecklistById.get(id);
    const machineKey = (priorChk?.machineKey ?? raw.machineKey ?? slugifySetupId(id, 'chk'))
      .trim()
      .toLowerCase();
    if (checklistMachineKeys.has(machineKey)) {
      throw new HttpError(
        422,
        'DUPLICATE_FIELD_IDENTITY',
        `Duplicate checklist machine key "${machineKey}" in setup.`,
      );
    }
    checklistMachineKeys.add(machineKey);

    const historicalLabels = Array.from(
      new Set([
        ...(priorChk?.historicalLabels ?? []),
        ...(raw.historicalLabels ?? []),
        ...(priorChk && priorChk.label !== label ? [priorChk.label] : []),
      ]),
    );

    const helperText = raw.helperText ? sanitizeSetupText(raw.helperText) : undefined;
    if (helperText) assertSafeSetupText(helperText, `Helper text for checklist item "${label}"`);

    const defaultLayer: WorkshopPolicyLayer | undefined =
      options?.scopeType === 'TENANT'
        ? 'COMPANY'
        : options?.scopeType === 'BRANCH'
          ? 'BRANCH_SERVICE'
          : priorChk?.policyLayer ?? raw.policyLayer;

    const checklistSection: 'INTAKE' | 'TASK' = raw.section === 'TASK' ? 'TASK' : 'INTAKE';
    const applicableRepairTypes = Array.from(
      new Set((raw.applicableRepairTypes ?? []).map((r) => r.trim().toUpperCase()).filter(Boolean)),
    );
    for (const rt of applicableRepairTypes) {
      if (!validRepairTypes.has(rt)) {
        throw new HttpError(
          422,
          'UNSUPPORTED_REPAIR_TEMPLATE',
          `Checklist item "${label}" references unsupported repair template "${rt}".`,
        );
      }
    }

    return {
      id,
      machineKey,
      formId: checklistSection === 'TASK' ? 'form.task.repair_checklist' : 'form.booking.intake_checklist',
      extensionPointId: checklistSection === 'TASK' ? 'task.repair_checklist' : 'booking.intake_checklist',
      ...(checklistSection === 'TASK' ? { section: 'TASK' as const } : {}),
      ...(applicableRepairTypes.length > 0 ? { applicableRepairTypes } : {}),
      label,
      ...(historicalLabels.length > 0 ? { historicalLabels } : {}),
      ...(helperText ? { helperText } : {}),
      requiredAtIntake: Boolean(raw.requiredAtIntake),
      allowNotApplicable: Boolean(raw.allowNotApplicable),
      customerDisplayAllowed: Boolean(raw.customerDisplayAllowed ?? false),
      ...(raw.lockedPrivacy ? { lockedPrivacy: true } : {}),
      ...(raw.lockedRequired ? { lockedRequired: true } : {}),
      ...(defaultLayer ? { policyLayer: defaultLayer } : {}),
      order: Number.isFinite(raw.order) ? raw.order : idx,
      active: Boolean(raw.active),
    };
  });

  const presetIds = new Set<string>();
  const normalizedPresets: WorkshopServicePreset[] = content.servicePresets.map((preset) => {
    const id = preset.id.trim().toLowerCase();
    const presetName = sanitizeSetupText(preset.name);
    if (!presetName) {
      throw new HttpError(422, 'INVALID_PRESET_NAME', 'Every service preset must have a name.');
    }
    assertSafeSetupText(presetName, `Preset name "${presetName}"`);
    if (presetIds.has(id)) {
      throw new HttpError(422, 'DUPLICATE_PRESET_ID', `Duplicate service preset ID "${id}".`);
    }
    presetIds.add(id);

    const priorPreset = existingPresetsById.get(id);
    const machineKey = (priorPreset?.machineKey ?? preset.machineKey ?? slugifySetupId(id, 'preset'))
      .trim()
      .toLowerCase();

    const presetService = preset.serviceType.trim().toUpperCase();
    if (!VALID_SERVICE_TYPE_SET.has(presetService)) {
      throw new HttpError(
        422,
        'INVALID_PRESET_SERVICE',
        `Service preset "${presetName}" references unsupported service type "${preset.serviceType}".`,
      );
    }

    const items = normalizePresetItemsList(
      state,
      preset.items,
      `Preset "${presetName}"`,
      validRepairTypes,
      options,
    );

    const defaultLayer: WorkshopPolicyLayer | undefined =
      options?.scopeType === 'TENANT'
        ? 'COMPANY'
        : options?.scopeType === 'BRANCH'
          ? 'BRANCH_SERVICE'
          : priorPreset?.policyLayer ?? preset.policyLayer;

    return {
      id,
      machineKey,
      formId: 'form.job.estimate_presets',
      extensionPointId: 'job.estimate_presets',
      name: presetName,
      serviceType: presetService,
      items,
      ...(defaultLayer ? { policyLayer: defaultLayer } : {}),
      active: Boolean(preset.active),
    };
  });

  const normalizedAdditionalRules = normalizeAdditionalEvidenceRulesList(
    content.additionalEvidenceRules ?? [],
    existingRulesById,
    validRepairTypes,
    options?.scopeType,
    'workshop setup',
  );

  const fieldsById = new Map(normalizedFields.map((f) => [f.id, f]));
  const checklistById = new Map(normalizedChecklist.map((c) => [c.id, c]));
  const packageIds = new Set<string>();
  const normalizedPackages: WorkshopServicePackage[] = (content.servicePackages ?? []).map((rawPkg) => {
    const id = rawPkg.id.trim().toLowerCase();
    const pkgName = sanitizeSetupText(rawPkg.name);
    if (!pkgName) {
      throw new HttpError(422, 'INVALID_PACKAGE_NAME', 'Every service package must have a name.');
    }
    assertSafeSetupText(pkgName, `Package name "${pkgName}"`);
    if (packageIds.has(id)) {
      throw new HttpError(422, 'DUPLICATE_PACKAGE_ID', `Duplicate service package ID "${id}".`);
    }
    packageIds.add(id);

    const description = rawPkg.description ? sanitizeSetupText(rawPkg.description) : undefined;
    if (description) assertSafeSetupText(description, `Package description for "${pkgName}"`);

    const pkgService = rawPkg.serviceType.trim().toUpperCase();
    if (!VALID_SERVICE_TYPE_SET.has(pkgService)) {
      throw new HttpError(
        422,
        'INVALID_PACKAGE_SERVICE',
        `Service package "${pkgName}" references unsupported service type "${rawPkg.serviceType}".`,
      );
    }

    const reqBranchId = rawPkg.branchId?.trim() || null;
    if (options?.scopeType === 'TENANT' && reqBranchId) {
      throw new HttpError(
        422,
        'SCOPE_BOUNDARY_VIOLATION',
        `Company-wide (tenant) setup cannot create branch-scoped package "${pkgName}".`,
      );
    }
    if (
      options?.scopeType === 'BRANCH' &&
      options.branchId &&
      reqBranchId &&
      reqBranchId !== options.branchId
    ) {
      throw new HttpError(
        422,
        'SCOPE_BOUNDARY_VIOLATION',
        `Branch setup cannot create package "${pkgName}" scoped to another branch ("${reqBranchId}").`,
      );
    }
    const resolvedBranchId = options?.scopeType === 'BRANCH' ? (reqBranchId ?? options.branchId ?? null) : reqBranchId;

    const repairTypes = Array.from(
      new Set(rawPkg.repairTypes.map((r) => r.trim().toUpperCase()).filter(Boolean)),
    );
    if (repairTypes.length === 0) {
      throw new HttpError(
        422,
        'REPAIR_TYPES_REQUIRED',
        `Service package "${pkgName}" must include at least one Z Auto repair template.`,
      );
    }
    for (const rt of repairTypes) {
      if (!validRepairTypes.has(rt)) {
        throw new HttpError(
          422,
          'UNSUPPORTED_REPAIR_TEMPLATE',
          `Service package "${pkgName}" references unsupported repair template "${rt}".`,
        );
      }
    }

    let vehicleFilter: WorkshopVehicleFilter | null = null;
    if (rawPkg.vehicleFilter) {
      const makes = Array.from(
        new Set((rawPkg.vehicleFilter.makes ?? []).map((m) => sanitizeSetupText(m)).filter(Boolean)),
      );
      const models = Array.from(
        new Set((rawPkg.vehicleFilter.models ?? []).map((m) => sanitizeSetupText(m)).filter(Boolean)),
      );
      const fuelTypes = Array.from(
        new Set((rawPkg.vehicleFilter.fuelTypes ?? []).map((f) => sanitizeSetupText(f).toUpperCase()).filter(Boolean)),
      );
      for (const s of [...makes, ...models, ...fuelTypes]) {
        assertSafeSetupText(s, `Vehicle filter in "${pkgName}"`);
      }
      const yearFrom = rawPkg.vehicleFilter.yearFrom ?? null;
      const yearTo = rawPkg.vehicleFilter.yearTo ?? null;
      if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
        throw new HttpError(
          422,
          'INVALID_VEHICLE_FILTER',
          `Vehicle filter in "${pkgName}" has yearFrom (${yearFrom}) greater than yearTo (${yearTo}).`,
        );
      }
      if (makes.length > 0 || models.length > 0 || fuelTypes.length > 0 || yearFrom !== null || yearTo !== null) {
        vehicleFilter = {
          ...(makes.length > 0 ? { makes } : {}),
          ...(models.length > 0 ? { models } : {}),
          ...(fuelTypes.length > 0 ? { fuelTypes } : {}),
          ...(yearFrom !== null ? { yearFrom } : {}),
          ...(yearTo !== null ? { yearTo } : {}),
        };
      }
    }

    const validateFieldRefs = (ids: string[], expectedSection: WorkshopSetupSection, groupLabel: string): string[] => {
      const out = Array.from(new Set(ids.map((fid) => fid.trim().toLowerCase()).filter(Boolean)));
      for (const fid of out) {
        const f = fieldsById.get(fid);
        if (!f || f.section !== expectedSection) {
          throw new HttpError(
            422,
            'INVALID_PACKAGE_FIELD_REF',
            `Service package "${pkgName}" references ${groupLabel} field "${fid}" which is missing or not in section ${expectedSection}.`,
          );
        }
      }
      return out;
    };

    const validateChecklistRefs = (ids: string[], expectedSection: 'INTAKE' | 'TASK', groupLabel: string): string[] => {
      const out = Array.from(new Set(ids.map((cid) => cid.trim().toLowerCase()).filter(Boolean)));
      for (const cid of out) {
        const c = checklistById.get(cid);
        if (!c || (c.section ?? 'INTAKE') !== expectedSection) {
          throw new HttpError(
            422,
            'INVALID_PACKAGE_CHECKLIST_REF',
            `Service package "${pkgName}" references ${groupLabel} checklist item "${cid}" which is missing or not in section ${expectedSection}.`,
          );
        }
      }
      return out;
    };

    const intakeFieldIds = validateFieldRefs(rawPkg.intakeFieldIds, 'INTAKE', 'intake');
    const diagnosisFieldIds = validateFieldRefs(rawPkg.diagnosisFieldIds, 'DIAGNOSIS', 'diagnosis');
    const taskFieldIds = validateFieldRefs(rawPkg.taskFieldIds, 'TASK', 'task');
    const checklistItemIds = validateChecklistRefs(rawPkg.checklistItemIds, 'INTAKE', 'intake');
    const taskChecklistItemIds = validateChecklistRefs(rawPkg.taskChecklistItemIds, 'TASK', 'task');

    const estimatePresetItems = normalizePresetItemsList(
      state,
      rawPkg.estimatePresetItems,
      `Package "${pkgName}"`,
      validRepairTypes,
      options,
    );

    const pkgRules = normalizeAdditionalEvidenceRulesList(
      rawPkg.additionalEvidenceRules,
      new Map(),
      validRepairTypes,
      options?.scopeType,
      `service package "${pkgName}"`,
    );

    const priorPkg = existingPackagesById.get(id);
    const machineKey = (priorPkg?.machineKey ?? rawPkg.machineKey ?? slugifySetupId(id, 'pkg'))
      .trim()
      .toLowerCase();
    const defaultLayer: WorkshopPolicyLayer | undefined =
      options?.scopeType === 'TENANT'
        ? 'COMPANY'
        : options?.scopeType === 'BRANCH'
          ? 'BRANCH_SERVICE'
          : priorPkg?.policyLayer ?? rawPkg.policyLayer;

    return {
      id,
      machineKey,
      name: pkgName,
      ...(description ? { description } : {}),
      active: Boolean(rawPkg.active),
      branchId: resolvedBranchId,
      serviceType: pkgService,
      vehicleFilter,
      repairTypes,
      intakeFieldIds,
      diagnosisFieldIds,
      taskFieldIds,
      checklistItemIds,
      taskChecklistItemIds,
      estimatePresetItems,
      additionalEvidenceRules: pkgRules,
      customerReportEligible: Boolean(rawPkg.customerReportEligible ?? false),
      ...(defaultLayer ? { policyLayer: defaultLayer } : {}),
    };
  });

  return {
    fields: normalizedFields.sort((a, b) => a.order - b.order),
    checklistItems: normalizedChecklist.sort((a, b) => a.order - b.order),
    servicePresets: normalizedPresets,
    ...(normalizedPackages.length > 0 ? { servicePackages: normalizedPackages } : {}),
    ...(normalizedAdditionalRules.length > 0
      ? { additionalEvidenceRules: normalizedAdditionalRules }
      : {}),
  };
}

export function vehicleMatchesPackageFilter(
  vehicle: Pick<VehicleSpec, 'make' | 'model' | 'year' | 'fuel'> | null | undefined,
  filter: WorkshopVehicleFilter | null | undefined,
): boolean {
  if (!filter) return true;
  if (!vehicle) return false;

  if (filter.makes && filter.makes.length > 0) {
    const vMake = vehicle.make.trim().toLowerCase();
    if (!filter.makes.some((m) => m.trim().toLowerCase() === vMake)) return false;
  }
  if (filter.models && filter.models.length > 0) {
    const vModel = vehicle.model.trim().toLowerCase();
    if (!filter.models.some((m) => m.trim().toLowerCase() === vModel)) return false;
  }
  if (filter.fuelTypes && filter.fuelTypes.length > 0) {
    const vFuel = vehicle.fuel.trim().toLowerCase();
    if (!filter.fuelTypes.some((f) => f.trim().toLowerCase() === vFuel)) return false;
  }
  if (filter.yearFrom !== undefined && filter.yearFrom !== null && vehicle.year < filter.yearFrom) {
    return false;
  }
  if (filter.yearTo !== undefined && filter.yearTo !== null && vehicle.year > filter.yearTo) {
    return false;
  }
  return true;
}

export function resolveApplicableServicePackages(
  snapshot: WorkshopSetupRuntimeSnapshot | null | undefined,
  branchId: string,
  serviceType: string | null | undefined,
  vehicle: Pick<VehicleSpec, 'make' | 'model' | 'year' | 'fuel'> | null | undefined,
): WorkshopServicePackage[] {
  const normalizedService = serviceType?.trim() ? serviceType.trim().toUpperCase() : ALL_SERVICES_SCOPE;
  return (snapshot?.servicePackages ?? []).filter((pkg) => {
    if (!pkg.active) return false;
    if (pkg.branchId && pkg.branchId !== branchId) return false;
    if (
      pkg.serviceType !== ALL_SERVICES_SCOPE &&
      normalizedService !== ALL_SERVICES_SCOPE &&
      pkg.serviceType !== normalizedService
    ) {
      return false;
    }
    return vehicleMatchesPackageFilter(vehicle, pkg.vehicleFilter);
  });
}

export function resolveTaskConfigSnapshotForRepairType(params: {
  snapshot: WorkshopSetupRuntimeSnapshot | null | undefined;
  manifestId: string;
  approvedEstimateVersion: number;
  repairType: string;
  appliedPackageIds?: string[];
  pinnedAt: string;
}): WorkshopTaskConfigSnapshot {
  const { snapshot, manifestId, approvedEstimateVersion, repairType, appliedPackageIds, pinnedAt } = params;
  const normalizedRt = repairType.trim().toUpperCase();
  const appliedSet = new Set((appliedPackageIds ?? []).map((p) => p.trim().toLowerCase()));
  const matchingPackages = (snapshot?.servicePackages ?? []).filter(
    (pkg) =>
      pkg.active &&
      appliedSet.has(pkg.id.toLowerCase()) &&
      (pkg.repairTypes.includes(normalizedRt) ||
        pkg.estimatePresetItems.some((item) => item.repairType.toUpperCase() === normalizedRt)),
  );

  const pkgTaskFieldIds = new Set(matchingPackages.flatMap((p) => p.taskFieldIds));
  const pkgTaskChecklistIds = new Set(matchingPackages.flatMap((p) => p.taskChecklistItemIds));

  const taskFields = (snapshot?.fields ?? [])
    .filter((f) => {
      if (!f.active || f.section !== 'TASK') return false;
      if (f.applicableRepairTypes && f.applicableRepairTypes.length > 0) {
        return f.applicableRepairTypes.some((rt) => rt.toUpperCase() === normalizedRt);
      }
      return true;
    })
    .map((f) => structuredClone(f));

  const taskChecklistItems = (snapshot?.checklistItems ?? [])
    .filter((c) => {
      if (!c.active || c.section !== 'TASK') return false;
      if (c.applicableRepairTypes && c.applicableRepairTypes.length > 0) {
        return c.applicableRepairTypes.some((rt) => rt.toUpperCase() === normalizedRt);
      }
      return true;
    })
    .map((c) => structuredClone(c));

  const neededMasterIds = new Set(collectReferencedMasterIds(taskFields));
  const pinnedDropdownMasters = (snapshot?.pinnedDropdownMasters ?? [])
    .filter((m) => neededMasterIds.has(m.masterId))
    .map((m) => structuredClone(m));

  const ruleMap = new Map<string, WorkshopAdditionalEvidenceRule>();
  for (const rule of snapshot?.additionalEvidenceRules ?? []) {
    if (!rule.active || rule.repairType.toUpperCase() !== normalizedRt) continue;
    ruleMap.set(rule.requirementKey.toUpperCase(), structuredClone(rule));
  }
  for (const pkg of matchingPackages) {
    for (const rule of pkg.additionalEvidenceRules) {
      if (!rule.active || rule.repairType.toUpperCase() !== normalizedRt) continue;
      ruleMap.set(rule.requirementKey.toUpperCase(), structuredClone(rule));
    }
  }

  return {
    manifestId,
    approvedEstimateVersion,
    repairType: normalizedRt,
    ...(matchingPackages.length > 0
      ? {
          appliedPackageIds: matchingPackages.map((p) => p.id),
          appliedPackageNames: matchingPackages.map((p) => p.name),
        }
      : {}),
    taskFields,
    taskChecklistItems,
    pinnedDropdownMasters,
    additionalEvidenceRules: Array.from(ruleMap.values()),
    pinnedAt,
  };
}

function buildRuleValuesMapFromInputs(
  inputs: WorkshopCustomFieldValueInput[] | undefined,
): Record<string, FieldRuleInputValue | undefined> {
  const map: Record<string, FieldRuleInputValue | undefined> = {};
  for (const inp of inputs ?? []) {
    map[inp.fieldId] = {
      value: inp.value ?? null,
      ...(inp.attachmentId ? { attachmentId: inp.attachmentId } : {}),
      ...(inp.notApplicable ? { notApplicable: true } : {}),
    };
  }
  return map;
}

export function validateCustomFieldValuesForSection(params: {
  snapshot: WorkshopSetupRuntimeSnapshot | null | undefined;
  section: WorkshopSetupSection;
  defsOverride?: WorkshopCustomFieldDef[];
  inputs: WorkshopCustomFieldValueInput[] | undefined;
  actorId: string;
  now: string;
  enforceRequired: boolean;
  checkpointFilter?: WorkshopValidationCheckpoint | 'ALL';
  existingValues?: WorkshopCustomFieldValue[];
  bookingAttachments?: IntakeAttachment[];
  state?: StoreState;
  branchId?: string;
  actorUser?: PublicUser;
}): WorkshopCustomFieldValue[] {
  const {
    snapshot,
    section,
    defsOverride,
    inputs,
    actorId,
    now,
    enforceRequired,
    checkpointFilter,
    existingValues,
    bookingAttachments,
    state,
    branchId,
    actorUser,
  } = params;
  const defs = (defsOverride ?? snapshot?.fields ?? []).filter(
    (f) => f.active && f.section === section,
  );
  const defsById = new Map(defs.map((d) => [d.id, d]));

  const ruleValuesMap = buildRuleValuesMapFromInputs(inputs);
  const evaluatedStates = evaluateCustomFieldsState(defs, ruleValuesMap);

  const isCheckpointApplicable = (def: WorkshopCustomFieldDef): boolean => {
    if (!checkpointFilter || checkpointFilter === 'ALL') return true;
    const cp =
      def.validationCheckpoint ??
      (def.section === 'INTAKE'
        ? 'COMPLETE_INTAKE_INSPECTION'
        : def.section === 'TASK'
          ? 'BEFORE_TASK_COMPLETE'
          : 'PATCH_JOB_DIAGNOSIS');
    return cp === checkpointFilter;
  };

  if (!inputs || inputs.length === 0) {
    if (enforceRequired) {
      const missingReq = defs.filter(
        (d) =>
          evaluatedStates[d.id]?.visible &&
          evaluatedStates[d.id]?.required &&
          isCheckpointApplicable(d),
      );
      if (missingReq.length > 0) {
        const fieldErrors: Record<string, string> = {};
        for (const f of missingReq) {
          fieldErrors[f.id] =
            section === 'INTAKE'
              ? `${f.label} is required during final intake inspection.`
              : section === 'TASK'
                ? `${f.label} is required to complete this repair task.`
                : `${f.label} is required before continuing.`;
        }
        throw new HttpError(
          422,
          section === 'INTAKE'
            ? 'REQUIRED_CUSTOM_FIELD_MISSING'
            : section === 'TASK'
              ? 'REQUIRED_TASK_FIELD_MISSING'
              : 'REQUIRED_DIAGNOSIS_FIELD_MISSING',
          `Please complete required ${section.toLowerCase()} field(s): ${missingReq.map((f) => f.label).join(', ')}.`,
          { missingFieldIds: missingReq.map((f) => f.id), fieldErrors },
        );
      }
    }
    return existingValues ? [...existingValues] : [];
  }

  const seenInputIds = new Set<string>();
  const validatedMap = new Map<string, WorkshopCustomFieldValue>();
  const fieldErrors: Record<string, string> = {};
  const parentChildErrorIds = new Set<string>();

  for (const input of inputs) {
    const def = defsById.get(input.fieldId);
    if (!def) {
      throw new HttpError(
        422,
        'UNKNOWN_CUSTOM_FIELD',
        `Custom field "${input.fieldId}" is not part of the pinned ${section.toLowerCase()} setup.`,
        { fieldId: input.fieldId },
      );
    }
    if (seenInputIds.has(input.fieldId)) {
      throw new HttpError(
        422,
        'DUPLICATE_CUSTOM_FIELD_VALUE',
        `Duplicate value submitted for field "${def.label}".`,
      );
    }
    seenInputIds.add(input.fieldId);

    // Hidden conditional fields are neither required nor saved as active observations
    const evalState = evaluatedStates[def.id];
    if (evalState && !evalState.visible) {
      continue;
    }

    const fieldRequiredNow = Boolean(
      enforceRequired && evalState?.required && isCheckpointApplicable(def),
    );

    if (input.notApplicable) {
      if (!def.allowNotApplicable) {
        fieldErrors[def.id] = `"Not applicable" is not enabled for ${def.label}.`;
        continue;
      }
      const naReason = sanitizeSetupText(input.naReason ?? '');
      if (naReason) assertSafeSetupText(naReason, `N/A reason for "${def.label}"`);
      if (!naReason && evalState?.required) {
        fieldErrors[def.id] = `Please enter a brief reason for marking "${def.label}" as Not applicable.`;
        continue;
      }
      validatedMap.set(def.id, {
        fieldId: def.id,
        labelSnapshot: def.label,
        section: def.section,
        type: def.type,
        value: null,
        ...(def.unit ? { unitSnapshot: def.unit } : {}),
        notApplicable: true,
        ...(naReason ? { naReason } : {}),
        customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
        recordedAt: now,
        recordedBy: actorId,
      });
      continue;
    }

    const rawVal = input.value;
    if (def.type === 'PHOTO_ATTACHMENT') {
      const candidateId =
        typeof input.attachmentId === 'string' && input.attachmentId.trim()
          ? input.attachmentId.trim()
          : typeof rawVal === 'string' && rawVal.trim()
            ? rawVal.trim()
            : '';

      if (!candidateId) {
        if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string') {
          fieldErrors[def.id] = `${def.label} must reference an uploaded intake photograph.`;
        } else if (fieldRequiredNow) {
          fieldErrors[def.id] = `${def.label} requires an uploaded arrival photograph before completing intake.`;
        }
        continue;
      }

      const matched = (bookingAttachments ?? []).find((a) => a.id === candidateId);
      if (!matched) {
        throw new HttpError(
          422,
          'INVALID_ATTACHMENT_REFERENCE',
          `Referenced photograph for "${def.label}" does not belong to this booking intake record.`,
          {
            fieldId: def.id,
            attachmentId: candidateId,
            fieldErrors: {
              [def.id]: `Referenced photograph does not belong to this booking. Please upload a photograph directly for this booking.`,
            },
          },
        );
      }

      validatedMap.set(def.id, {
        fieldId: def.id,
        labelSnapshot: def.label,
        section: def.section,
        type: def.type,
        value: matched.id,
        attachmentId: matched.id,
        customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
        recordedAt: now,
        recordedBy: actorId,
      });
      continue;
    }

    const isBlank =
      rawVal === undefined ||
      rawVal === null ||
      (typeof rawVal === 'string' && rawVal.trim() === '');

    if (isBlank) {
      if (fieldRequiredNow) {
        fieldErrors[def.id] =
          section === 'INTAKE'
            ? `${def.label} is required during final intake inspection.`
            : `${def.label} is required before continuing.`;
      }
      continue;
    }

    if (def.type === 'SHORT_TEXT' || def.type === 'LONG_TEXT') {
      if (typeof rawVal !== 'string') {
        fieldErrors[def.id] = `${def.label} must be plain text.`;
        continue;
      }
      const maxLen = def.type === 'SHORT_TEXT' ? 200 : 2000;
      const cleaned = sanitizeSetupText(rawVal);
      if (cleaned.length > maxLen) {
        fieldErrors[def.id] = `${def.label} must be ${maxLen} characters or fewer.`;
        continue;
      }
      if (hasUnsafeMarkup(cleaned)) {
        fieldErrors[def.id] = `${def.label} contains disallowed HTML or script content.`;
        continue;
      }
      validatedMap.set(def.id, {
        fieldId: def.id,
        labelSnapshot: def.label,
        section: def.section,
        type: def.type,
        value: cleaned,
        customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
        recordedAt: now,
        recordedBy: actorId,
      });
    } else if (def.type === 'NUMBER') {
      const parsedNum =
        typeof rawVal === 'number'
          ? rawVal
          : typeof rawVal === 'string'
            ? Number(rawVal)
            : NaN;
      if (!Number.isFinite(parsedNum)) {
        fieldErrors[def.id] = `${def.label} must be a valid finite number.`;
        continue;
      }
      if (def.min !== undefined && parsedNum < def.min) {
        fieldErrors[def.id] = `${def.label} must be at least ${def.min}${def.unit ? ` ${def.unit}` : ''}.`;
        continue;
      }
      if (def.max !== undefined && parsedNum > def.max) {
        fieldErrors[def.id] = `${def.label} must be at most ${def.max}${def.unit ? ` ${def.unit}` : ''}.`;
        continue;
      }
      validatedMap.set(def.id, {
        fieldId: def.id,
        labelSnapshot: def.label,
        section: def.section,
        type: def.type,
        value: parsedNum,
        ...(def.unit ? { unitSnapshot: def.unit } : {}),
        customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
        recordedAt: now,
        recordedBy: actorId,
      });
    } else if (def.type === 'SINGLE_CHOICE') {
      if (typeof rawVal !== 'string') {
        fieldErrors[def.id] = `Please choose a valid option for ${def.label}.`;
        continue;
      }

      const parentId = def.parentFieldId?.trim() || null;
      const parentDef = parentId ? defsById.get(parentId) : undefined;
      const parentVisible = parentId ? Boolean(evaluatedStates[parentId]?.visible) : false;
      const rawParentVal = parentId && parentVisible ? ruleValuesMap[parentId]?.value : null;
      const parentStr = typeof rawParentVal === 'string' ? rawParentVal.trim() : '';

      if ((def.choiceSource === 'DEPENDENT' || parentId) && !parentStr) {
        fieldErrors[def.id] = `${def.label} requires selecting "${parentDef?.label ?? parentId}" first.`;
        parentChildErrorIds.add(def.id);
        continue;
      }

      let allowedOptions: WorkshopFieldOption[] = [];
      if (state && actorUser && branchId) {
        allowedOptions = resolveFieldChoices({
          state,
          actorUser,
          branchId,
          field: def,
          snapshot,
          parentValue: parentStr || undefined,
          includeInactive: false,
          allowLiveMasterFallback: !snapshot?.pinnedDropdownMasters,
        }).options;
      } else {
        const pinnedMaster = def.masterId
          ? snapshot?.pinnedDropdownMasters?.find((m) => m.masterId === def.masterId)
          : undefined;
        const sourceList = pinnedMaster?.items ?? def.options ?? [];
        allowedOptions = sourceList.filter((o) => {
          if (o.active === false) return false;
          if (parentId) {
            return (o.parentOptionIds ?? []).some(
              (pid) => pid.toLowerCase() === parentStr.toLowerCase(),
            );
          }
          return true;
        });
      }

      const opt = allowedOptions.find((o) => o.id === rawVal);
      if (!opt) {
        if (def.choiceSource === 'DEPENDENT' || parentId) {
          fieldErrors[def.id] = `Option "${rawVal}" is not valid for ${def.label} under the selected "${parentDef?.label ?? parentId}".`;
          parentChildErrorIds.add(def.id);
        } else {
          fieldErrors[def.id] = `Option "${rawVal}" is inactive or not valid for ${def.label}.`;
        }
        continue;
      }
      validatedMap.set(def.id, {
        fieldId: def.id,
        labelSnapshot: def.label,
        section: def.section,
        type: def.type,
        value: opt.id,
        optionLabelSnapshot: opt.label,
        customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
        recordedAt: now,
        recordedBy: actorId,
      });
    } else if (def.type === 'YES_NO_NOT_CHECKED') {
      if (typeof rawVal !== 'boolean' && rawVal !== 'NOT_CHECKED') {
        fieldErrors[def.id] = `${def.label} must be Yes, No, or Not checked.`;
        continue;
      }
      // Explicit boolean false is strictly valid; only 'NOT_CHECKED' is treated as unanswered
      if (rawVal === 'NOT_CHECKED' && fieldRequiredNow) {
        fieldErrors[def.id] = `${def.label} must be answered Yes or No before saving.`;
        continue;
      }
      validatedMap.set(def.id, {
        fieldId: def.id,
        labelSnapshot: def.label,
        section: def.section,
        type: def.type,
        value: rawVal,
        customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
        recordedAt: now,
        recordedBy: actorId,
      });
    } else if (def.type === 'DATE') {
      if (typeof rawVal !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawVal.trim())) {
        fieldErrors[def.id] = `${def.label} must be a valid date (YYYY-MM-DD).`;
        continue;
      }
      const d = new Date(`${rawVal.trim()}T00:00:00Z`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== rawVal.trim()) {
        fieldErrors[def.id] = `${def.label} is not a real calendar date.`;
        continue;
      }
      validatedMap.set(def.id, {
        fieldId: def.id,
        labelSnapshot: def.label,
        section: def.section,
        type: def.type,
        value: rawVal.trim(),
        customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
        recordedAt: now,
        recordedBy: actorId,
      });
    }
  }

  if (enforceRequired) {
    for (const def of defs) {
      const st = evaluatedStates[def.id];
      if (
        st?.visible &&
        st.required &&
        isCheckpointApplicable(def) &&
        !validatedMap.has(def.id) &&
        !fieldErrors[def.id]
      ) {
        fieldErrors[def.id] =
          section === 'INTAKE'
            ? `${def.label} is required during final intake inspection.`
            : `${def.label} is required before continuing.`;
      }
    }
  }

  const errorKeys = Object.keys(fieldErrors);
  if (errorKeys.length > 0) {
    const firstMsg = fieldErrors[errorKeys[0]];
    const code =
      errorKeys.every((k) => parentChildErrorIds.has(k))
        ? 'INVALID_PARENT_CHILD_COMBINATION'
        : 'CUSTOM_FIELD_VALIDATION_FAILED';
    throw new HttpError(422, code, firstMsg, { fieldErrors });
  }

  return Array.from(validatedMap.values());
}

export function validateDiagnosisCheckpointBeforeEstimate(params: {
  snapshot: WorkshopSetupRuntimeSnapshot | null | undefined;
  savedValues: WorkshopCustomFieldValue[] | undefined;
}): void {
  const { snapshot, savedValues } = params;
  const defs = (snapshot?.fields ?? []).filter((f) => f.active && f.section === 'DIAGNOSIS');
  if (defs.length === 0) return;

  const valMap: Record<string, FieldRuleInputValue | undefined> = {};
  const savedById = new Map((savedValues ?? []).map((v) => [v.fieldId, v]));
  for (const v of savedValues ?? []) {
    valMap[v.fieldId] = {
      value: v.value,
      ...(v.attachmentId ? { attachmentId: v.attachmentId } : {}),
      ...(v.notApplicable ? { notApplicable: true } : {}),
    };
  }

  const evaluated = evaluateCustomFieldsState(defs, valMap);
  const fieldErrors: Record<string, string> = {};
  const missingFieldIds: string[] = [];

  for (const def of defs) {
    const st = evaluated[def.id];
    if (!st?.visible || !st.required) continue;
    const cp = def.validationCheckpoint ?? 'PATCH_JOB_DIAGNOSIS';
    if (cp !== 'BEFORE_ESTIMATE' && cp !== 'PATCH_JOB_DIAGNOSIS') continue;

    const saved = savedById.get(def.id);
    if (saved?.notApplicable) continue;
    if (!saved || isValueConsideredEmpty(def.type, valMap[def.id])) {
      missingFieldIds.push(def.id);
      fieldErrors[def.id] =
        cp === 'BEFORE_ESTIMATE'
          ? `${def.label} must be recorded in Diagnosis before creating an estimate.`
          : `${def.label} is required in Diagnosis before submitting an estimate.`;
    }
  }

  if (missingFieldIds.length > 0) {
    const firstMsg = fieldErrors[missingFieldIds[0]];
    throw new HttpError(422, 'REQUIRED_DIAGNOSIS_FIELD_MISSING', firstMsg, {
      missingFieldIds,
      fieldErrors,
    });
  }
}

export function validateTaskCheckpointBeforeQc(tasks: RepairTask[]): void {
  const missingDetails: string[] = [];
  const blockers: Array<{ code: string; message: string; taskId: string }> = [];

  for (const task of tasks) {
    const snap = task.taskConfigSnapshot;
    if (!snap) continue;

    const defs = snap.taskFields.filter((f) => f.active && f.section === 'TASK');
    const savedById = new Map((task.customTaskValues ?? []).map((v) => [v.fieldId, v]));
    const valMap: Record<string, FieldRuleInputValue | undefined> = {};
    for (const v of task.customTaskValues ?? []) {
      valMap[v.fieldId] = {
        value: v.value,
        ...(v.attachmentId ? { attachmentId: v.attachmentId } : {}),
        ...(v.notApplicable ? { notApplicable: true } : {}),
      };
    }

    const evaluated = evaluateCustomFieldsState(defs, valMap);
    for (const def of defs) {
      const st = evaluated[def.id];
      if (!st?.visible || !st.required) continue;
      const cp = def.validationCheckpoint ?? 'BEFORE_TASK_COMPLETE';
      if (cp !== 'BEFORE_TASK_COMPLETE' && cp !== 'PRE_QC_SUBMIT_AND_RELEASE_GATE') continue;
      const saved = savedById.get(def.id);
      if (saved?.notApplicable) continue;
      if (!saved || isValueConsideredEmpty(def.type, valMap[def.id])) {
        const msg = `${def.label} must be recorded on task ${task.repairType} before submitting for QC.`;
        missingDetails.push(msg);
        blockers.push({
          code: 'REQUIRED_TASK_FIELD_MISSING',
          message: msg,
          taskId: task.id,
        });
      }
    }

    const savedChkById = new Map((task.taskChecklistValues ?? []).map((v) => [v.itemId, v]));
    for (const chk of snap.taskChecklistItems.filter((c) => c.active)) {
      if (!chk.requiredAtIntake) continue;
      const savedChk = savedChkById.get(chk.id);
      if (!savedChk || savedChk.status === 'NOT_CHECKED') {
        const msg = `Checklist item "${chk.label}" must be completed on task ${task.repairType} before submitting for QC.`;
        missingDetails.push(msg);
        blockers.push({
          code: 'REQUIRED_TASK_CHECKLIST_MISSING',
          message: msg,
          taskId: task.id,
        });
      }
    }
  }

  if (blockers.length > 0) {
    throw new HttpError(
      409,
      'QC_SUBMISSION_BLOCKED',
      `Cannot submit for QC: ${missingDetails[0]}`,
      { blockers },
    );
  }
}

export function validateCustomChecklistValues(params: {
  snapshot: WorkshopSetupRuntimeSnapshot | null | undefined;
  sectionFilter?: 'INTAKE' | 'TASK';
  defsOverride?: WorkshopChecklistItemDef[];
  inputs: WorkshopCustomChecklistValueInput[] | undefined;
  actorId: string;
  now: string;
  enforceRequired: boolean;
}): WorkshopCustomChecklistValue[] {
  const { snapshot, sectionFilter, defsOverride, inputs, actorId, now, enforceRequired } = params;
  const targetSection = sectionFilter ?? 'INTAKE';
  const defs = (defsOverride ?? snapshot?.checklistItems ?? []).filter(
    (c) => c.active && (c.section ?? 'INTAKE') === targetSection,
  );
  const defsById = new Map(defs.map((d) => [d.id, d]));
  const contextWord = targetSection === 'TASK' ? 'repair task completion' : 'final intake inspection';

  if (!inputs || inputs.length === 0) {
    if (enforceRequired) {
      const missingReq = defs.filter((d) => d.requiredAtIntake);
      if (missingReq.length > 0) {
        const itemErrors: Record<string, string> = {};
        for (const i of missingReq) {
          itemErrors[i.id] = `"${i.label}" is required during ${contextWord}.`;
        }
        throw new HttpError(
          422,
          targetSection === 'TASK' ? 'REQUIRED_TASK_CHECKLIST_MISSING' : 'REQUIRED_CHECKLIST_MISSING',
          `Please complete required ${targetSection === 'TASK' ? 'task' : 'intake'} checklist item(s): ${missingReq.map((i) => i.label).join(', ')}.`,
          { missingItemIds: missingReq.map((i) => i.id), itemErrors },
        );
      }
    }
    return [];
  }

  const seen = new Set<string>();
  const validated: WorkshopCustomChecklistValue[] = [];
  const itemErrors: Record<string, string> = {};

  for (const input of inputs) {
    const def = defsById.get(input.itemId);
    if (!def) {
      throw new HttpError(
        422,
        'UNKNOWN_CHECKLIST_ITEM',
        `Checklist item "${input.itemId}" is not part of the pinned ${targetSection.toLowerCase()} setup.`,
        { itemId: input.itemId },
      );
    }
    if (seen.has(input.itemId)) {
      throw new HttpError(422, 'DUPLICATE_CHECKLIST_VALUE', `Duplicate checklist entry for "${def.label}".`);
    }
    seen.add(input.itemId);

    const note = input.note ? sanitizeSetupText(input.note) : undefined;
    if (note) assertSafeSetupText(note, `Checklist note for "${def.label}"`);
    const naReason = input.naReason ? sanitizeSetupText(input.naReason) : undefined;
    if (naReason) assertSafeSetupText(naReason, `N/A reason for "${def.label}"`);

    if (input.status === 'NA' && !def.allowNotApplicable) {
      itemErrors[def.id] = `"Not applicable" is not enabled for "${def.label}".`;
      continue;
    }
    if (input.status === 'NA' && def.requiredAtIntake && !naReason) {
      itemErrors[def.id] = `Please enter a brief reason for marking "${def.label}" as Not applicable.`;
      continue;
    }
    if (input.status === 'NOT_CHECKED' && enforceRequired && def.requiredAtIntake) {
      itemErrors[def.id] = `"${def.label}" must be checked (OK or Needs attention) before saving.`;
      continue;
    }

    validated.push({
      itemId: def.id,
      labelSnapshot: def.label,
      status: input.status,
      ...(note ? { note } : {}),
      ...(input.status === 'NA' && naReason ? { naReason } : {}),
      customerDisplayAllowedSnapshot: def.customerDisplayAllowed,
      recordedAt: now,
      recordedBy: actorId,
    });
  }

  if (enforceRequired) {
    const byId = new Map(validated.map((v) => [v.itemId, v]));
    for (const def of defs) {
      if (def.requiredAtIntake && !byId.has(def.id) && !itemErrors[def.id]) {
        itemErrors[def.id] = `"${def.label}" is required during ${contextWord}.`;
      }
    }
  }

  const errorKeys = Object.keys(itemErrors);
  if (errorKeys.length > 0) {
    throw new HttpError(422, 'CHECKLIST_VALIDATION_FAILED', itemErrors[errorKeys[0]], {
      itemErrors,
    });
  }

  return validated;
}

export function computeSetupChangeSummary(
  prev: WorkshopSetupContent | null,
  next: WorkshopSetupContent,
): WorkshopSetupChangeSummary {
  const prevFields = new Map((prev?.fields ?? []).map((f) => [f.id, f]));
  const nextFields = new Map(next.fields.map((f) => [f.id, f]));
  const addedFields: string[] = [];
  const removedFields: string[] = [];
  const modifiedFields: string[] = [];

  for (const [id, nf] of nextFields.entries()) {
    const pf = prevFields.get(id);
    if (!pf) {
      addedFields.push(nf.label);
    } else if (JSON.stringify({ ...pf, order: 0 }) !== JSON.stringify({ ...nf, order: 0 })) {
      modifiedFields.push(nf.label);
    }
  }
  for (const [id, pf] of prevFields.entries()) {
    if (!nextFields.has(id)) {
      removedFields.push(pf.label);
    }
  }

  const prevChecklist = new Map((prev?.checklistItems ?? []).map((c) => [c.id, c]));
  const nextChecklist = new Map(next.checklistItems.map((c) => [c.id, c]));
  const addedChecklistItems: string[] = [];
  const removedChecklistItems: string[] = [];
  for (const [id, nc] of nextChecklist.entries()) {
    if (!prevChecklist.has(id)) addedChecklistItems.push(nc.label);
  }
  for (const [id, pc] of prevChecklist.entries()) {
    if (!nextChecklist.has(id)) removedChecklistItems.push(pc.label);
  }

  const prevPresets = new Map((prev?.servicePresets ?? []).map((p) => [p.id, p]));
  const nextPresets = new Map(next.servicePresets.map((p) => [p.id, p]));
  const addedPresets: string[] = [];
  const removedPresets: string[] = [];
  const modifiedPresets: string[] = [];
  for (const [id, np] of nextPresets.entries()) {
    const pp = prevPresets.get(id);
    if (!pp) {
      addedPresets.push(np.name);
    } else if (JSON.stringify(pp) !== JSON.stringify(np)) {
      modifiedPresets.push(np.name);
    }
  }
  for (const [id, pp] of prevPresets.entries()) {
    if (!nextPresets.has(id)) removedPresets.push(pp.name);
  }

  const prevPackages = new Map((prev?.servicePackages ?? []).map((p) => [p.id, p]));
  const nextPackages = new Map((next.servicePackages ?? []).map((p) => [p.id, p]));
  const addedPackages: string[] = [];
  const removedPackages: string[] = [];
  const modifiedPackages: string[] = [];
  for (const [id, np] of nextPackages.entries()) {
    const pp = prevPackages.get(id);
    if (!pp) {
      addedPackages.push(np.name);
    } else if (JSON.stringify(pp) !== JSON.stringify(np)) {
      modifiedPackages.push(np.name);
    }
  }
  for (const [id, pp] of prevPackages.entries()) {
    if (!nextPackages.has(id)) removedPackages.push(pp.name);
  }

  const prevRules = new Map((prev?.additionalEvidenceRules ?? []).map((r) => [r.id, r]));
  const nextRules = new Map((next.additionalEvidenceRules ?? []).map((r) => [r.id, r]));
  const addedEvidenceRules: string[] = [];
  const removedEvidenceRules: string[] = [];
  const modifiedEvidenceRules: string[] = [];
  for (const [id, nr] of nextRules.entries()) {
    const pr = prevRules.get(id);
    if (!pr) {
      addedEvidenceRules.push(nr.label);
    } else if (JSON.stringify(pr) !== JSON.stringify(nr)) {
      modifiedEvidenceRules.push(nr.label);
    }
  }
  for (const [id, pr] of prevRules.entries()) {
    if (!nextRules.has(id)) removedEvidenceRules.push(pr.label);
  }

  const totalChanges =
    addedFields.length +
    removedFields.length +
    modifiedFields.length +
    addedChecklistItems.length +
    removedChecklistItems.length +
    addedPresets.length +
    removedPresets.length +
    modifiedPresets.length +
    addedPackages.length +
    removedPackages.length +
    modifiedPackages.length +
    addedEvidenceRules.length +
    removedEvidenceRules.length +
    modifiedEvidenceRules.length;

  return {
    addedFields,
    removedFields,
    modifiedFields,
    addedChecklistItems,
    removedChecklistItems,
    addedPresets,
    removedPresets,
    modifiedPresets,
    addedPackages,
    removedPackages,
    modifiedPackages,
    addedEvidenceRules,
    removedEvidenceRules,
    modifiedEvidenceRules,
    totalChanges,
  };
}

export function formatSetupChangeSummaryText(summary: WorkshopSetupChangeSummary): string {
  const parts: string[] = [];
  if (summary.addedFields.length) parts.push(`+${summary.addedFields.length} field(s)`);
  if (summary.modifiedFields.length) parts.push(`~${summary.modifiedFields.length} field(s) edited`);
  if (summary.removedFields.length) parts.push(`-${summary.removedFields.length} field(s)`);
  if (summary.addedChecklistItems.length) parts.push(`+${summary.addedChecklistItems.length} checklist item(s)`);
  if (summary.removedChecklistItems.length) parts.push(`-${summary.removedChecklistItems.length} checklist item(s)`);
  if (summary.addedPresets.length) parts.push(`+${summary.addedPresets.length} preset(s)`);
  if (summary.modifiedPresets.length) parts.push(`~${summary.modifiedPresets.length} preset(s) edited`);
  if (summary.removedPresets.length) parts.push(`-${summary.removedPresets.length} preset(s)`);
  if (summary.addedPackages?.length) parts.push(`+${summary.addedPackages.length} service package(s)`);
  if (summary.modifiedPackages?.length) parts.push(`~${summary.modifiedPackages.length} package(s) edited`);
  if (summary.removedPackages?.length) parts.push(`-${summary.removedPackages.length} package(s)`);
  if (summary.addedEvidenceRules?.length) parts.push(`+${summary.addedEvidenceRules.length} evidence rule(s)`);
  if (summary.modifiedEvidenceRules?.length) parts.push(`~${summary.modifiedEvidenceRules.length} evidence rule(s) edited`);
  if (summary.removedEvidenceRules?.length) parts.push(`-${summary.removedEvidenceRules.length} evidence rule(s)`);
  return parts.length > 0 ? parts.join(', ') : 'Published workshop setup snapshot';
}
