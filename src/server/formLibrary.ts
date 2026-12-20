import type {
  UserRole,
  VerifiedFormCatalogEntry,
  WorkshopExtensionPointContract,
  WorkshopExtensionPointId,
  WorkshopSetupSeries,
  WorkshopSetupVersion,
} from '../shared/types.ts';
import type { StoreState } from './schema.ts';
import { EXTENSION_POINT_REGISTRY } from './extensionRegistry.ts';

interface StaticFormMetadata {
  formId: string;
  extensionPointId: WorkshopExtensionPointId | null;
  displayName: string;
  purpose: string;
  workflowModule: VerifiedFormCatalogEntry['workflowModule'];
  workflowStageLabel: string;
  supportedScopeLabel: string;
  customizability: VerifiedFormCatalogEntry['customizability'];
  customizationSummary: string;
  protectedBoundaries: string[];
  validationCheckpoint: string;
}

const VERIFIED_CORE_PROTECTED_FORMS: StaticFormMetadata[] = [
  {
    formId: 'crm.customer_vehicle',
    extensionPointId: null,
    displayName: 'Customer & Vehicle Registration Profile',
    purpose: 'Core customer identity, phone contact, registration plate, make, model, year, and fuel specification.',
    workflowModule: 'CRM',
    workflowStageLabel: 'Bookings & Customer Intake',
    supportedScopeLabel: 'Platform-wide (Branch isolated)',
    customizability: 'PROTECTED',
    customizationSummary:
      'Locked system form. Fields cannot be removed or modified because customer ownership, billing, and vehicle similarity matching depend on them.',
    protectedBoundaries: [
      'Customer name, contact phone, vehicle registration, make, model, and year are mandatory canonical fields.',
      'Reused automatically by blank-form import mapping instead of creating duplicate fields.',
    ],
    validationCheckpoint: 'ON_CUSTOMER_VEHICLE_SAVE',
  },
  {
    formId: 'intake.booking',
    extensionPointId: null,
    displayName: 'Service Booking Request',
    purpose: 'Captures appointment/walk-in details, primary complaint, complaint notes, symptom duration, and repeat-visit link.',
    workflowModule: 'INTAKE',
    workflowStageLabel: 'Booking Created -> Check-In',
    supportedScopeLabel: 'Platform-wide (Branch isolated)',
    customizability: 'PROTECTED',
    customizationSummary:
      'Locked system workflow form. Selecting service type and branch here pins the active workshop configuration manifest immutably for the booking.',
    protectedBoundaries: [
      'Service type, customer complaint, and branch isolation are platform-locked.',
      'Pins the active immutable configuration manifest at booking creation.',
    ],
    validationCheckpoint: 'ON_BOOKING_CREATE',
  },
  {
    formId: 'job.customer_approval',
    extensionPointId: null,
    displayName: 'Customer Estimate Approval',
    purpose: 'Records explicit customer approval or decline against the exact versioned repair estimate before repairs begin.',
    workflowModule: 'ESTIMATE',
    workflowStageLabel: 'Estimated -> Approved',
    supportedScopeLabel: 'Platform-wide (Job Card)',
    customizability: 'PROTECTED',
    customizationSummary:
      'Locked governance form. Revising an approved estimate increments estimateVersion, creates a successor immutable manifest, and requires fresh customer approval.',
    protectedBoundaries: [
      'Cannot start repairs or issue parts without approved estimate.',
      'Creates immutable successor manifest for repair tasks on approval.',
    ],
    validationCheckpoint: 'ESTIMATE_APPROVAL',
  },
  {
    formId: 'job.assignment_and_parts',
    extensionPointId: null,
    displayName: 'Technician Assignment & Parts Allocation',
    purpose: 'Assigns bay and owning technician, issues inventory SKUs, or records explicit No Parts Needed decision.',
    workflowModule: 'REPAIR_EXECUTION',
    workflowStageLabel: 'Approved -> Assigned -> Parts Ready',
    supportedScopeLabel: 'Platform-wide (Branch inventory)',
    customizability: 'PROTECTED',
    customizationSummary:
      'Locked operational form. Technician ownership here is enforced independently against QC reviewers, and inventory reservations remain server-validated.',
    protectedBoundaries: [
      'Only the assigned technician may log repair progress and complete tasks.',
      'Inventory reservations check branch stock atomically.',
    ],
    validationCheckpoint: 'ASSIGN_AND_ALLOCATE',
  },
  {
    formId: 'job.task_completion',
    extensionPointId: null,
    displayName: 'Repair Task Completion & Work Log',
    purpose: 'Records actual repair work performed, parts consumed, work logs, and linked verified proof per approved estimate task.',
    workflowModule: 'REPAIR_EXECUTION',
    workflowStageLabel: 'In Repair -> QC Pending',
    supportedScopeLabel: 'Platform-wide (Per RepairTask)',
    customizability: 'PROTECTED',
    customizationSummary:
      'Locked technician execution form. Task completion and QC submission stay blocked until all mandatory non-QC task proofs pass.',
    protectedBoundaries: [
      'Every task checks its own pinned evidence requirements.',
      'Intake arrival photographs never count as repair proof.',
    ],
    validationCheckpoint: 'COMPLETE_TASK_AND_PRE_QC',
  },
  {
    formId: 'billing.invoice_payment',
    extensionPointId: null,
    displayName: 'Invoice Issuance & Manual Payment Recording',
    purpose: 'Generates immutable invoice from the approved estimate and records verified payment prior to vehicle release.',
    workflowModule: 'RELEASE_BILLING',
    workflowStageLabel: 'QC Passed -> Billed -> Paid',
    supportedScopeLabel: 'Platform-wide (Job Card)',
    customizability: 'PROTECTED',
    customizationSummary:
      'Locked financial governance form. Invoice amounts are strictly recomputed from approved server-side paise totals.',
    protectedBoundaries: [
      'Requires QC_PASSED and matches current approved estimate version.',
      'Payment verification is one of the 8 release gate invariants.',
    ],
    validationCheckpoint: 'BILLING_AND_PAYMENT',
  },
  {
    formId: 'followup.feedback_and_repeat',
    extensionPointId: null,
    displayName: 'Customer Follow-up & Repeat Assessment',
    purpose: 'Captures post-delivery feedback and manager repeat-repair triage without silently altering delivered historical jobs.',
    workflowModule: 'FOLLOW_UP',
    workflowStageLabel: 'Delivered -> Post-Delivery Follow-up',
    supportedScopeLabel: 'Platform-wide (Manager Review)',
    customizability: 'PROTECTED',
    customizationSummary:
      'Locked quality-loop form. Repeat assessments require Manager/Admin review and preserve immutable historical Repair Passports.',
    protectedBoundaries: [
      'Only Manager or Admin can confirm repeat complaints or exclude cases.',
      'Delivered Repair Passports remain historically intact.',
    ],
    validationCheckpoint: 'POST_DELIVERY_FOLLOWUP',
  },
];

function mapExtensionPointToCatalogMeta(
  ep: WorkshopExtensionPointContract,
): StaticFormMetadata {
  switch (ep.extensionPointId) {
    case 'booking.intake_form':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'INTAKE',
        workflowStageLabel: 'Check-In -> Intake Inspection',
        supportedScopeLabel: 'Tenant-wide or Branch + Service',
        customizability: 'CONFIGURABLE',
        customizationSummary:
          'Add, edit, reorder, and set visibility or required conditions on custom intake fields (core odometer, fuel level, and notes stay locked).',
        protectedBoundaries: [
          'Core odometer, fuel level, and condition notes remain locked.',
          'Custom fields default to internal-only (customer opt-in off).',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'booking.intake_checklist':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'INTAKE',
        workflowStageLabel: 'Check-In -> Intake Inspection',
        supportedScopeLabel: 'Tenant-wide or Branch + Service',
        customizability: 'CONFIGURABLE',
        customizationSummary:
          'Add, reorder, mark required, or toggle N/A and customer display on arrival checklist checks.',
        protectedBoundaries: [
          'Built-in baseline arrival checklist stays intact.',
          'Intake checklists never satisfy mandatory repair proof or QC.',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'booking.intake_media':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'INTAKE',
        workflowStageLabel: 'Check-In -> Intake Inspection',
        supportedScopeLabel: 'Tenant-wide or Branch + Service',
        customizability: 'PARTIALLY_PROTECTED',
        customizationSummary:
          'Configure arrival photo upload slots (optional or required at intake, plus visibility conditions). Storage, PNG/JPEG validation, and non-proof boundary are locked.',
        protectedBoundaries: [
          'Only PNG/JPEG images up to 5 MiB stored with SHA-256 verification.',
          'Intake photographs can NEVER satisfy repair task proof or QC requirements.',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'job.diagnosis_form':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'DIAGNOSIS',
        workflowStageLabel: 'Job Card -> Diagnosis (or Before Estimate)',
        supportedScopeLabel: 'Tenant-wide or Branch + Service',
        customizability: 'CONFIGURABLE',
        customizationSummary:
          'Add technical diagnostic fields, numeric bounds, conditional rules, and choose PATCH_JOB_DIAGNOSIS or BEFORE_ESTIMATE checkpoints.',
        protectedBoundaries: [
          'Diagnosis fields can never block booking intake inspection.',
          'Photo upload fields are disallowed on diagnosis forms.',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'job.estimate_presets':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'ESTIMATE',
        workflowStageLabel: 'Job Card -> Estimate Builder',
        supportedScopeLabel: 'Tenant-wide or Branch + Service',
        customizability: 'CONFIGURABLE',
        customizationSummary:
          'Define reusable service estimate packs mapped to existing governed Z Auto repair templates.',
        protectedBoundaries: [
          'Must reference existing governed Z Auto repair templates only.',
          'Advisors can edit lines; server recomputes final paise and requires customer approval.',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'report.passport_template':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'PASSPORT_REPORT',
        workflowStageLabel: 'Delivered / Repair Passport Print',
        supportedScopeLabel: 'Platform-wide + per-field Customer Opt-In',
        customizability: 'PARTIALLY_PROTECTED',
        customizationSummary:
          'Control per-field customer report visibility via the opt-in toggle in Intake and Diagnosis forms; core billing, QC, and proof blocks are locked.',
        protectedBoundaries: [
          'Customer print hides all non-opted-in custom fields and internal staff notes.',
          'Full report layout designer is excluded from Phase 3 (deferred to Phase 7).',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'task.evidence_policy':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'REPAIR_EXECUTION',
        workflowStageLabel: 'Approved -> In Repair -> QC Pending',
        supportedScopeLabel: 'Platform-governed (Immutable per Task)',
        customizability: 'PROTECTED',
        customizationSummary:
          'Locked safety policy. Task evidence requirements (including conditional MATERIAL_ISSUE / PART_CODE vs consumable and no-parts exceptions) are platform-governed.',
        protectedBoundaries: ep.protectedRequirements,
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'qc.review_checklist':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'QC_GATE',
        workflowStageLabel: 'QC Pending -> QC Passed / Rework',
        supportedScopeLabel: 'Platform-governed (Independent QC Role)',
        customizability: 'PROTECTED',
        customizationSummary:
          'Locked QC governance gate. Requires independent QC role, distinct reviewer from assigned technician, physical confirmation, and SHA-256 hash lock.',
        protectedBoundaries: ep.protectedRequirements,
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'task.diagnostic_fields':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'REPAIR_EXECUTION',
        workflowStageLabel: 'Approved Task -> In Repair -> QC Submission',
        supportedScopeLabel: 'Tenant-wide, Branch + Service, or Service Package',
        customizability: 'CONFIGURABLE',
        customizationSummary:
          'Configure per-repair-task measurement fields, dropdowns, conditional rules, and checkpoints (BEFORE_TASK_COMPLETE or PRE_QC_SUBMIT_AND_RELEASE_GATE).',
        protectedBoundaries: [
          'Pinned immutably onto each RepairTask on customer estimate approval.',
          'Photo fields are disallowed; mandatory task evidence templates remain platform-enforced.',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'task.repair_checklist':
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'REPAIR_EXECUTION',
        workflowStageLabel: 'Approved Task -> In Repair -> QC Submission',
        supportedScopeLabel: 'Tenant-wide, Branch + Service, or Service Package',
        customizability: 'CONFIGURABLE',
        customizationSummary:
          'Define technician completion checklists per repair type or service package.',
        protectedBoundaries: [
          'Pinned immutably onto each RepairTask on customer estimate approval.',
          'Task checklists never replace physical proof uploads or independent QC inspection.',
        ],
        validationCheckpoint: ep.validationCheckpoint,
      };
    case 'delivery.handover_checklist':
    default:
      return {
        formId: ep.formId,
        extensionPointId: ep.extensionPointId,
        displayName: ep.displayName,
        purpose: ep.description,
        workflowModule: 'RELEASE_BILLING',
        workflowStageLabel: 'Paid -> Vehicle Release Gate',
        supportedScopeLabel: 'Platform-governed (8 Release Invariants)',
        customizability: 'PROTECTED',
        customizationSummary:
          'Locked release gate. Verifies all 8 backend invariants before releasing a vehicle or publishing RepairCase knowledge.',
        protectedBoundaries: ep.protectedRequirements,
        validationCheckpoint: ep.validationCheckpoint,
      };
  }
}

function seriesUsesExtensionPoint(
  series: WorkshopSetupSeries,
  versionsBySeriesId: Map<string, WorkshopSetupVersion[]>,
  extId: WorkshopExtensionPointId,
): boolean {
  const activeVer = series.activePublishedVersionId
    ? (versionsBySeriesId.get(series.id) ?? []).find((v) => v.id === series.activePublishedVersionId)
    : undefined;
  const content = series.draft ?? activeVer;
  if (!content) return false;

  switch (extId) {
    case 'booking.intake_form':
      return (content.fields ?? []).some((f) => f.section === 'INTAKE' && f.type !== 'PHOTO_ATTACHMENT');
    case 'booking.intake_media':
      return (content.fields ?? []).some((f) => f.section === 'INTAKE' && f.type === 'PHOTO_ATTACHMENT');
    case 'booking.intake_checklist':
      return (content.checklistItems ?? []).some((c) => c.section !== 'TASK');
    case 'job.diagnosis_form':
      return (content.fields ?? []).some((f) => f.section === 'DIAGNOSIS');
    case 'job.estimate_presets':
      return (content.servicePresets ?? []).length > 0;
    case 'task.diagnostic_fields':
      return (content.fields ?? []).some((f) => f.section === 'TASK');
    case 'task.repair_checklist':
      return (content.checklistItems ?? []).some((c) => c.section === 'TASK');
    case 'report.passport_template':
      return (
        (content.fields ?? []).some((f) => f.customerDisplayAllowed) ||
        (content.checklistItems ?? []).some((c) => c.customerDisplayAllowed)
      );
    default:
      return false;
  }
}

/**
 * Dynamically builds the verified Form Library strictly from operational backend extension points
 * and verified core Z Auto forms. Reserved future extension points are excluded.
 */
export function buildVerifiedFormLibrary(params: {
  state: StoreState;
  visibleSeries: WorkshopSetupSeries[];
  visibleVersions: WorkshopSetupVersion[];
  actorRole: UserRole;
}): VerifiedFormCatalogEntry[] {
  const { visibleSeries, visibleVersions } = params;
  const activeSeries = visibleSeries.filter((s) => s.status === 'ACTIVE');

  const versionsBySeries = new Map<string, WorkshopSetupVersion[]>();
  for (const v of visibleVersions) {
    const arr = versionsBySeries.get(v.seriesId) ?? [];
    arr.push(v);
    versionsBySeries.set(v.seriesId, arr);
  }

  // Strictly exclude RESERVED_FUTURE extension points so unbuilt Phase 5 hooks never look editable
  const operationalExtensions = EXTENSION_POINT_REGISTRY.filter(
    (ep) => ep.availabilityStatus === 'OPERATIONAL',
  );

  const entries: VerifiedFormCatalogEntry[] = [];

  for (const ep of operationalExtensions) {
    const meta = mapExtensionPointToCatalogMeta(ep);
    const isLcncEditable =
      meta.customizability === 'CONFIGURABLE' || ep.extensionPointId === 'booking.intake_media';

    let matchingSeries: WorkshopSetupSeries[] = [];
    if (isLcncEditable || ep.extensionPointId === 'report.passport_template') {
      matchingSeries = activeSeries.filter((s) =>
        seriesUsesExtensionPoint(s, versionsBySeries, ep.extensionPointId),
      );
    }

    const matchingVersions = matchingSeries.flatMap((s) => versionsBySeries.get(s.id) ?? []);
    const sortedPublished = matchingVersions
      .filter((v) => v.status === 'PUBLISHED')
      .slice()
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    const latestVersion = sortedPublished[0] ?? null;
    const primarySeries =
      matchingSeries.find((s) => s.draft !== null) ??
      matchingSeries.find((s) => s.activePublishedVersionId !== null) ??
      matchingSeries[0] ??
      activeSeries[0] ??
      null;

    entries.push({
      formId: meta.formId,
      extensionPointId: ep.extensionPointId,
      displayName: meta.displayName,
      purpose: meta.purpose,
      workflowModule: meta.workflowModule,
      workflowStageLabel: meta.workflowStageLabel,
      supportedScopeLabel: meta.supportedScopeLabel,
      customizability: meta.customizability,
      customizationSummary: meta.customizationSummary,
      protectedBoundaries: meta.protectedBoundaries,
      permittedFieldTypes: [...ep.permittedFieldTypes],
      validationCheckpoint: meta.validationCheckpoint,
      canCreateOrEditDraft: isLcncEditable,
      hasVersionHistory: sortedPublished.length > 0,
      matchingSeriesCount: matchingSeries.length,
      publishedVersionCount: sortedPublished.length,
      draftCount: matchingSeries.filter((s) => Boolean(s.draft)).length,
      latestVersionNumber: latestVersion?.versionNumber ?? null,
      lastPublishedAt: latestVersion?.publishedAt ?? null,
      primarySeriesId: primarySeries?.id ?? null,
    });
  }

  for (const coreMeta of VERIFIED_CORE_PROTECTED_FORMS) {
    entries.push({
      formId: coreMeta.formId,
      extensionPointId: null,
      displayName: coreMeta.displayName,
      purpose: coreMeta.purpose,
      workflowModule: coreMeta.workflowModule,
      workflowStageLabel: coreMeta.workflowStageLabel,
      supportedScopeLabel: coreMeta.supportedScopeLabel,
      customizability: coreMeta.customizability,
      customizationSummary: coreMeta.customizationSummary,
      protectedBoundaries: coreMeta.protectedBoundaries,
      permittedFieldTypes: [],
      validationCheckpoint: coreMeta.validationCheckpoint,
      canCreateOrEditDraft: false,
      hasVersionHistory: false,
      matchingSeriesCount: 0,
      publishedVersionCount: 0,
      draftCount: 0,
      latestVersionNumber: null,
      lastPublishedAt: null,
      primarySeriesId: null,
    });
  }

  return entries;
}
