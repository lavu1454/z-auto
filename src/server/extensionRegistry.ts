import type {
  UserRole,
  WorkshopCustomFieldType,
  WorkshopExtensionPointContract,
  WorkshopExtensionPointId,
  WorkshopSetupSection,
  WorkshopValidationCheckpoint,
} from '../shared/types.ts';
import { HttpError } from './workflow.ts';

export const PLATFORM_POLICY_VERSION = 'platform-safety-v1';

export const WORKFLOW_STAGE_ORDER: Record<string, number> = {
  BOOKED: 10,
  CHECKED_IN: 20,
  INSPECTED: 30,
  JOB_CREATED: 40,
  ESTIMATED: 50,
  APPROVED: 60,
  ASSIGNED: 70,
  PARTS_READY: 80,
  IN_REPAIR: 90,
  QC_PENDING: 100,
  QC_REWORK: 105,
  QC_PASSED: 110,
  BILLED: 120,
  PAID: 130,
  DELIVERED: 140,
  CLOSED: 150,
};

export const CHECKPOINT_STAGE_ORDER: Record<WorkshopValidationCheckpoint, number> = {
  NONE: 0,
  COMPLETE_INTAKE_INSPECTION: 20,
  PATCH_JOB_DIAGNOSIS: 45,
  BEFORE_ESTIMATE: 50,
  ESTIMATE_SUBMISSION_AND_APPROVAL: 60,
  BEFORE_TASK_COMPLETE: 92,
  PRE_QC_SUBMIT_AND_RELEASE_GATE: 95,
  QC_REVIEW_SUBMISSION: 100,
  RELEASE_GATE_VERIFICATION: 130,
  ON_PASSPORT_READ_AND_PRINT: 140,
};

export const PLATFORM_PROTECTED_INVARIANTS = [
  'Independent QC reviewer must differ from the assigned repair technician and hold QC role.',
  'Intake arrival photographs (PHOTO_ATTACHMENT) never satisfy mandatory repair proof or QC certification.',
  'Repair task evidence templates and conditional MATERIAL_ISSUE / PART_CODE rules (preserving consumable-only and no-parts exceptions) remain platform-enforced.',
  'The 8 backend vehicle release gate checks cannot be bypassed by Workshop Settings.',
  'Custom fields and checklist items default to customerDisplayAllowed = false (opt-in only) and locked privacy cannot be weakened.',
  'Core system fields (registration, make/model, customer name/contact, odometer, fuel level, complaint, intake notes, diagnosis) remain locked and non-removable.',
];

export const EXTENSION_POINT_REGISTRY: WorkshopExtensionPointContract[] = [
  {
    extensionPointId: 'booking.intake_form',
    formId: 'form.booking.intake',
    displayName: 'Vehicle Intake Inspection Form',
    description:
      'Service-specific or branch-specific measurements and observations captured during initial check-in inspection.',
    parentEntityType: 'BOOKING',
    applicableStages: ['CHECKED_IN'],
    applicableSection: 'INTAKE',
    permittedFieldTypes: [
      'SHORT_TEXT',
      'LONG_TEXT',
      'NUMBER',
      'SINGLE_CHOICE',
      'YES_NO_NOT_CHECKED',
      'DATE',
      'PHOTO_ATTACHMENT',
    ],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'QC', 'BILLING', 'ADMIN'],
    editRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    submitRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    draftAndSubmitBehavior: 'SINGLE_INSPECTION_SUBMISSION',
    validationCheckpoint: 'COMPLETE_INTAKE_INSPECTION',
    allowedCheckpoints: ['NONE', 'COMPLETE_INTAKE_INSPECTION'],
    repeatabilityRule: 'ONE_PER_BOOKING',
    amendmentRule: 'READ_ONLY_AFTER_JOB_CREATED',
    reportVisibilityPolicy: 'OPT_IN_CUSTOMER_DISPLAY',
    knowledgeEligibilityPolicy: 'NEVER_AUTO_ELIGIBLE',
    protectedRequirements: [
      'odometerKm',
      'fuelLevel',
      'notes',
      'expectedSetupVersionId',
      'branchIsolation',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Active in Bookings Intake Inspection (POST /api/bookings/:id/inspect).',
  },
  {
    extensionPointId: 'booking.intake_checklist',
    formId: 'form.booking.intake_checklist',
    displayName: 'Vehicle Intake Inspection Checklist',
    description:
      'Configurable arrival checklist items defaulting to Not Checked, evaluated at intake inspection.',
    parentEntityType: 'BOOKING',
    applicableStages: ['CHECKED_IN'],
    applicableSection: 'INTAKE',
    permittedFieldTypes: ['YES_NO_NOT_CHECKED'],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'QC', 'BILLING', 'ADMIN'],
    editRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    submitRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    draftAndSubmitBehavior: 'SINGLE_INSPECTION_SUBMISSION',
    validationCheckpoint: 'COMPLETE_INTAKE_INSPECTION',
    allowedCheckpoints: ['NONE', 'COMPLETE_INTAKE_INSPECTION'],
    repeatabilityRule: 'ONE_PER_BOOKING',
    amendmentRule: 'READ_ONLY_AFTER_JOB_CREATED',
    reportVisibilityPolicy: 'OPT_IN_CUSTOMER_DISPLAY',
    knowledgeEligibilityPolicy: 'NEVER_AUTO_ELIGIBLE',
    protectedRequirements: ['baselineIntakeChecklist', 'naReasonWhenRequired'],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Active in Bookings Intake Inspection checklist.',
  },
  {
    extensionPointId: 'booking.intake_media',
    formId: 'form.booking.intake_media',
    displayName: 'Arrival Inspection Photographs',
    description:
      'Private SHA-256 verified arrival photos bound to booking intake fields (never treated as repair proof).',
    parentEntityType: 'BOOKING',
    applicableStages: ['BOOKED', 'CHECKED_IN'],
    applicableSection: 'INTAKE',
    permittedFieldTypes: ['PHOTO_ATTACHMENT'],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'QC', 'BILLING', 'ADMIN'],
    editRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    submitRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    draftAndSubmitBehavior: 'UPLOAD_AND_LINK_AT_INSPECTION',
    validationCheckpoint: 'COMPLETE_INTAKE_INSPECTION',
    allowedCheckpoints: ['NONE', 'COMPLETE_INTAKE_INSPECTION'],
    repeatabilityRule: 'PER_CONFIGURED_PHOTO_FIELD',
    amendmentRule: 'IMMUTABLE_FILE_SHA256',
    reportVisibilityPolicy: 'OPT_IN_CUSTOMER_DISPLAY',
    knowledgeEligibilityPolicy: 'NEVER_AUTO_ELIGIBLE',
    protectedRequirements: [
      'magicBytePngJpeg',
      'jimpDecode',
      'sha256Integrity',
      'neverSatisfiesQcRepairProof',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Active for arrival photographs on intake only; excluded from QC repair proof.',
  },
  {
    extensionPointId: 'job.diagnosis_form',
    formId: 'form.job.diagnosis',
    displayName: 'Job Diagnosis Custom Measurements',
    description:
      'Technical diagnostic observations recorded on the job card without blocking vehicle intake.',
    parentEntityType: 'JOB_CARD',
    applicableStages: [
      'JOB_CREATED',
      'ESTIMATED',
      'APPROVED',
      'ASSIGNED',
      'PARTS_READY',
      'IN_REPAIR',
      'QC_REWORK',
    ],
    applicableSection: 'DIAGNOSIS',
    permittedFieldTypes: [
      'SHORT_TEXT',
      'LONG_TEXT',
      'NUMBER',
      'SINGLE_CHOICE',
      'YES_NO_NOT_CHECKED',
      'DATE',
    ],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'QC', 'ADMIN'],
    editRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    submitRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN'],
    draftAndSubmitBehavior: 'AMENDABLE_BEFORE_DELIVERY',
    validationCheckpoint: 'PATCH_JOB_DIAGNOSIS',
    allowedCheckpoints: ['NONE', 'PATCH_JOB_DIAGNOSIS', 'BEFORE_ESTIMATE'],
    repeatabilityRule: 'SINGLE_CURRENT_WITH_AUDIT_TRAIL',
    amendmentRule: 'AUDITED_REVISION_CONFLICT_CHECKED',
    reportVisibilityPolicy: 'OPT_IN_CUSTOMER_DISPLAY',
    knowledgeEligibilityPolicy: 'CANDIDATE_TECHNICAL_ONLY',
    protectedRequirements: [
      'expectedRevision',
      'assignedTechnicianOwnership',
      'cannotBlockIntake',
      'photoFieldsDisallowed',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Active in Job Card Diagnosis panel (PATCH /api/jobs/:id).',
  },
  {
    extensionPointId: 'job.estimate_presets',
    formId: 'form.job.estimate_presets',
    displayName: 'Governed Service Estimate Presets',
    description:
      'Editable estimate prefill packs referencing verified Z Auto repair templates (prices recomputed server-side).',
    parentEntityType: 'JOB_CARD',
    applicableStages: [
      'JOB_CREATED',
      'ESTIMATED',
      'APPROVED',
      'ASSIGNED',
      'PARTS_READY',
      'IN_REPAIR',
      'QC_PENDING',
      'QC_REWORK',
      'QC_PASSED',
    ],
    applicableSection: null,
    permittedFieldTypes: [],
    viewRoles: ['ADVISOR', 'MANAGER'],
    editRoles: ['ADVISOR', 'MANAGER'],
    submitRoles: ['ADVISOR', 'MANAGER'],
    draftAndSubmitBehavior: 'ADVISOR_REVIEW_REQUIRED',
    validationCheckpoint: 'ESTIMATE_SUBMISSION_AND_APPROVAL',
    allowedCheckpoints: ['ESTIMATE_SUBMISSION_AND_APPROVAL'],
    repeatabilityRule: 'VERSIONED_ESTIMATE_SNAPSHOTS',
    amendmentRule: 'REAPPROVAL_REQUIRED_ON_CHANGE',
    reportVisibilityPolicy: 'BILLING_AND_APPROVED_ESTIMATE_SOURCE',
    knowledgeEligibilityPolicy: 'NEVER_AUTO_ELIGIBLE',
    protectedRequirements: [
      'governedEvidenceTemplatesOnly',
      'serverPaiseRecomputation',
      'customerApprovalRequired',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Active in Job Card Estimate Builder.',
  },
  {
    extensionPointId: 'task.evidence_policy',
    formId: 'form.task.evidence_policy',
    displayName: 'Repair Task Evidence & Conditional Parts Policy',
    description:
      'Per-repair-task verification rules pinned per approved estimate revision (preserves consumable & no-parts rules).',
    parentEntityType: 'REPAIR_TASK',
    applicableStages: ['APPROVED', 'ASSIGNED', 'PARTS_READY', 'IN_REPAIR', 'QC_REWORK'],
    applicableSection: null,
    permittedFieldTypes: [],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'PARTS', 'QC', 'BILLING', 'ADMIN'],
    editRoles: [],
    submitRoles: ['TECHNICIAN', 'PARTS', 'QC'],
    draftAndSubmitBehavior: 'PINNED_AT_ESTIMATE_APPROVAL',
    validationCheckpoint: 'PRE_QC_SUBMIT_AND_RELEASE_GATE',
    allowedCheckpoints: ['PRE_QC_SUBMIT_AND_RELEASE_GATE'],
    repeatabilityRule: 'VERSIONED_PER_ESTIMATE_APPROVAL',
    amendmentRule: 'IMMUTABLE_PER_APPROVED_ESTIMATE',
    reportVisibilityPolicy: 'VERIFIED_ACCEPTED_PROOF_ONLY',
    knowledgeEligibilityPolicy: 'VERIFIED_OUTCOME_ONLY',
    protectedRequirements: [
      'conditionalMaterialIssueAndPartCodeWhenPartsPresent',
      'preserveConsumableOilRule',
      'independentQcSupervisorRequired',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Platform-governed; pinned immutably per RepairTask at estimate approval.',
  },
  {
    extensionPointId: 'qc.review_checklist',
    formId: 'form.qc.review',
    displayName: 'Independent QC Review Gate',
    description:
      'Physical inspection attestation and SHA-256 evidence snapshot review performed by an independent QC user.',
    parentEntityType: 'QC_REVIEW',
    applicableStages: ['QC_PENDING'],
    applicableSection: null,
    permittedFieldTypes: [],
    viewRoles: ['QC', 'MANAGER', 'ADMIN'],
    editRoles: ['QC'],
    submitRoles: ['QC'],
    draftAndSubmitBehavior: 'INDEPENDENT_REVIEW_PER_ESTIMATE',
    validationCheckpoint: 'QC_REVIEW_SUBMISSION',
    allowedCheckpoints: ['QC_REVIEW_SUBMISSION'],
    repeatabilityRule: 'ONE_PER_QC_CYCLE',
    amendmentRule: 'IMMUTABLE_QC_RECORD_INVALIDATED_ON_EVIDENCE_CHANGE',
    reportVisibilityPolicy: 'QC_OUTCOME_ONLY_INTERNAL_NOTES_EXCLUDED',
    knowledgeEligibilityPolicy: 'QC_OUTCOME_METADATA_ONLY',
    protectedRequirements: [
      'qcRoleOnly',
      'reviewerDiffersFromAssignedTechnician',
      'physicalInspectionConfirmed',
      'sha256EvidenceHashLock',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Platform-governed independent QC gate.',
  },
  {
    extensionPointId: 'delivery.handover_checklist',
    formId: 'form.delivery.handover',
    displayName: 'Vehicle Release & Handover Gate',
    description:
      '8-invariant backend release gate checking tasks, proof, QC, invoice payment, and handover details.',
    parentEntityType: 'DELIVERY',
    applicableStages: ['PAID'],
    applicableSection: null,
    permittedFieldTypes: [],
    viewRoles: ['ADVISOR', 'BILLING', 'MANAGER', 'ADMIN'],
    editRoles: ['ADVISOR', 'BILLING', 'MANAGER'],
    submitRoles: ['ADVISOR', 'BILLING', 'MANAGER'],
    draftAndSubmitBehavior: 'ONCE_AT_VEHICLE_RELEASE',
    validationCheckpoint: 'RELEASE_GATE_VERIFICATION',
    allowedCheckpoints: ['RELEASE_GATE_VERIFICATION'],
    repeatabilityRule: 'IDEMPOTENT_PER_DELIVERY',
    amendmentRule: 'IMMUTABLE_AFTER_RELEASE',
    reportVisibilityPolicy: 'DELIVERY_SUMMARY_VISIBLE',
    knowledgeEligibilityPolicy: 'NEVER_AUTO_ELIGIBLE',
    protectedRequirements: ['allEightReleaseGateInvariants'],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Platform-governed release gate.',
  },
  {
    extensionPointId: 'report.passport_template',
    formId: 'form.report.passport',
    displayName: 'Digital Repair Passport Projection',
    description:
      'Customer-safe and internal staff Repair Passport projection enforcing customer opt-in visibility.',
    parentEntityType: 'REPAIR_PASSPORT',
    applicableStages: ['DELIVERED', 'CLOSED'],
    applicableSection: null,
    permittedFieldTypes: [],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'PARTS', 'QC', 'BILLING', 'ADMIN'],
    editRoles: [],
    submitRoles: [],
    draftAndSubmitBehavior: 'READ_ONLY_PASSPORT_PROJECTION',
    validationCheckpoint: 'ON_PASSPORT_READ_AND_PRINT',
    allowedCheckpoints: ['ON_PASSPORT_READ_AND_PRINT'],
    repeatabilityRule: 'HISTORICAL_VERSION_PINNED',
    amendmentRule: 'NON_DESTRUCTIVE_CUSTOMER_PRIVACY_DEFAULT_OFF',
    reportVisibilityPolicy: 'CUSTOMER_OPT_IN_ALLOWLIST_ONLY',
    knowledgeEligibilityPolicy: 'EXCLUDED_FROM_KNOWLEDGE',
    protectedRequirements: [
      'excludePrivatePathsAndInternalNotes',
      'excludeRejectedAttemptsFromCustomer',
      'billingAndQcReadFromVerifiedSources',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Configurable branding, no-code report designer, versioned templates, immutable at-delivery snapshots, and audited amendments are operational.',
  },
  {
    extensionPointId: 'task.diagnostic_fields',
    formId: 'form.task.diagnostic_fields',
    displayName: 'Per-Task Diagnostic Fields',
    description:
      'Service-specific technical diagnostic and measurement fields attached directly to individual repair tasks.',
    parentEntityType: 'REPAIR_TASK',
    applicableStages: ['IN_REPAIR', 'QC_REWORK'],
    applicableSection: 'TASK',
    permittedFieldTypes: [
      'SHORT_TEXT',
      'LONG_TEXT',
      'NUMBER',
      'SINGLE_CHOICE',
      'YES_NO_NOT_CHECKED',
      'DATE',
    ],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'QC', 'ADMIN'],
    editRoles: ['TECHNICIAN', 'MANAGER'],
    submitRoles: ['TECHNICIAN', 'MANAGER'],
    draftAndSubmitBehavior: 'PER_TASK_SUBMIT_AND_AMENDABLE_BEFORE_QC',
    validationCheckpoint: 'BEFORE_TASK_COMPLETE',
    allowedCheckpoints: ['NONE', 'BEFORE_TASK_COMPLETE', 'PRE_QC_SUBMIT_AND_RELEASE_GATE'],
    repeatabilityRule: 'ONE_PER_TASK',
    amendmentRule: 'AMENDABLE_BEFORE_QC_SUBMIT_AND_REWORK',
    reportVisibilityPolicy: 'OPT_IN_CUSTOMER_DISPLAY',
    knowledgeEligibilityPolicy: 'CANDIDATE_TECHNICAL_ONLY',
    protectedRequirements: [
      'pinnedAtEstimateApproval',
      'assignedTechnicianOwnership',
      'photoFieldsDisallowed',
      'mandatoryTaskEvidencePreserved',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Active per repair task (POST /api/jobs/:id/complete-task & QC submission gate).',
  },
  {
    extensionPointId: 'task.repair_checklist',
    formId: 'form.task.repair_checklist',
    displayName: 'Per-Task Completion Checklist',
    description:
      'Step-by-step technician completion checklist items pinned immutably per approved repair task.',
    parentEntityType: 'REPAIR_TASK',
    applicableStages: ['IN_REPAIR', 'QC_REWORK'],
    applicableSection: 'TASK',
    permittedFieldTypes: ['YES_NO_NOT_CHECKED'],
    viewRoles: ['ADVISOR', 'MANAGER', 'TECHNICIAN', 'QC', 'ADMIN'],
    editRoles: ['TECHNICIAN', 'MANAGER'],
    submitRoles: ['TECHNICIAN', 'MANAGER'],
    draftAndSubmitBehavior: 'PER_TASK_CHECKLIST_AT_COMPLETION',
    validationCheckpoint: 'BEFORE_TASK_COMPLETE',
    allowedCheckpoints: ['NONE', 'BEFORE_TASK_COMPLETE', 'PRE_QC_SUBMIT_AND_RELEASE_GATE'],
    repeatabilityRule: 'ONE_PER_TASK',
    amendmentRule: 'AMENDABLE_BEFORE_QC_SUBMIT_AND_REWORK',
    reportVisibilityPolicy: 'OPT_IN_CUSTOMER_DISPLAY',
    knowledgeEligibilityPolicy: 'NEVER_AUTO_ELIGIBLE',
    protectedRequirements: [
      'pinnedAtEstimateApproval',
      'doesNotSatisfyMandatoryProofOrQc',
    ],
    availabilityStatus: 'OPERATIONAL',
    availabilityNote: 'Active per repair task at task completion and before QC submission.',
  },
];

const REGISTRY_BY_ID = new Map<WorkshopExtensionPointId, WorkshopExtensionPointContract>(
  EXTENSION_POINT_REGISTRY.map((ep) => [ep.extensionPointId, ep]),
);

export function listExtensionPoints(): WorkshopExtensionPointContract[] {
  return structuredClone(EXTENSION_POINT_REGISTRY);
}

export function getExtensionPointContract(
  extensionPointId: WorkshopExtensionPointId,
): WorkshopExtensionPointContract | null {
  const found = REGISTRY_BY_ID.get(extensionPointId);
  return found ? structuredClone(found) : null;
}

export function defaultExtensionPointForField(
  section: WorkshopSetupSection,
  type: WorkshopCustomFieldType,
): WorkshopExtensionPointId {
  if (section === 'INTAKE') {
    return type === 'PHOTO_ATTACHMENT' ? 'booking.intake_media' : 'booking.intake_form';
  }
  if (section === 'TASK') {
    return 'task.diagnostic_fields';
  }
  return 'job.diagnosis_form';
}

export function validateFieldAgainstExtensionRegistry(params: {
  label: string;
  section: WorkshopSetupSection;
  type: WorkshopCustomFieldType;
  requestedExtensionPointId?: WorkshopExtensionPointId | null;
  requestedCheckpoint?: WorkshopValidationCheckpoint | null;
}): {
  extensionPointId: WorkshopExtensionPointId;
  formId: string;
  validationCheckpoint: WorkshopValidationCheckpoint;
} {
  const { label, section, type, requestedExtensionPointId, requestedCheckpoint } = params;

  const targetId =
    requestedExtensionPointId ?? defaultExtensionPointForField(section, type);
  const contract = REGISTRY_BY_ID.get(targetId);

  if (!contract) {
    throw new HttpError(
      422,
      'UNKNOWN_EXTENSION_POINT',
      `Extension point "${String(targetId)}" is not registered in the Z Auto backend.`,
      { extensionPointId: targetId },
    );
  }

  if (contract.availabilityStatus !== 'OPERATIONAL') {
    throw new HttpError(
      422,
      'RESERVED_EXTENSION_POINT',
      `Extension point "${contract.extensionPointId}" (${contract.displayName}) is reserved for future implementation and cannot be configured yet.`,
      {
        extensionPointId: contract.extensionPointId,
        availabilityStatus: contract.availabilityStatus,
      },
    );
  }

  if (contract.applicableSection && contract.applicableSection !== section) {
    throw new HttpError(
      422,
      'EXTENSION_POINT_SECTION_MISMATCH',
      `Field "${label}" in section ${section} cannot attach to extension point "${contract.extensionPointId}" (requires ${contract.applicableSection}).`,
      {
        extensionPointId: contract.extensionPointId,
        expectedSection: contract.applicableSection,
        actualSection: section,
      },
    );
  }

  if (!contract.permittedFieldTypes.includes(type)) {
    const code =
      type === 'PHOTO_ATTACHMENT' && section !== 'INTAKE'
        ? 'PHOTO_FIELD_INTAKE_ONLY'
        : 'DISALLOWED_FIELD_TYPE_FOR_EXTENSION_POINT';
    throw new HttpError(
      422,
      code,
      type === 'PHOTO_ATTACHMENT' && section !== 'INTAKE'
        ? `Arrival photograph field "${label}" is supported in the Intake section only.`
        : `Field type "${type}" is not permitted on extension point "${contract.extensionPointId}" for "${label}".`,
      {
        extensionPointId: contract.extensionPointId,
        permittedFieldTypes: contract.permittedFieldTypes,
        actualType: type,
      },
    );
  }

  const checkpoint = requestedCheckpoint ?? contract.validationCheckpoint;
  const maxStageOrder = Math.max(
    ...contract.applicableStages.map((st) => WORKFLOW_STAGE_ORDER[st] ?? 0),
  );
  const checkpointOrder = CHECKPOINT_STAGE_ORDER[checkpoint] ?? 0;

  if (!contract.allowedCheckpoints.includes(checkpoint)) {
    if (checkpointOrder > maxStageOrder) {
      throw new HttpError(
        422,
        'CIRCULAR_VALIDATION_CHECKPOINT',
        `Field "${label}" on "${contract.extensionPointId}" cannot enforce mandatory validation at downstream checkpoint "${checkpoint}" (creates a circular stage gate).`,
        {
          extensionPointId: contract.extensionPointId,
          checkpoint,
          allowedCheckpoints: contract.allowedCheckpoints,
        },
      );
    }
    throw new HttpError(
      422,
      'INVALID_VALIDATION_CHECKPOINT',
      `Checkpoint "${checkpoint}" is not valid for extension point "${contract.extensionPointId}" on field "${label}".`,
      {
        extensionPointId: contract.extensionPointId,
        checkpoint,
        allowedCheckpoints: contract.allowedCheckpoints,
      },
    );
  }

  return {
    extensionPointId: contract.extensionPointId,
    formId: contract.formId,
    validationCheckpoint: checkpoint,
  };
}

export function roleCanAccessExtensionPoint(
  role: UserRole,
  extensionPointId: WorkshopExtensionPointId,
  mode: 'VIEW' | 'EDIT' | 'SUBMIT',
): boolean {
  const contract = REGISTRY_BY_ID.get(extensionPointId);
  if (!contract) return false;
  if (mode === 'VIEW') return contract.viewRoles.includes(role);
  if (mode === 'EDIT') return contract.editRoles.includes(role);
  return contract.submitRoles.includes(role);
}
