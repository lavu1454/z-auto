import { z } from 'zod';

export const UserRoleSchema = z.enum([
  'ADVISOR',
  'MANAGER',
  'TECHNICIAN',
  'PARTS',
  'QC',
  'BILLING',
  'ADMIN',
]);

export const JobStageSchema = z.enum([
  'BOOKED',
  'CHECKED_IN',
  'INSPECTED',
  'JOB_CREATED',
  'ESTIMATED',
  'APPROVED',
  'ASSIGNED',
  'PARTS_READY',
  'IN_REPAIR',
  'QC_PENDING',
  'QC_REWORK',
  'QC_PASSED',
  'BILLED',
  'PAID',
  'DELIVERED',
  'CLOSED',
  'CANCELLED',
]);

export const BookingStatusSchema = z.enum([
  'BOOKED',
  'CHECKED_IN',
  'INSPECTED',
  'JOB_CREATED',
  'CANCELLED',
]);

export const AuthProviderKindSchema = z.enum([
  'LOCAL_PASSWORD',
  'DEV_TEST_IDENTITY',
  'GOOGLE_PENDING_CONFIG',
]);

export const BranchSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tenantId: z.string().min(1),
  demo: z.boolean(),
  code: z.string().min(1).max(32).optional(),
  city: z.string().min(1).max(80).optional(),
  active: z.boolean().optional(),
  createdAt: z.string().min(1).optional(),
  createdBy: z.string().min(1).optional(),
});

export const StoredUserSchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  displayName: z.string().min(1),
  role: UserRoleSchema,
  roles: z.array(UserRoleSchema).min(1).optional(),
  allowedBranchIds: z.array(z.string().min(1)).min(1),
  passwordHash: z.string().min(1),
  salt: z.string().min(1),
  active: z.boolean(),
  demo: z.boolean(),
  tenantId: z.string().min(1).optional(),
  companyName: z.string().min(1).optional(),
  email: z.string().email().max(180).optional(),
  emailVerified: z.boolean().optional(),
  authProvider: AuthProviderKindSchema.optional(),
  externalAuthUid: z.string().min(1).max(160).optional(),
  platformAdmin: z.boolean().optional(),
  membershipVersion: z.number().int().positive().optional(),
});

export const MembershipStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']);
export const CompanyStatusSchema = z.enum(['ACTIVE', 'SUSPENDED']);
export const InvitationStatusSchema = z.enum(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED']);

export const CompanySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  countryCode: z.string().min(2).max(8),
  currencyCode: z.string().min(3).max(8),
  timezone: z.string().min(2).max(64),
  status: CompanyStatusSchema,
  standardPackVersion: z.string().min(1),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
  demo: z.boolean().optional(),
});

export const CompanyProvisioningRequestSchema = z.object({
  idempotencyKey: z.string().min(4).max(128),
  actorUserId: z.string().min(1).nullable(),
  companyId: z.string().min(1),
  branchId: z.string().min(1),
  membershipId: z.string().min(1),
  slug: z.string().min(2).max(64),
  status: z.literal('COMPLETED'),
  createdAt: z.string().min(1),
});

export const CompanyMembershipSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  userId: z.string().min(1),
  role: UserRoleSchema,
  roles: z.array(UserRoleSchema).min(1).optional(),
  allowedBranchIds: z.array(z.string().min(1)),
  status: MembershipStatusSchema,
  membershipVersion: z.number().int().positive(),
  isLegacyDerived: z.boolean(),
  createdAt: z.string().min(1).optional(),
  updatedAt: z.string().min(1).optional(),
  updatedBy: z.string().min(1).optional(),
});

export const MembershipInvitationSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  email: z.string().email().max(180),
  role: UserRoleSchema,
  roles: z.array(UserRoleSchema).min(1).optional(),
  branchIds: z.array(z.string().min(1)).min(1),
  tokenHash: z.string().min(32).max(128),
  status: InvitationStatusSchema,
  invitedBy: z.string().min(1),
  invitedByName: z.string().min(1),
  createdAt: z.string().min(1),
  expiresAt: z.string().min(1),
  acceptedAt: z.string().nullable().optional(),
  acceptedByUserId: z.string().nullable().optional(),
  revokedAt: z.string().nullable().optional(),
  revokedBy: z.string().nullable().optional(),
  deliveryMode: z.enum(['DEV_TEST_LINK', 'EMAIL_NOT_CONFIGURED']),
});

export const BranchTransferLogSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  membershipId: z.string().min(1),
  userId: z.string().min(1),
  userDisplayName: z.string().min(1),
  fromBranchIds: z.array(z.string().min(1)),
  toBranchIds: z.array(z.string().min(1)).min(1),
  reason: z.string().min(3).max(500),
  approvedBy: z.string().min(1),
  approvedByName: z.string().min(1),
  effectiveAt: z.string().min(1),
  createdAt: z.string().min(1),
  openJobsFlaggedForReview: z.number().int().nonnegative(),
});

export const VehicleSpecSchema = z.object({
  make: z.string().trim().min(1),
  model: z.string().trim().min(1),
  year: z.number().int().min(1950).max(2100),
  engineVariant: z.string().trim().min(1),
  fuel: z.string().trim().min(1),
});

export const CustomerSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  name: z.string().trim().min(2),
  contact: z.string().trim(),
  branchId: z.string().min(1),
  demo: z.boolean(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const VehicleSchema = VehicleSpecSchema.extend({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  customerId: z.string().min(1),
  branchId: z.string().min(1),
  registration: z.string().trim().min(3),
  demo: z.boolean(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const IntakeChecklistItemSchema = z.object({
  item: z.string().trim().min(1).max(120),
  status: z.enum(['OK', 'ATTENTION', 'NA']),
  note: z.string().trim().max(300).optional(),
});

export const IntakeAttachmentSchema = z.object({
  id: z.string().min(1),
  originalFilename: z.string().min(1),
  storedFilename: z.string().min(1),
  sha256: z.string().min(1),
  detectedMime: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  caption: z.string().trim().max(300).optional(),
  uploadedAt: z.string().min(1),
  uploadedBy: z.string().min(1),
});

export const BookingInspectionSchema = z.object({
  odometerKm: z.number().int().nonnegative(),
  fuelLevel: z.string().min(1),
  notes: z.string().min(1),
  existingCondition: z.string().trim().max(120).optional(),
  damageNotes: z.string().trim().max(1000).optional(),
  checklist: z.array(IntakeChecklistItemSchema).max(30).optional(),
  attachments: z.array(IntakeAttachmentSchema).max(20).optional(),
  customFieldValues: z.array(z.lazy(() => WorkshopCustomFieldValueSchema)).max(50).optional(),
  customChecklistValues: z.array(z.lazy(() => WorkshopCustomChecklistValueSchema)).max(50).optional(),
  inspectedAt: z.string().min(1),
  inspectedBy: z.string().min(1),
});

export const BookingSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  customerId: z.string().min(1),
  vehicleId: z.string().min(1),
  branchId: z.string().min(1),
  serviceType: z.string().trim().max(80).optional(),
  appointmentAt: z.string().min(1),
  preferredDeliveryAt: z.string().trim().max(80).nullable().optional(),
  complaint: z.string().min(1),
  complaintDetails: z.string().trim().max(1500).optional(),
  symptomDuration: z.string().trim().max(120).optional(),
  walkIn: z.boolean(),
  status: BookingStatusSchema,
  checkedInAt: z.string().nullable(),
  checkedInBy: z.string().nullable(),
  inspection: BookingInspectionSchema.nullable(),
  intakeAttachments: z.array(IntakeAttachmentSchema).max(20).optional(),
  jobId: z.string().nullable(),
  repeatOfJobId: z.string().nullable().optional(),
  setupVersionId: z.string().nullable().optional(),
  setupVersionNumber: z.number().int().nonnegative().nullable().optional(),
  setupSeriesName: z.string().max(120).nullable().optional(),
  setupSnapshot: z.lazy(() => WorkshopSetupRuntimeSnapshotSchema).nullable().optional(),
  configManifestId: z.string().nullable().optional(),
  demo: z.boolean(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const EstimatePartLineSchema = z.object({
  sku: z.string().min(1),
  qty: z.number().int().positive(),
  unitPricePaise: z.number().int().nonnegative(),
  lineTotalPaise: z.number().int().nonnegative(),
});

export const EstimateItemSchema = z.object({
  id: z.string().min(1),
  repairType: z.string().min(1),
  description: z.string().min(1),
  labourPaise: z.number().int().nonnegative(),
  parts: z.array(EstimatePartLineSchema),
  noPartsRequired: z.boolean(),
  lineTotalPaise: z.number().int().nonnegative(),
  estimatedDurationMinutes: z.number().int().nonnegative().max(10080).optional(),
});

export const EstimateSnapshotSchema = z.object({
  version: z.number().int().positive(),
  items: z.array(EstimateItemSchema).min(1),
  labourTotalPaise: z.number().int().nonnegative(),
  partsTotalPaise: z.number().int().nonnegative(),
  totalPaise: z.number().int().nonnegative(),
  totalEstimatedDurationMinutes: z.number().int().nonnegative().optional(),
  appliedPackageIds: z.array(z.string().min(1)).max(20).optional(),
  notes: z.string(),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
});

export const ApprovalRecordSchema = z.object({
  estimateVersion: z.number().int().positive(),
  decision: z.enum(['APPROVED', 'DECLINED']),
  customerName: z.string().min(1),
  note: z.string(),
  decidedAt: z.string().min(1),
  recordedBy: z.string().min(1),
});

export const RequiredPartSpecSchema = z.object({
  sku: z.string().min(1),
  qty: z.number().int().positive(),
});

export const PartConsumedEntrySchema = z.object({
  sku: z.string().trim().min(1).max(80),
  qty: z.number().int().positive().max(1000),
  note: z.string().trim().max(300).optional(),
});

export const RepairTaskSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  jobId: z.string().min(1),
  repairType: z.string().min(1),
  description: z.string().min(1),
  requiredPartSku: z.array(z.string().min(1)),
  requiredParts: z.array(RequiredPartSpecSchema),
  status: z.enum(['PENDING', 'COMPLETED']),
  actualWork: z.string(),
  startedAt: z.string().nullable().optional(),
  startedBy: z.string().nullable().optional(),
  completedAt: z.string().nullable(),
  completedBy: z.string().nullable(),
  partsConsumed: z.array(PartConsumedEntrySchema).optional(),
  linkedEvidenceIds: z.array(z.string().min(1)).optional(),
  templateVersion: z.number().int().positive(),
  approvedEstimateVersion: z.number().int().positive(),
  taskConfigRef: z.lazy(() => WorkshopTaskConfigRefSchema).nullable().optional(),
  taskConfigSnapshot: z.lazy(() => WorkshopTaskConfigSnapshotSchema).nullable().optional(),
  customTaskValues: z.array(z.lazy(() => WorkshopCustomFieldValueSchema)).max(50).optional(),
  taskChecklistValues: z.array(z.lazy(() => WorkshopCustomChecklistValueSchema)).max(50).optional(),
  appliedPackageIds: z.array(z.string().min(1)).max(20).optional(),
});

export const WorkLogEntrySchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  jobId: z.string().min(1),
  branchId: z.string().min(1),
  taskId: z.string().nullable(),
  repairType: z.string().nullable().optional(),
  actorId: z.string().min(1),
  actorRole: UserRoleSchema,
  actorName: z.string().min(1),
  action: z.string().min(1),
  beforeState: z.string().nullable().optional(),
  afterState: z.string().nullable().optional(),
  note: z.string().min(1),
  partsConsumed: z.array(PartConsumedEntrySchema).optional(),
  linkedEvidenceIds: z.array(z.string().min(1)).optional(),
  timestamp: z.string().min(1),
});

export const InventoryReservationSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  jobId: z.string().min(1),
  taskId: z.string().min(1),
  branchId: z.string().min(1),
  sku: z.string().min(1),
  qty: z.number().int().positive(),
  state: z.enum(['ISSUED', 'RELEASED']),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
  releasedAt: z.string().nullable(),
});

export const EvidenceValidationStatusSchema = z.enum([
  'PENDING',
  'PASSED',
  'FAILED',
  'REVIEW_REQUIRED',
]);

export const JobRequirementSnapshotSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  jobId: z.string().min(1),
  taskId: z.string().min(1),
  requirementKey: z.string().min(1),
  type: z.string().min(1),
  label: z.string().min(1),
  allowedRoles: z.array(UserRoleSchema),
  templateVersion: z.number().int().positive(),
  estimateVersion: z.number().int().positive(),
  required: z.boolean(),
  validationStatus: EvidenceValidationStatusSchema,
  activeEvidenceId: z.string().nullable(),
  isAdditionalPolicy: z.boolean().optional(),
  policySourceLabel: z.string().max(160).optional(),
  packageId: z.string().nullable().optional(),
  customerDisplayAllowed: z.boolean().optional(),
});

export const EvidenceMetricsSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixelCount: z.number().int().positive(),
  meanBrightness: z.number().finite(),
  laplacianVariance: z.number().finite(),
  minWidth: z.number().int().positive().optional(),
  minHeight: z.number().int().positive().optional(),
  minMeanBrightness: z.number().finite().optional(),
  maxMeanBrightness: z.number().finite().optional(),
  minLaplacianVariance: z.number().finite().optional(),
});

export const EvidenceRecordSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  requirementId: z.string().min(1),
  jobId: z.string().min(1),
  taskId: z.string().min(1),
  estimateVersion: z.number().int().positive(),
  requirementType: z.string().min(1),
  version: z.number().int().positive(),
  storedFilename: z.string().min(1).nullable(),
  originalFilename: z.string().nullable(),
  sha256: z.string().min(1).nullable(),
  detectedMime: z.string().min(1).nullable(),
  byteSize: z.number().int().nonnegative(),
  extractedText: z.string().nullable(),
  confidence: z.number().finite().nullable(),
  decodedValue: z.string().nullable(),
  matchedSkus: z.array(z.string()),
  metrics: EvidenceMetricsSchema.nullable(),
  validationStatus: EvidenceValidationStatusSchema,
  reason: z.string().min(1),
  uploadedBy: z.string().min(1),
  uploadedByRole: UserRoleSchema,
  uploadedAt: z.string().min(1),
  syntheticFixture: z.boolean(),
});

export const QcEvidenceSnapshotHashSchema = z.object({
  requirementId: z.string().min(1),
  evidenceId: z.string().min(1),
  sha256: z.string().min(1).nullable(),
  requirementType: z.string().min(1),
});

export const QcTaskCheckSchema = z.object({
  taskId: z.string().trim().min(1),
  repairType: z.string().trim().min(1),
  passed: z.boolean(),
  beforeFinding: z.string().trim().max(500).optional(),
  afterFinding: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const QcEvidenceResultSummarySchema = z.object({
  requirementId: z.string().min(1),
  taskId: z.string().min(1),
  requirementType: z.string().min(1),
  validationStatus: EvidenceValidationStatusSchema,
  evidenceId: z.string().nullable(),
  reason: z.string(),
});

export const QcReviewSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  jobId: z.string().min(1),
  estimateVersion: z.number().int().positive(),
  evidenceSnapshotHashes: z.array(QcEvidenceSnapshotHashSchema),
  decision: z.enum(['APPROVED', 'REJECTED']),
  physicalInspectionConfirmed: z.boolean(),
  notes: z.string().min(1),
  taskChecks: z.array(QcTaskCheckSchema).optional(),
  beforeAfterFindings: z.string().trim().max(1500).optional(),
  evidenceResults: z.array(QcEvidenceResultSummarySchema).optional(),
  reviewerId: z.string().min(1),
  reviewerRole: UserRoleSchema,
  reviewedAt: z.string().min(1),
});

export const InvoiceLineItemSchema = z.object({
  repairType: z.string().min(1),
  description: z.string().min(1),
  labourPaise: z.number().int().nonnegative(),
  partsTotalPaise: z.number().int().nonnegative(),
  lineTotalPaise: z.number().int().nonnegative(),
});

export const InvoiceSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  invoiceNumber: z.string().min(1),
  jobId: z.string().min(1),
  branchId: z.string().min(1),
  estimateVersion: z.number().int().positive(),
  items: z.array(InvoiceLineItemSchema).min(1),
  labourTotalPaise: z.number().int().nonnegative(),
  partsTotalPaise: z.number().int().nonnegative(),
  totalPaise: z.number().int().nonnegative(),
  paymentStatus: z.enum(['UNPAID', 'PAID']),
  paymentMethod: z
    .enum(['MANUAL_DEMO_CASH', 'MANUAL_DEMO_UPI', 'MANUAL_DEMO_CARD'])
    .nullable(),
  paymentReference: z.string().nullable(),
  paidAmountPaise: z.number().int().nonnegative().nullable(),
  paidAt: z.string().nullable(),
  paidBy: z.string().nullable(),
  syntheticManualPayment: z.boolean(),
  issuedAt: z.string().min(1),
  issuedBy: z.string().min(1),
});

export const HandoverChecklistItemSchema = z.object({
  item: z.string().trim().min(1).max(160),
  checked: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

export const DeliveryRecordSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  jobId: z.string().min(1),
  branchId: z.string().min(1),
  invoiceId: z.string().min(1),
  qcReviewId: z.string().min(1),
  estimateVersion: z.number().int().positive(),
  releaseApprovedBy: z.string().min(1),
  releaseApprovedRole: UserRoleSchema,
  confirmation: z.string().min(1),
  outcomeSummary: z.string().trim().max(1500).optional(),
  handoverChecklist: z.array(HandoverChecklistItemSchema).max(20).optional(),
  serviceRecommendations: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
  publishedCaseId: z.string().nullable(),
  timestamp: z.string().min(1),
});

export const RecurringComplaintStatusSchema = z.enum([
  'NONE',
  'MONITORING',
  'CONFIRMED_REPEAT',
  'RESOLVED',
]);

export const FeedbackRecordSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  jobId: z.string().min(1),
  branchId: z.string().min(1),
  vehicleId: z.string().min(1),
  comment: z.string().min(1),
  rating: z.number().int().min(1).max(5).nullable(),
  followUpDate: z.string().trim().max(64).nullable().optional(),
  recurringComplaintStatus: RecurringComplaintStatusSchema.optional(),
  repeatComplaint: z.boolean(),
  previousJobId: z.string().nullable(),
  flaggedCaseId: z.string().nullable(),
  submittedBy: z.string().min(1),
  submittedByRole: UserRoleSchema,
  submittedAt: z.string().min(1),
});

export const DiagnosticTestRecordSchema = z.object({
  id: z.string().min(1),
  testName: z.string().trim().min(1).max(160),
  observedResult: z.string().trim().min(1).max(500),
  measuredValue: z.string().trim().max(80).optional(),
  unit: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(800).optional(),
  recordedAt: z.string().min(1),
  recordedBy: z.string().min(1),
});

export const AssignmentHistoryEntrySchema = z.object({
  technicianId: z.string().min(1),
  assignedAt: z.string().min(1),
  assignedBy: z.string().min(1),
  bay: z.string().nullable().optional(),
  reason: z.string().max(300).optional(),
});

export const JobCardSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  displayNumber: z.string().min(1),
  bookingId: z.string().min(1),
  branchId: z.string().min(1),
  customerId: z.string().min(1),
  vehicleId: z.string().min(1),
  serviceType: z.string().trim().max(80).optional(),
  complaint: z.string().min(1),
  complaintDetails: z.string().trim().max(1500).optional(),
  symptomDuration: z.string().trim().max(120).optional(),
  preferredAppointmentAt: z.string().trim().max(80).nullable().optional(),
  preferredDeliveryAt: z.string().trim().max(80).nullable().optional(),
  intakeOdometerKm: z.number().int().nonnegative().nullable().optional(),
  intakeFuelLevel: z.string().trim().max(32).nullable().optional(),
  dtc: z.array(z.string()),
  structuredSymptoms: z.array(z.string().trim().min(1).max(160)).max(30).optional(),
  affectedSystem: z.string().trim().max(160).optional(),
  symptomConditions: z.string().trim().max(500).optional(),
  diagnosticTests: z.array(DiagnosticTestRecordSchema).max(50).optional(),
  ruledOutCauses: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  diagnosis: z.string(),
  actualCause: z.string(),
  repairSummary: z.string(),
  stage: JobStageSchema,
  estimateVersion: z.number().int().nonnegative(),
  estimate: EstimateSnapshotSchema.nullable(),
  estimateHistory: z.array(EstimateSnapshotSchema),
  assignedTechnicianId: z.string().nullable(),
  assignmentHistory: z.array(AssignmentHistoryEntrySchema).optional(),
  bay: z.string().nullable(),
  partsMode: z.enum(['UNSET', 'ALLOCATED', 'NO_PARTS']),
  taskIds: z.array(z.string()),
  approval: ApprovalRecordSchema.nullable(),
  approvalHistory: z.array(ApprovalRecordSchema),
  qcReviewId: z.string().nullable(),
  invoiceId: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  repeatOfJobId: z.string().nullable(),
  repeatAssessment: z
    .object({
      id: z.string().min(1),
      previousJobId: z.string().min(1),
      previousJobDisplayNumber: z.string().min(1),
      currentJobId: z.string().min(1),
      outcome: z.enum(['CONFIRMED_REPEAT', 'DIFFERENT_FAULT', 'INCONCLUSIVE']),
      reason: z.string().min(1),
      investigationRef: z.string(),
      assessedBy: z.string().min(1),
      assessedByName: z.string().min(1),
      assessedByRole: UserRoleSchema,
      assessedAt: z.string().min(1),
      flaggedCaseId: z.string().nullable(),
      previousCaseStatusAtDecision: z.string().nullable(),
      reinstatementRequired: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  repeatAssessmentHistory: z
    .array(
      z.object({
        id: z.string().min(1),
        previousJobId: z.string().min(1),
        previousJobDisplayNumber: z.string().min(1),
        currentJobId: z.string().min(1),
        outcome: z.enum(['CONFIRMED_REPEAT', 'DIFFERENT_FAULT', 'INCONCLUSIVE']),
        reason: z.string().min(1),
        investigationRef: z.string(),
        assessedBy: z.string().min(1),
        assessedByName: z.string().min(1),
        assessedByRole: UserRoleSchema,
        assessedAt: z.string().min(1),
        flaggedCaseId: z.string().nullable(),
        previousCaseStatusAtDecision: z.string().nullable(),
        reinstatementRequired: z.boolean().optional(),
      }),
    )
    .optional(),
  setupVersionId: z.string().nullable().optional(),
  setupVersionNumber: z.number().int().nonnegative().nullable().optional(),
  setupSeriesName: z.string().max(120).nullable().optional(),
  setupSnapshot: z.lazy(() => WorkshopSetupRuntimeSnapshotSchema).nullable().optional(),
  configManifestId: z.string().nullable().optional(),
  manifestHistoryIds: z.array(z.string()).optional(),
  customDiagnosticValues: z.array(z.lazy(() => WorkshopCustomFieldValueSchema)).max(50).optional(),
  appliedPackageIds: z.array(z.string().min(1)).max(20).optional(),
  revision: z.number().int().positive(),
  demo: z.boolean(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const EmbeddingMetadataSchema = z.object({
  modelId: z.string().min(1),
  dimensions: z.number().int().positive(),
  textHash: z.string().min(1),
  strategyVersion: z.string().min(1).optional(),
  vector: z.array(z.number().finite()),
  computedAt: z.string().min(1),
});

export const RepairCaseInvestigationSchema = z.object({
  testName: z.string().min(1),
  observedResult: z.string().min(1),
  measuredValue: z.string().nullable().optional(),
  unit: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const RepairCaseTaskSummarySchema = z.object({
  repairType: z.string().min(1),
  description: z.string().min(1),
  actualWork: z.string().nullable().optional(),
  status: z.enum(['PENDING', 'COMPLETED']),
});

export const RepairCasePartUsedSchema = z.object({
  sku: z.string().min(1),
  description: z.string().nullable().optional(),
  qty: z.number().int().positive(),
  identifier: z.string().nullable().optional(),
  unitPricePaise: z.number().int().nonnegative().nullable().optional(),
});

export const RepairCaseEvidenceSummarySchema = z.object({
  requirementType: z.string().min(1),
  label: z.string().nullable().optional(),
  validationStatus: z.string().min(1),
  summary: z.string().min(1),
});

export const RepairCaseQcOutcomeSchema = z.object({
  decision: z.string().min(1),
  reviewerRole: z.string().nullable().optional(),
  reviewedAt: z.string().nullable().optional(),
  physicalInspectionConfirmed: z.boolean().nullable().optional(),
  notes: z.string().nullable().optional(),
  beforeAfterFindings: z.string().nullable().optional(),
  evidenceSummary: z.array(RepairCaseEvidenceSummarySchema).optional(),
  reworkCount: z.number().int().nonnegative().optional(),
  reworkHistory: z.array(z.string()).optional(),
});

export const RepairCaseFollowUpStatusSchema = z.object({
  status: RecurringComplaintStatusSchema,
  followUpDate: z.string().nullable().optional(),
  repeatComplaint: z.boolean(),
  repeatFlagReason: z.string().nullable().optional(),
  flaggedAt: z.string().nullable().optional(),
});

export const RepairCaseTimelineEventSchema = z.object({
  timestamp: z.string().min(1),
  stage: z.string().min(1),
  label: z.string().min(1),
  actorRef: z.string().nullable().optional(),
  detail: z.string().nullable().optional(),
});

export const RepairCaseSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  synthetic: z.boolean(),
  provenance: z.string().min(1),
  branchId: z.string().min(1),
  tenantId: z.string().optional(),
  knowledgeScope: z.enum(['TENANT_PRIVATE', 'PLATFORM_SEED']).optional(),
  vehicle: VehicleSpecSchema,
  odometerKm: z.number().int().nonnegative().nullable().optional(),
  complaint: z.string().min(1),
  symptomDuration: z.string().nullable().optional(),
  occurrenceConditions: z.string().nullable().optional(),
  affectedSystem: z.string().nullable().optional(),
  complaintCategory: z.string().nullable().optional(),
  dtc: z.array(z.string()),
  symptomTags: z.array(z.string()),
  testsPerformed: z.array(z.string()),
  diagnosticInvestigations: z.array(RepairCaseInvestigationSchema).optional(),
  rootCause: z.string().min(1),
  ruledOutCauses: z.array(z.string()).optional(),
  repairSummary: z.string().min(1),
  tasksPerformed: z.array(RepairCaseTaskSummarySchema).optional(),
  partsConsumed: z.array(RepairCasePartUsedSchema).optional(),
  actualLabourMinutes: z.number().int().nonnegative().nullable().optional(),
  labourCostPaise: z.number().int().nonnegative().nullable().optional(),
  partsCostPaise: z.number().int().nonnegative().nullable().optional(),
  historicalCostPaise: z.number().int().nonnegative().nullable().optional(),
  beforeAfterFindings: z.string().nullable().optional(),
  qcOutcome: RepairCaseQcOutcomeSchema.nullable().optional(),
  technicianRef: z.string().nullable().optional(),
  followUpStatus: RepairCaseFollowUpStatusSchema.nullable().optional(),
  timeline: z.array(RepairCaseTimelineEventSchema).optional(),
  qualityStatus: z.string().min(1),
  repeatComplaint: z.boolean(),
  completedAt: z.string().min(1),
  sourceJobId: z.string().nullable(),
  eligibleForRetrieval: z.boolean(),
  embeddingMetadata: EmbeddingMetadataSchema.nullable(),
  indexStatus: z.string().min(1),
  enrichmentVersion: z.number().int().positive().optional(),
});

export const InventoryItemSchema = z.object({
  tenantId: z.string().min(1).optional(),
  branchId: z.string().min(1),
  sku: z.string().min(1),
  description: z.string().min(1),
  availableQty: z.number().int().nonnegative(),
  reservedQty: z.number().int().nonnegative(),
  demo: z.boolean(),
});

export const EvidenceTemplateRequirementSchema = z.object({
  requirementKey: z.string().min(1),
  type: z.string().min(1),
  label: z.string().min(1),
  required: z.boolean(),
  allowedRoles: z.array(UserRoleSchema),
  validation: z.record(z.string(), z.unknown()).optional(),
  validationStage: z.string().optional(),
  preQcSubmissionRequired: z.boolean().optional(),
});

export const EvidenceTemplateSchema = z.object({
  repairType: z.string().min(1),
  name: z.string().min(1),
  version: z.number().int().positive(),
  requirements: z.array(EvidenceTemplateRequirementSchema),
  notes: z.string().optional(),
  defaultDemoSku: z.string().nullable(),
});

export const AuditLogEntrySchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  actorId: z.string().min(1),
  actorRole: z.union([UserRoleSchema, z.literal('SYSTEM')]),
  branchId: z.string().nullable(),
  action: z.string().min(1),
  jobId: z.string().nullable(),
  beforeStage: z.string().nullable(),
  afterStage: z.string().nullable(),
  reason: z.string(),
  timestamp: z.string().min(1),
  requestId: z.string().min(1),
});

export const SeedMetaSchema = z.object({
  schemaVersion: z.number().int().positive(),
  repairCasesImportedAt: z.string().nullable(),
  repairCasesCount: z.number().int().nonnegative(),
  repairCasesEligibleCount: z.number().int().nonnegative(),
  repairCasesEnrichmentVersion: z.number().int().nonnegative().optional(),
  evidenceTemplatesImportedAt: z.string().nullable(),
  evidenceTemplatesCount: z.number().int().nonnegative(),
  usersSeededAt: z.string().nullable(),
});

export const StoreStateSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  revision: z.number().int().nonnegative(),
  tenantId: z.string().min(1),
  lastSavedAt: z.string().min(1),
  branches: z.array(BranchSchema),
  users: z.array(StoredUserSchema),
  customers: z.array(CustomerSchema),
  vehicles: z.array(VehicleSchema),
  bookings: z.array(BookingSchema),
  jobs: z.array(JobCardSchema),
  tasks: z.array(RepairTaskSchema),
  inventory: z.array(InventoryItemSchema),
  reservations: z.array(InventoryReservationSchema),
  repairCases: z.array(RepairCaseSchema),
  evidenceTemplates: z.array(EvidenceTemplateSchema),
  conditionalPartRequirements: z.array(EvidenceTemplateRequirementSchema),
  jobRequirements: z.array(JobRequirementSnapshotSchema),
  evidence: z.array(EvidenceRecordSchema),
  qcReviews: z.array(QcReviewSchema),
  invoices: z.array(InvoiceSchema),
  deliveries: z.array(DeliveryRecordSchema),
  feedback: z.array(FeedbackRecordSchema),
  workLogs: z.array(WorkLogEntrySchema).default([]),
  workshopSetupSeries: z.array(z.lazy(() => WorkshopSetupSeriesSchema)).default([]),
  workshopSetupVersions: z.array(z.lazy(() => WorkshopSetupVersionSchema)).default([]),
  dropdownMasterSeries: z.array(z.lazy(() => WorkshopDropdownMasterSeriesSchema)).default([]),
  dropdownMasterVersions: z.array(z.lazy(() => WorkshopDropdownMasterVersionSchema)).default([]),
  configManifests: z.array(z.lazy(() => WorkshopConfigurationManifestSchema)).default([]),
  brandingAssets: z.array(z.lazy(() => WorkshopBrandingAssetSchema)).default([]),
  brandingSeries: z.array(z.lazy(() => WorkshopBrandingSeriesSchema)).default([]),
  brandingVersions: z.array(z.lazy(() => WorkshopBrandingVersionSchema)).default([]),
  reportTemplateSeries: z.array(z.lazy(() => WorkshopReportTemplateSeriesSchema)).default([]),
  reportTemplateVersions: z.array(z.lazy(() => WorkshopReportTemplateVersionSchema)).default([]),
  issuedReports: z.array(z.lazy(() => IssuedReportRecordSchema)).default([]),
  reportAmendments: z.array(z.lazy(() => ReportAmendmentRecordSchema)).default([]),
  companies: z.array(CompanySchema).default([]),
  companyProvisioningRequests: z.array(CompanyProvisioningRequestSchema).default([]),
  companyMemberships: z.array(CompanyMembershipSchema).default([]),
  membershipInvitations: z.array(MembershipInvitationSchema).default([]),
  branchTransferLogs: z.array(BranchTransferLogSchema).default([]),
  auditLogs: z.array(AuditLogEntrySchema),
  tenantSequences: z
    .record(
      z.string(),
      z.object({
        job: z.record(z.string(), z.number().int().nonnegative()).optional(),
        invoice: z.record(z.string(), z.number().int().nonnegative()).optional(),
        report: z.record(z.string(), z.number().int().nonnegative()).optional(),
        amendment: z.record(z.string(), z.number().int().nonnegative()).optional(),
      }),
    )
    .optional(),
  seedMeta: SeedMetaSchema,
});

export type StoreState = z.infer<typeof StoreStateSchema>;

export const RepairCasesSeedFileSchema = z.object({
  metadata: z.object({
    schemaVersion: z.literal(1),
    enrichmentVersion: z.number().int().positive().optional(),
    datasetName: z.string(),
    tenantId: z.string(),
    synthetic: z.boolean(),
    recordCount: z.number().int().nonnegative(),
    eligibleCount: z.number().int().nonnegative(),
    warning: z.string(),
  }),
  cases: z.array(RepairCaseSchema),
});

export const EvidenceTemplatesSeedFileSchema = z.object({
  metadata: z.object({
    schemaVersion: z.literal(1),
    synthetic: z.boolean(),
    templateCount: z.number().int().nonnegative(),
    warning: z.string(),
  }),
  conditionalPartRequirements: z.array(EvidenceTemplateRequirementSchema),
  templates: z.array(EvidenceTemplateSchema),
  demoInventory: z.array(InventoryItemSchema),
});

export const SessionRecordSchema = z.object({
  tokenHash: z.string().min(1),
  userId: z.string().min(1),
  createdAt: z.string().min(1),
  expiresAt: z.string().min(1),
  lastSeenAt: z.string().min(1),
  activeCompanyId: z.string().min(1).optional(),
  membershipId: z.string().min(1).optional(),
  membershipVersion: z.number().int().positive().optional(),
  revokedAt: z.string().nullable().optional(),
});

export const SessionsFileSchema = z.object({
  schemaVersion: z.literal(1),
  sessions: z.array(SessionRecordSchema),
});

export const LoginRequestSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(128),
});

export const DemoLoginRequestSchema = z.object({
  username: z.string().trim().min(1, 'Demo username is required').max(64),
});

export const SwitchCompanyRequestSchema = z.object({
  targetCompanyId: z.string().trim().min(1, 'Company selection is required').max(80),
});

export const ProvisionCompanyRequestSchema = z.object({
  idempotencyKey: z.string().trim().min(4, 'Request key is required').max(128).optional(),
  companyName: z.string().trim().min(2, 'Workshop company name must be at least 2 characters').max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, 'Workshop URL code must be at least 2 characters')
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers, and hyphens only'),
  firstBranchName: z.string().trim().min(2, 'First branch name must be at least 2 characters').max(100),
  firstBranchCode: z.string().trim().max(24).optional(),
  firstBranchCity: z.string().trim().max(80).optional(),
  countryCode: z.string().trim().min(2).max(8).optional().default('IN'),
  currencyCode: z.string().trim().min(3).max(8).optional().default('INR'),
  timezone: z.string().trim().min(2).max(64).optional().default('Asia/Kolkata'),
  ownerName: z.string().trim().min(2, 'Owner name must be at least 2 characters').max(120).optional(),
  ownerEmail: z.string().trim().email('Enter a valid owner email address').max(180).optional(),
  ownerUsername: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'Username must be at least 3 characters')
    .max(64)
    .regex(/^[a-z0-9._-]+$/, 'Username may contain letters, numbers, dots, underscores, and hyphens')
    .optional(),
  ownerPassword: z.string().min(8, 'Password must be at least 8 characters').max(128).optional(),
  devIdentityConfirmed: z.boolean().optional(),
});

export const CreateCompanyBranchRequestSchema = z.object({
  name: z.string().trim().min(2, 'Branch name must be at least 2 characters').max(100),
  code: z.string().trim().max(24).optional(),
  city: z.string().trim().max(80).optional(),
});

export const CreateInvitationRequestSchema = z.object({
  email: z.string().trim().email('Enter a valid employee email address').max(180),
  role: UserRoleSchema,
  roles: z.array(UserRoleSchema).min(1).max(7).optional(),
  branchIds: z.array(z.string().trim().min(1)).min(1, 'Select at least one branch'),
  expiresInHours: z.number().int().min(1).max(168).optional().default(72),
});

export const AcceptInvitationRequestSchema = z.object({
  token: z.string().trim().min(16, 'Invitation token is required').max(256),
  email: z.string().trim().email('Enter your email address').max(180).optional(),
  displayName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120).optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'Username must be at least 3 characters')
    .max(64)
    .regex(/^[a-z0-9._-]+$/, 'Username may contain letters, numbers, dots, underscores, and hyphens')
    .optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128).optional(),
  devIdentityConfirmed: z.boolean().optional(),
});

export const UpdateMembershipRequestSchema = z.object({
  role: UserRoleSchema,
  roles: z.array(UserRoleSchema).min(1).max(7).optional(),
  branchIds: z.array(z.string().trim().min(1)).min(1, 'Select at least one branch'),
  reason: z.string().trim().max(500).optional(),
});

export const UpdateMembershipStatusRequestSchema = z.object({
  status: MembershipStatusSchema,
  reason: z.string().trim().min(3, 'Please record a brief reason').max(500),
});

export const TransferMembershipBranchesRequestSchema = z.object({
  toBranchIds: z.array(z.string().trim().min(1)).min(1, 'Select at least one destination branch'),
  reason: z.string().trim().min(3, 'Transfer reason is required').max(500),
  effectiveAt: z.string().trim().min(10).max(40).optional(),
});

// Phase 2 Request Schemas
export const CreateCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Customer name must be at least 2 characters').max(120),
  contact: z.string().trim().max(40).optional().default(''),
  branchId: z.string().trim().min(1, 'Branch is required'),
});

export const UpdateCustomerSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  contact: z.string().trim().max(40).optional(),
});

export const CreateVehicleSchema = z.object({
  customerId: z.string().trim().min(1, 'Customer is required'),
  branchId: z.string().trim().min(1, 'Branch is required'),
  registration: z.string().trim().min(3, 'Registration is required').max(32),
  make: z.string().trim().min(1, 'Vehicle make is required').max(60),
  model: z.string().trim().min(1, 'Vehicle model is required').max(60),
  year: z.number().int().min(1980).max(2035),
  engineVariant: z.string().trim().min(1, 'Engine variant is required').max(60),
  fuel: z.string().trim().min(1, 'Fuel type is required').max(30),
});

export const UpdateVehicleSchema = z.object({
  make: z.string().trim().min(1).max(60).optional(),
  model: z.string().trim().min(1).max(60).optional(),
  year: z.number().int().min(1980).max(2035).optional(),
  engineVariant: z.string().trim().min(1).max(60).optional(),
  fuel: z.string().trim().min(1).max(30).optional(),
  registration: z.string().trim().min(3).max(32).optional(),
});

export const CreateBookingSchema = z.object({
  customerId: z.string().trim().min(1, 'Customer is required'),
  vehicleId: z.string().trim().min(1, 'Vehicle is required'),
  branchId: z.string().trim().min(1, 'Branch is required'),
  serviceType: z.string().trim().min(1).max(80).optional(),
  appointmentAt: z.string().trim().min(1).optional(),
  preferredDeliveryAt: z.string().trim().max(80).nullable().optional(),
  complaint: z.string().trim().min(3, 'Complaint description is required').max(500),
  complaintDetails: z.string().trim().max(1500).optional(),
  symptomDuration: z.string().trim().max(120).optional(),
  walkIn: z.boolean().optional().default(false),
  repeatOfJobId: z.string().trim().min(1).nullable().optional(),
});

export const UpdateBookingSchema = z.object({
  serviceType: z.string().trim().min(1).max(80).optional(),
  appointmentAt: z.string().trim().min(1).optional(),
  preferredDeliveryAt: z.string().trim().max(80).nullable().optional(),
  complaint: z.string().trim().min(3).max(500).optional(),
  complaintDetails: z.string().trim().max(1500).optional(),
  symptomDuration: z.string().trim().max(120).optional(),
});

export const InspectBookingSchema = z.object({
  odometerKm: z.number().int().nonnegative().max(2000000),
  fuelLevel: z.string().trim().min(1, 'Fuel level is required').max(32),
  notes: z.string().trim().min(3, 'Inspection condition notes are required').max(1000),
  existingCondition: z.string().trim().max(120).optional(),
  damageNotes: z.string().trim().max(1000).optional(),
  checklist: z.array(IntakeChecklistItemSchema).max(30).optional(),
  expectedSetupVersionId: z.string().trim().nullable().optional(),
  customFieldValues: z.array(z.lazy(() => WorkshopCustomFieldValueInputSchema)).max(50).optional(),
  customChecklistValues: z.array(z.lazy(() => WorkshopCustomChecklistValueInputSchema)).max(50).optional(),
});

export const DiagnosticTestInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  testName: z.string().trim().min(1, 'Diagnostic test name is required').max(160),
  observedResult: z.string().trim().min(1, 'Observed result is required').max(500),
  measuredValue: z.string().trim().max(80).optional(),
  unit: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(800).optional(),
});

export const PatchJobSchema = z.object({
  expectedRevision: z.number().int().positive(),
  serviceType: z.string().trim().max(80).optional(),
  complaint: z.string().trim().min(3).max(500).optional(),
  complaintDetails: z.string().trim().max(1500).optional(),
  symptomDuration: z.string().trim().max(120).optional(),
  dtc: z.array(z.string().trim().min(2).max(20)).max(20).optional(),
  structuredSymptoms: z.array(z.string().trim().min(1).max(160)).max(30).optional(),
  affectedSystem: z.string().trim().max(160).optional(),
  symptomConditions: z.string().trim().max(500).optional(),
  diagnosticTests: z.array(DiagnosticTestInputSchema).max(50).optional(),
  ruledOutCauses: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  diagnosis: z.string().trim().max(2000).optional(),
  actualCause: z.string().trim().max(1000).optional(),
  repairSummary: z.string().trim().max(2000).optional(),
  expectedSetupVersionId: z.string().trim().nullable().optional(),
  customDiagnosticValues: z.array(z.lazy(() => WorkshopCustomFieldValueInputSchema)).max(50).optional(),
});

export const EstimateRequestSchema = z.object({
  expectedRevision: z.number().int().positive(),
  diagnosis: z.string().trim().max(2000).optional(),
  dtc: z.array(z.string().trim().min(2).max(20)).max(20).optional(),
  notes: z.string().trim().max(1000).optional().default(''),
  appliedPackageIds: z.array(z.string().trim().min(1)).max(20).optional(),
  items: z
    .array(
      z.object({
        repairType: z.string().trim().min(1),
        description: z.string().trim().min(2).max(300),
        labourPaise: z.number().int().nonnegative().max(100000000),
        estimatedDurationMinutes: z.number().int().nonnegative().max(10080).optional(),
        noPartsRequired: z.boolean().optional().default(false),
        parts: z
          .array(
            z.object({
              sku: z.string().trim().min(1),
              qty: z.number().int().positive().max(100),
              unitPricePaise: z.number().int().nonnegative().max(100000000),
            }),
          )
          .optional()
          .default([]),
      }),
    )
    .min(1, 'At least one repair task is required in an estimate'),
});

export const ApproveJobSchema = z.object({
  expectedRevision: z.number().int().positive(),
  decision: z.enum(['APPROVED', 'DECLINED']),
  customerName: z.string().trim().min(1, 'Customer approver name is required').max(120),
  note: z.string().trim().max(500).optional().default(''),
});

export const AssignJobSchema = z.object({
  expectedRevision: z.number().int().positive(),
  assignedTechnicianId: z.string().trim().min(1, 'Technician is required'),
  bay: z.string().trim().min(1, 'Service bay is required').max(40),
});

export const AllocatePartsSchema = z.object({
  expectedRevision: z.number().int().positive(),
  noPartsRequired: z.boolean().optional().default(false),
});

export const StartJobSchema = z.object({
  expectedRevision: z.number().int().positive(),
});

export const CompleteTaskSchema = z.object({
  expectedRevision: z.number().int().positive(),
  taskId: z.string().trim().min(1),
  actualWork: z.string().trim().min(3, 'Actual work summary is required').max(1000),
  partsConsumed: z.array(PartConsumedEntrySchema).max(30).optional(),
  linkedEvidenceIds: z.array(z.string().trim().min(1)).max(20).optional(),
  actualCause: z.string().trim().max(1000).optional(),
  repairSummary: z.string().trim().max(2000).optional(),
  customTaskValues: z.array(z.lazy(() => WorkshopCustomFieldValueInputSchema)).max(50).optional(),
  taskChecklistValues: z.array(z.lazy(() => WorkshopCustomChecklistValueInputSchema)).max(50).optional(),
});

export const CreateWorkLogSchema = z.object({
  expectedRevision: z.number().int().positive().optional(),
  taskId: z.string().trim().min(1).nullable().optional().default(null),
  action: z
    .enum([
      'TASK_STARTED',
      'TASK_PROGRESS_LOG',
      'INSPECTION_FINDING',
      'PARTS_CONSUMPTION_LOG',
      'REWORK_ACTION',
      'GENERAL_WORK_NOTE',
    ])
    .optional()
    .default('TASK_PROGRESS_LOG'),
  note: z.string().trim().min(3, 'Work log note must be at least 3 characters').max(1000),
  partsConsumed: z.array(PartConsumedEntrySchema).max(30).optional(),
  linkedEvidenceIds: z.array(z.string().trim().min(1)).max(20).optional(),
});

export const CancelJobSchema = z.object({
  expectedRevision: z.number().int().positive(),
  reason: z.string().trim().min(3, 'Cancellation reason is required').max(500),
});

// Phase 3 Request Schemas
export const SimilarCasesRequestSchema = z.object({
  expectedRevision: z.number().int().positive().optional(),
  threshold: z.number().min(0).max(1).optional(),
  maxResults: z.number().int().min(1).max(3).optional().default(3),
});

export const IndexPendingCasesSchema = z.object({
  batchSize: z.number().int().min(1).max(32).optional().default(8),
  forceReindex: z.boolean().optional().default(false),
});

export const FlagRepeatCaseSchema = z.object({
  reason: z.string().trim().min(3, 'Repeat complaint exclusion reason is required').max(500),
  linkedJobId: z.string().trim().min(1).optional(),
});

// Phase 4 Request Schemas
export const VerifyRequirementActionSchema = z.object({
  expectedRevision: z.number().int().positive().optional(),
  syntheticFixture: z.boolean().optional().default(false),
  note: z.string().trim().max(500).optional(),
});

export const SubmitQcSchema = z.object({
  expectedRevision: z.number().int().positive(),
});

export const QcReviewRequestSchema = z.object({
  expectedRevision: z.number().int().positive(),
  decision: z.enum(['APPROVED', 'REJECTED']),
  physicalInspectionConfirmed: z.boolean(),
  notes: z.string().trim().min(3, 'QC review notes must be at least 3 characters').max(1500),
  taskChecks: z.array(QcTaskCheckSchema).max(50).optional(),
  beforeAfterFindings: z.string().trim().max(1500).optional(),
});

// Phase 5 Request Schemas
export const CreateInvoiceSchema = z.object({
  expectedRevision: z.number().int().positive(),
  estimateVersion: z.number().int().positive().optional(),
});

export const RecordPaymentSchema = z.object({
  expectedRevision: z.number().int().positive(),
  invoiceId: z.string().trim().min(1).optional(),
  estimateVersion: z.number().int().positive().optional(),
  amountPaise: z.number().int().positive('Payment amount must be greater than zero'),
  paymentMethod: z
    .enum(['MANUAL_DEMO_CASH', 'MANUAL_DEMO_UPI', 'MANUAL_DEMO_CARD'])
    .optional()
    .default('MANUAL_DEMO_UPI'),
  paymentReference: z.string().trim().min(2, 'Payment reference is required').max(120),
  syntheticManualPayment: z.boolean().optional().default(true),
});

export const ReleaseVehicleSchema = z.object({
  expectedRevision: z.number().int().positive().optional(),
  confirmation: z.string().trim().min(3).max(500).optional(),
  outcomeSummary: z.string().trim().max(1500).optional(),
  handoverChecklist: z.array(HandoverChecklistItemSchema).max(20).optional(),
  serviceRecommendations: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
});

export const SubmitFeedbackSchema = z.object({
  expectedRevision: z.number().int().positive().optional(),
  comment: z.string().trim().min(3, 'Feedback comment must be at least 3 characters').max(1000),
  rating: z.number().int().min(1).max(5).nullable().optional().default(null),
  followUpDate: z.string().trim().max(64).nullable().optional().default(null),
  recurringComplaintStatus: RecurringComplaintStatusSchema.optional(),
  repeatComplaint: z.boolean().optional().default(false),
  previousJobId: z.string().trim().min(1).nullable().optional().default(null),
});

export const RepeatAssessmentOutcomeSchema = z.enum([
  'CONFIRMED_REPEAT',
  'DIFFERENT_FAULT',
  'INCONCLUSIVE',
]);

export const ConfirmRepeatComplaintSchema = z.object({
  expectedRevision: z.number().int().positive(),
  previousJobId: z.string().trim().min(1, 'Previous job ID is required'),
  outcome: RepeatAssessmentOutcomeSchema.optional().default('CONFIRMED_REPEAT'),
  investigationRef: z.string().trim().max(500).optional().default(''),
  reason: z.string().trim().min(3, 'Manager assessment reason is required').max(1000),
});

// --- AI-Assisted Workshop Setup Schemas ---

export const WorkshopSetupScopeTypeSchema = z.enum(['TENANT', 'BRANCH']);
export const WorkshopSetupMergeModeSchema = z.enum(['EXTEND', 'REPLACE']);
export const WorkshopPolicyLayerSchema = z.enum(['PLATFORM', 'COMPANY', 'BRANCH_SERVICE']);
export const WorkshopDataClassificationSchema = z.enum([
  'PRIVATE_OPERATIONAL',
  'INTERNAL_TECHNICAL',
  'CUSTOMER_VISIBLE',
  'CANDIDATE_KNOWLEDGE',
]);
export const WorkshopExtensionPointIdSchema = z.enum([
  'booking.intake_form',
  'booking.intake_checklist',
  'booking.intake_media',
  'job.diagnosis_form',
  'job.estimate_presets',
  'task.evidence_policy',
  'qc.review_checklist',
  'delivery.handover_checklist',
  'report.passport_template',
  'task.diagnostic_fields',
  'task.repair_checklist',
]);
export const WorkshopValidationCheckpointSchema = z.enum([
  'NONE',
  'COMPLETE_INTAKE_INSPECTION',
  'PATCH_JOB_DIAGNOSIS',
  'BEFORE_ESTIMATE',
  'ESTIMATE_SUBMISSION_AND_APPROVAL',
  'BEFORE_TASK_COMPLETE',
  'PRE_QC_SUBMIT_AND_RELEASE_GATE',
  'QC_REVIEW_SUBMISSION',
  'RELEASE_GATE_VERIFICATION',
  'ON_PASSPORT_READ_AND_PRINT',
]);
export const WorkshopSetupSectionSchema = z.enum(['INTAKE', 'DIAGNOSIS', 'TASK']);
export const WorkshopCustomFieldTypeSchema = z.enum([
  'SHORT_TEXT',
  'LONG_TEXT',
  'NUMBER',
  'SINGLE_CHOICE',
  'YES_NO_NOT_CHECKED',
  'DATE',
  'PHOTO_ATTACHMENT',
]);

export const WorkshopChoiceSourceTypeSchema = z.enum([
  'STATIC',
  'MASTER_DATA',
  'DEPENDENT',
  'BACKEND_ENTITY',
]);

export const WorkshopBackendChoiceEntitySchema = z.enum([
  'BRANCH_TECHNICIANS',
  'BRANCH_INVENTORY_SKUS',
  'REPAIR_TEMPLATES',
  'SERVICE_TYPES',
  'ACCESSIBLE_BRANCHES',
]);

export const WorkshopFieldOptionSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/i, 'Option ID must be alphanumeric slug'),
  label: z.string().trim().min(1).max(80),
  tamilLabel: z.string().trim().max(120).optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  parentOptionIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
});

export const WorkshopDropdownMasterItemSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/i, 'Item ID must be alphanumeric slug'),
  label: z.string().trim().min(1).max(120),
  tamilLabel: z.string().trim().max(160).optional(),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
  parentOptionIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
});

export const WorkshopDropdownMasterDraftSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(300).optional(),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  parentMasterId: z.string().trim().min(1).max(80).nullable().optional(),
  items: z.array(WorkshopDropdownMasterItemSchema).min(1).max(200),
  changeSummary: z.string().trim().max(500).optional(),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopDropdownMasterSeriesSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  machineKey: z.string().min(1),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().nullable(),
  name: z.string().min(1),
  description: z.string().optional(),
  parentMasterId: z.string().nullable().optional(),
  activePublishedVersionId: z.string().nullable(),
  draftRevision: z.number().int().nonnegative(),
  draft: WorkshopDropdownMasterDraftSchema.nullable(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopDropdownMasterVersionSchema = z.object({
  id: z.string().min(1),
  masterId: z.string().min(1),
  versionNumber: z.number().int().positive(),
  tenantId: z.string().min(1),
  machineKey: z.string().min(1),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().nullable(),
  name: z.string().min(1),
  description: z.string().optional(),
  parentMasterId: z.string().nullable().optional(),
  items: z.array(WorkshopDropdownMasterItemSchema).min(1).max(200),
  sha256: z.string().min(1),
  status: z.enum(['PUBLISHED', 'ARCHIVED']),
  changeSummary: z.string().max(500),
  publishedAt: z.string().min(1),
  publishedBy: z.string().min(1),
  restoredFromVersionId: z.string().nullable().optional(),
});

export const WorkshopPinnedDropdownMasterSchema = z.object({
  masterId: z.string().min(1),
  masterVersionId: z.string().min(1),
  versionNumber: z.number().int().positive(),
  name: z.string().min(1),
  machineKey: z.string().min(1),
  parentMasterId: z.string().nullable().optional(),
  sha256: z.string().min(1),
  items: z.array(WorkshopDropdownMasterItemSchema).min(1).max(200),
});

export const WorkshopConditionOperatorSchema = z.enum([
  'EQUALS',
  'NOT_EQUALS',
  'CONTAINS',
  'NOT_CONTAINS',
  'GT',
  'LT',
  'GTE',
  'LTE',
  'IS_EMPTY',
  'IS_NOT_EMPTY',
]);

export const WorkshopFieldConditionClauseSchema = z.object({
  id: z.string().trim().min(1).max(64),
  sourceFieldId: z.string().trim().min(1).max(64),
  operator: WorkshopConditionOperatorSchema,
  value: z.lazy(() => WorkshopCustomValuePrimitiveSchema).optional(),
});

export const WorkshopFieldRuleGroupSchema = z.object({
  combinator: z.enum(['AND', 'OR']),
  behavior: z.enum(['SHOW_WHEN', 'HIDE_WHEN']).optional(),
  clauses: z.array(WorkshopFieldConditionClauseSchema).max(20),
});

export const WorkshopCustomFieldDefSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/, 'Field ID must be lowercase slug'),
  fieldId: z.string().trim().min(1).max(64).optional(),
  machineKey: z.string().trim().min(1).max(64).optional(),
  formId: z.string().trim().min(1).max(80).optional(),
  extensionPointId: WorkshopExtensionPointIdSchema.optional(),
  label: z.string().trim().min(1).max(120),
  tamilLabel: z.string().trim().max(160).optional(),
  historicalLabels: z.array(z.string().max(120)).max(20).optional(),
  helperText: z.string().trim().max(240).optional(),
  section: WorkshopSetupSectionSchema,
  type: WorkshopCustomFieldTypeSchema,
  unit: z.string().trim().max(24).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  options: z.array(WorkshopFieldOptionSchema).max(50).optional(),
  choiceSource: WorkshopChoiceSourceTypeSchema.optional(),
  masterId: z.string().trim().min(1).max(80).nullable().optional(),
  masterVersionId: z.string().trim().min(1).max(80).nullable().optional(),
  masterVersionNumber: z.number().int().positive().nullable().optional(),
  parentFieldId: z.string().trim().min(1).max(64).nullable().optional(),
  backendEntitySource: WorkshopBackendChoiceEntitySchema.nullable().optional(),
  requiredAtIntake: z.boolean(),
  required: z.boolean().optional(),
  validationCheckpoint: WorkshopValidationCheckpointSchema.optional(),
  allowNotApplicable: z.boolean(),
  customerDisplayAllowed: z.boolean().default(false),
  lockedPrivacy: z.boolean().optional(),
  lockedRequired: z.boolean().optional(),
  policyLayer: WorkshopPolicyLayerSchema.optional(),
  dataClassification: WorkshopDataClassificationSchema.optional(),
  order: z.number().int().min(0).max(500),
  active: z.boolean(),
  mappedCoreFieldId: z.string().trim().max(64).nullable().optional(),
  applicableRepairTypes: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  visibilityRule: WorkshopFieldRuleGroupSchema.nullable().optional(),
  requiredRule: WorkshopFieldRuleGroupSchema.nullable().optional(),
});

export const WorkshopChecklistItemDefSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/, 'Checklist ID must be lowercase slug'),
  machineKey: z.string().trim().min(1).max(64).optional(),
  formId: z.string().trim().min(1).max(80).optional(),
  extensionPointId: WorkshopExtensionPointIdSchema.optional(),
  section: z.enum(['INTAKE', 'TASK']).optional(),
  applicableRepairTypes: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  label: z.string().trim().min(1).max(120),
  historicalLabels: z.array(z.string().max(120)).max(20).optional(),
  helperText: z.string().trim().max(240).optional(),
  requiredAtIntake: z.boolean(),
  allowNotApplicable: z.boolean(),
  customerDisplayAllowed: z.boolean().default(false),
  lockedPrivacy: z.boolean().optional(),
  lockedRequired: z.boolean().optional(),
  policyLayer: WorkshopPolicyLayerSchema.optional(),
  order: z.number().int().min(0).max(500),
  active: z.boolean(),
});

export const WorkshopServicePresetPartSchema = z.object({
  sku: z.string().trim().min(1).max(80),
  qty: z.number().int().positive().max(100),
  unitPricePaise: z.number().int().nonnegative().max(100000000).nullable().optional(),
});

export const WorkshopServicePresetItemSchema = z.object({
  repairType: z.string().trim().min(1).max(80),
  description: z.string().trim().min(2).max(300),
  defaultLabourPaise: z.number().int().nonnegative().max(100000000).nullable().optional(),
  estimatedDurationMinutes: z.number().int().nonnegative().max(10080).nullable().optional(),
  noPartsRequired: z.boolean().optional(),
  defaultParts: z.array(WorkshopServicePresetPartSchema).max(20).optional(),
});

export const WorkshopServicePresetSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/, 'Preset ID must be lowercase slug'),
  machineKey: z.string().trim().min(1).max(64).optional(),
  formId: z.string().trim().min(1).max(80).optional(),
  extensionPointId: WorkshopExtensionPointIdSchema.optional(),
  name: z.string().trim().min(2).max(100),
  serviceType: z.string().trim().min(1).max(80),
  items: z.array(WorkshopServicePresetItemSchema).min(1).max(20),
  policyLayer: WorkshopPolicyLayerSchema.optional(),
  active: z.boolean(),
});

export const WorkshopAdditionalEvidenceTypeSchema = z.enum([
  'IMAGE_QUALITY',
  'REPORT_OCR',
  'TECHNICIAN_CONFIRMATION',
]);

export const WorkshopAdditionalEvidenceRuleSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/, 'Rule ID must be lowercase slug'),
  machineKey: z.string().trim().min(1).max(64).optional(),
  repairType: z.string().trim().min(1).max(80),
  requirementKey: z.string().trim().min(2).max(80),
  type: WorkshopAdditionalEvidenceTypeSchema,
  label: z.string().trim().min(2).max(160),
  helperText: z.string().trim().max(300).optional(),
  required: z.boolean(),
  customerDisplayAllowed: z.boolean().default(false).optional(),
  policyLayer: WorkshopPolicyLayerSchema.optional(),
  active: z.boolean(),
});

export const WorkshopVehicleFilterSchema = z.object({
  makes: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  models: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  fuelTypes: z.array(z.string().trim().min(1).max(30)).max(15).optional(),
  yearFrom: z.number().int().min(1980).max(2035).nullable().optional(),
  yearTo: z.number().int().min(1980).max(2035).nullable().optional(),
});

export const WorkshopServicePackageSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/, 'Package ID must be lowercase slug'),
  machineKey: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(300).optional(),
  active: z.boolean(),
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  serviceType: z.string().trim().min(1).max(80),
  vehicleFilter: WorkshopVehicleFilterSchema.nullable().optional(),
  repairTypes: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  intakeFieldIds: z.array(z.string().trim().min(1).max(64)).max(40),
  diagnosisFieldIds: z.array(z.string().trim().min(1).max(64)).max(40),
  taskFieldIds: z.array(z.string().trim().min(1).max(64)).max(40),
  checklistItemIds: z.array(z.string().trim().min(1).max(64)).max(40),
  taskChecklistItemIds: z.array(z.string().trim().min(1).max(64)).max(40),
  estimatePresetItems: z.array(WorkshopServicePresetItemSchema).max(20),
  additionalEvidenceRules: z.array(WorkshopAdditionalEvidenceRuleSchema).max(20),
  customerReportEligible: z.boolean().optional(),
  policyLayer: WorkshopPolicyLayerSchema.optional(),
});

export const WorkshopImportProvenanceSchema = z.object({
  method: z.enum(['OCR_TESSERACT_BGE', 'OCR_TESSERACT_EXACT_ONLY', 'MANUAL']),
  sourceKind: z.enum(['PNG', 'JPEG', 'MANUAL']),
  importedAt: z.string().min(1),
  importedBy: z.string().min(1),
  semanticStatus: z.enum(['USED', 'UNAVAILABLE', 'SKIPPED']),
  candidateCount: z.number().int().nonnegative(),
  acceptedNewCount: z.number().int().nonnegative(),
  mappedCoreCount: z.number().int().nonnegative(),
  ignoredCount: z.number().int().nonnegative(),
  ocrConfidence: z.number().min(0).max(100).nullable().optional(),
  processingTimeMs: z.number().int().nonnegative().optional(),
  manuallyAddedCount: z.number().int().nonnegative().optional(),
  reordered: z.boolean().optional(),
  rejectedCount: z.number().int().nonnegative().optional(),
  disclaimer: z.string().max(500),
});

export const WorkshopSetupDraftSchema = z.object({
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  serviceType: z.string().trim().min(1).max(80),
  mergeMode: WorkshopSetupMergeModeSchema.optional(),
  fields: z.array(WorkshopCustomFieldDefSchema).max(40),
  checklistItems: z.array(WorkshopChecklistItemDefSchema).max(40),
  servicePresets: z.array(WorkshopServicePresetSchema).max(20),
  servicePackages: z.array(WorkshopServicePackageSchema).max(30).optional(),
  additionalEvidenceRules: z.array(WorkshopAdditionalEvidenceRuleSchema).max(40).optional(),
  changeSummary: z.string().trim().max(500).optional(),
  importProvenance: WorkshopImportProvenanceSchema.nullable().optional(),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopSetupSeriesSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().nullable(),
  serviceType: z.string().min(1),
  name: z.string().min(1),
  activePublishedVersionId: z.string().nullable(),
  draftRevision: z.number().int().nonnegative(),
  draft: WorkshopSetupDraftSchema.nullable(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopSetupVersionSchema = z.object({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  versionNumber: z.number().int().positive(),
  tenantId: z.string().min(1),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().nullable(),
  serviceType: z.string().min(1),
  name: z.string().min(1),
  mergeMode: WorkshopSetupMergeModeSchema.optional(),
  dependencyDigest: z.string().nullable().optional(),
  pinnedDropdownMasters: z.array(WorkshopPinnedDropdownMasterSchema).optional(),
  status: z.enum(['PUBLISHED', 'ARCHIVED']),
  fields: z.array(WorkshopCustomFieldDefSchema).max(40),
  checklistItems: z.array(WorkshopChecklistItemDefSchema).max(40),
  servicePresets: z.array(WorkshopServicePresetSchema).max(20),
  servicePackages: z.array(WorkshopServicePackageSchema).max(30).optional(),
  additionalEvidenceRules: z.array(WorkshopAdditionalEvidenceRuleSchema).max(40).optional(),
  changeSummary: z.string().max(500),
  importProvenance: WorkshopImportProvenanceSchema.nullable().optional(),
  publishedAt: z.string().min(1),
  publishedBy: z.string().min(1),
  restoredFromVersionId: z.string().nullable().optional(),
});

export const WorkshopDependencyRefSchema = z.object({
  kind: z.enum(['SETUP_VERSION', 'EVIDENCE_TEMPLATE', 'PLATFORM_POLICY', 'DROPDOWN_MASTER']),
  scopeType: WorkshopSetupScopeTypeSchema.optional(),
  branchId: z.string().nullable().optional(),
  serviceType: z.string().optional(),
  seriesId: z.string().nullable().optional(),
  versionId: z.string().nullable(),
  versionNumber: z.number().int().nonnegative().optional(),
  mergeMode: z.union([WorkshopSetupMergeModeSchema, z.literal('LEGACY_REPLACE')]).nullable().optional(),
  repairType: z.string().optional(),
  masterId: z.string().optional(),
  sha256: z.string().nullable().optional(),
});

export const WorkshopScopeLayerTraceSchema = z.object({
  layer: WorkshopPolicyLayerSchema,
  sourceLabel: z.string().min(1),
  scopeType: z.enum(['TENANT', 'BRANCH', 'PLATFORM', 'STANDARD']),
  branchId: z.string().nullable(),
  serviceType: z.string().min(1),
  seriesId: z.string().nullable(),
  versionId: z.string().nullable(),
  versionNumber: z.number().int().nonnegative(),
  mergeModeApplied: z.enum(['EXTEND', 'REPLACE', 'LEGACY_REPLACE', 'PLATFORM_LOCKED']),
  applied: z.boolean(),
});

export const WorkshopSetupRuntimeSnapshotSchema = z.object({
  setupVersionId: z.string().nullable(),
  seriesId: z.string().nullable(),
  setupVersionNumber: z.number().int().nonnegative(),
  setupSeriesName: z.string().min(1),
  scopeType: z.enum(['TENANT', 'BRANCH', 'STANDARD']),
  branchId: z.string().nullable(),
  serviceType: z.string().min(1),
  precedenceLevel: z.number().int().min(1).max(5),
  precedenceLabel: z.string().min(1),
  isStandardBaseline: z.boolean(),
  mergeModeApplied: z.enum(['EXTEND', 'REPLACE', 'LEGACY_REPLACE']).optional(),
  platformPolicyVersion: z.string().optional(),
  protectedInvariants: z.array(z.string()).optional(),
  appliedLayers: z.array(WorkshopScopeLayerTraceSchema).optional(),
  dependencyDigest: z.string().optional(),
  dependencies: z.array(WorkshopDependencyRefSchema).optional(),
  pinnedDropdownMasters: z.array(WorkshopPinnedDropdownMasterSchema).optional(),
  fields: z.array(WorkshopCustomFieldDefSchema).max(80),
  checklistItems: z.array(WorkshopChecklistItemDefSchema).max(80),
  servicePresets: z.array(WorkshopServicePresetSchema).max(40),
  servicePackages: z.array(WorkshopServicePackageSchema).max(60).optional(),
  additionalEvidenceRules: z.array(WorkshopAdditionalEvidenceRuleSchema).max(80).optional(),
});

export const WorkshopTaskConfigSnapshotSchema = z.object({
  manifestId: z.string().min(1),
  approvedEstimateVersion: z.number().int().positive(),
  repairType: z.string().min(1),
  appliedPackageIds: z.array(z.string().min(1)).optional(),
  appliedPackageNames: z.array(z.string().min(1)).optional(),
  taskFields: z.array(WorkshopCustomFieldDefSchema).max(40),
  taskChecklistItems: z.array(WorkshopChecklistItemDefSchema).max(40),
  pinnedDropdownMasters: z.array(WorkshopPinnedDropdownMasterSchema),
  additionalEvidenceRules: z.array(WorkshopAdditionalEvidenceRuleSchema).max(40),
  pinnedAt: z.string().min(1),
});

export const WorkshopTaskConfigRefSchema = z.object({
  manifestId: z.string().min(1),
  approvedEstimateVersion: z.number().int().positive(),
  repairType: z.string().min(1),
  extensionPointId: z.literal('task.evidence_policy'),
  templateVersion: z.number().int().positive(),
  templateSha256: z.string().min(1),
  conditionalPartsApplied: z.boolean(),
  requirementKeys: z.array(z.string()),
  pinnedAt: z.string().min(1),
  taskExtensionPoints: z.array(WorkshopExtensionPointIdSchema).optional(),
  packageIds: z.array(z.string()).optional(),
  taskFieldIds: z.array(z.string()).optional(),
  taskChecklistItemIds: z.array(z.string()).optional(),
  additionalRequirementKeys: z.array(z.string()).optional(),
});

export const WorkshopConfigurationManifestSchema = z.object({
  manifestId: z.string().min(1),
  manifestRevision: z.number().int().positive(),
  previousManifestId: z.string().nullable(),
  tenantId: z.string().min(1),
  branchId: z.string().min(1),
  serviceType: z.string().min(1),
  bookingId: z.string().nullable(),
  jobId: z.string().nullable(),
  estimateVersion: z.number().int().positive().nullable(),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
  reason: z.string().min(1),
  platformPolicyVersion: z.string().min(1),
  resolvedFromVersionId: z.string().nullable(),
  resolvedFromSeriesId: z.string().nullable(),
  resolvedFromVersionNumber: z.number().int().nonnegative(),
  mergeModeApplied: z.enum(['EXTEND', 'REPLACE', 'LEGACY_REPLACE']),
  dependencyDigest: z.string().min(1),
  dependencyVersions: z.array(WorkshopDependencyRefSchema),
  extensionPoints: z.object({
    'booking.intake_form': z.object({
      formId: z.string(),
      versionId: z.string().nullable(),
      fieldIds: z.array(z.string()),
      machineKeys: z.array(z.string()),
    }),
    'booking.intake_checklist': z.object({
      formId: z.string(),
      versionId: z.string().nullable(),
      itemIds: z.array(z.string()),
    }),
    'booking.intake_media': z.object({
      formId: z.string(),
      versionId: z.string().nullable(),
      fieldIds: z.array(z.string()),
    }),
    'job.diagnosis_form': z.object({
      formId: z.string(),
      versionId: z.string().nullable(),
      fieldIds: z.array(z.string()),
      machineKeys: z.array(z.string()),
    }),
    'job.estimate_presets': z.object({
      formId: z.string(),
      versionId: z.string().nullable(),
      presetIds: z.array(z.string()),
    }),
    'task.evidence_policy': z.object({
      policyVersion: z.string(),
      taskPolicies: z.array(
        z.object({
          taskId: z.string(),
          repairType: z.string(),
          templateVersion: z.number().int().positive(),
          templateSha256: z.string(),
          conditionalPartsApplied: z.boolean(),
          requirementKeys: z.array(z.string()),
          additionalRequirementKeys: z.array(z.string()).optional(),
        }),
      ),
    }),
    'task.diagnostic_fields': z
      .object({
        formId: z.string(),
        versionId: z.string().nullable(),
        fieldIds: z.array(z.string()),
        machineKeys: z.array(z.string()),
      })
      .optional(),
    'task.repair_checklist': z
      .object({
        formId: z.string(),
        versionId: z.string().nullable(),
        itemIds: z.array(z.string()),
      })
      .optional(),
    'services.packages': z
      .object({
        versionId: z.string().nullable(),
        packageIds: z.array(z.string()),
        additionalRuleIds: z.array(z.string()),
      })
      .optional(),
    'qc.review_checklist': z.object({
      policyVersion: z.string(),
      independentQcRequired: z.boolean(),
    }),
    'delivery.handover_checklist': z.object({
      policyVersion: z.string(),
      releaseGateInvariants: z.number().int().positive(),
    }),
    'report.passport_template': z.object({
      policyVersion: z.string(),
      customerOptInDefaultOff: z.boolean(),
    }),
  }),
  effectiveSnapshot: WorkshopSetupRuntimeSnapshotSchema,
});

export const WorkshopCustomValuePrimitiveSchema = z.union([
  z.string().max(2000),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const WorkshopCustomFieldValueSchema = z.object({
  fieldId: z.string().min(1).max(64),
  labelSnapshot: z.string().min(1).max(120),
  section: WorkshopSetupSectionSchema,
  type: WorkshopCustomFieldTypeSchema,
  value: WorkshopCustomValuePrimitiveSchema,
  attachmentId: z.string().trim().min(1).max(120).optional(),
  unitSnapshot: z.string().max(24).optional(),
  optionLabelSnapshot: z.string().max(80).optional(),
  notApplicable: z.boolean().optional(),
  naReason: z.string().max(300).optional(),
  customerDisplayAllowedSnapshot: z.boolean().optional(),
  recordedAt: z.string().min(1),
  recordedBy: z.string().min(1),
});

export const WorkshopCustomChecklistStatusSchema = z.enum([
  'OK',
  'ATTENTION',
  'NA',
  'NOT_CHECKED',
]);

export const WorkshopCustomChecklistValueSchema = z.object({
  itemId: z.string().min(1).max(64),
  labelSnapshot: z.string().min(1).max(120),
  status: WorkshopCustomChecklistStatusSchema,
  note: z.string().max(300).optional(),
  naReason: z.string().max(300).optional(),
  customerDisplayAllowedSnapshot: z.boolean().optional(),
  recordedAt: z.string().min(1),
  recordedBy: z.string().min(1),
});

export const WorkshopCustomFieldValueInputSchema = z.object({
  fieldId: z.string().trim().min(1).max(64),
  value: WorkshopCustomValuePrimitiveSchema.optional(),
  attachmentId: z.string().trim().min(1).max(120).optional(),
  notApplicable: z.boolean().optional(),
  naReason: z.string().trim().max(300).optional(),
});

export const WorkshopCustomChecklistValueInputSchema = z.object({
  itemId: z.string().trim().min(1).max(64),
  status: WorkshopCustomChecklistStatusSchema,
  note: z.string().trim().max(300).optional(),
  naReason: z.string().trim().max(300).optional(),
});

export const CreateWorkshopSetupSeriesSchema = z.object({
  name: z.string().trim().min(2, 'Setup name must be at least 2 characters').max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  serviceType: z.string().trim().min(1).max(80),
  targetExtensionPointId: WorkshopExtensionPointIdSchema.optional(),
  mergeMode: WorkshopSetupMergeModeSchema.optional(),
  cloneFromEffective: z.boolean().optional().default(true),
  cloneFromSeriesId: z.string().trim().min(1).optional(),
  fields: z.array(WorkshopCustomFieldDefSchema).max(40).optional(),
  checklistItems: z.array(WorkshopChecklistItemDefSchema).max(40).optional(),
  servicePresets: z.array(WorkshopServicePresetSchema).max(20).optional(),
  servicePackages: z.array(WorkshopServicePackageSchema).max(30).optional(),
  additionalEvidenceRules: z.array(WorkshopAdditionalEvidenceRuleSchema).max(40).optional(),
  importProvenance: WorkshopImportProvenanceSchema.nullable().optional(),
});

export const SaveWorkshopSetupDraftSchema = z.object({
  expectedDraftRevision: z.number().int().nonnegative(),
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  serviceType: z.string().trim().min(1).max(80),
  mergeMode: WorkshopSetupMergeModeSchema.optional(),
  fields: z.array(WorkshopCustomFieldDefSchema).max(40),
  checklistItems: z.array(WorkshopChecklistItemDefSchema).max(40),
  servicePresets: z.array(WorkshopServicePresetSchema).max(20),
  servicePackages: z.array(WorkshopServicePackageSchema).max(30).optional(),
  additionalEvidenceRules: z.array(WorkshopAdditionalEvidenceRuleSchema).max(40).optional(),
  changeSummary: z.string().trim().max(500).optional(),
  importProvenance: WorkshopImportProvenanceSchema.nullable().optional(),
});

export const PublishWorkshopSetupSchema = z.object({
  expectedDraftRevision: z.number().int().nonnegative(),
  expectedDependencyDigest: z.string().trim().min(1).optional(),
  mergeMode: WorkshopSetupMergeModeSchema.optional(),
  changeSummary: z.string().trim().max(500).optional(),
  confirmFutureBookingsOnly: z.boolean().refine((v) => v === true, {
    message: 'Please confirm this setup applies to new bookings only.',
  }),
});

export const RevertWorkshopSetupSchema = z.object({
  versionId: z.string().trim().min(1, 'Version ID to restore is required'),
  expectedDependencyDigest: z.string().trim().min(1).optional(),
  changeSummary: z.string().trim().max(500).optional(),
  confirmFutureBookingsOnly: z.boolean().refine((v) => v === true, {
    message: 'Please confirm restoring publishes a new version for future bookings only.',
  }),
});

export const DuplicateWorkshopSetupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  serviceType: z.string().trim().min(1).max(80),
});

export const CreateDropdownMasterSchema = z.object({
  name: z.string().trim().min(2, 'Master list name must be at least 2 characters').max(120),
  description: z.string().trim().max(300).optional(),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  parentMasterId: z.string().trim().min(1).max(80).nullable().optional(),
  items: z.array(WorkshopDropdownMasterItemSchema).min(1, 'At least one item is required').max(200),
});

export const SaveDropdownMasterDraftSchema = z.object({
  expectedDraftRevision: z.number().int().nonnegative(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(300).optional(),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  parentMasterId: z.string().trim().min(1).max(80).nullable().optional(),
  items: z.array(WorkshopDropdownMasterItemSchema).min(1).max(200),
  changeSummary: z.string().trim().max(500).optional(),
});

export const PublishDropdownMasterSchema = z.object({
  expectedDraftRevision: z.number().int().nonnegative(),
  changeSummary: z.string().trim().max(500).optional(),
});

export const RevertDropdownMasterSchema = z.object({
  versionId: z.string().trim().min(1, 'Version ID to restore is required'),
  changeSummary: z.string().trim().max(500).optional(),
});

export const ResolveFieldChoicesRequestSchema = z.object({
  branchId: z.string().trim().min(1, 'Branch is required'),
  serviceType: z.string().trim().max(80).optional(),
  bookingId: z.string().trim().min(1).optional(),
  jobId: z.string().trim().min(1).optional(),
  taskId: z.string().trim().min(1).optional(),
  repairType: z.string().trim().max(80).optional(),
  fieldId: z.string().trim().min(1, 'Field ID is required'),
  parentValue: z.string().trim().max(120).nullable().optional(),
  draftFields: z.array(WorkshopCustomFieldDefSchema).max(40).optional(),
});

// =========================================================================
// PHASE 7: Branding, Report Designer, Issued Report Snapshots & Amendments
// =========================================================================

const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code like #155EEF');

export const ReportTypographyPresetSchema = z.enum(['INTER', 'SYSTEM_SANS', 'CLASSIC_SERIF']);
export const ReportLayoutPresetSchema = z.enum(['EXECUTIVE_A4', 'COMPACT_A4', 'CLASSIC_BORDERED']);
export const ReportPhotoPresentationSchema = z.enum(['GRID_2COL', 'COMPACT_LIST']);
export const ReportChecklistPresentationSchema = z.enum(['TABLE', 'COMPACT']);

export const ReportSectionIdSchema = z.enum([
  'vehicle_details',
  'complaint',
  'diagnosis',
  'repair_work',
  'approved_parts',
  'measurements',
  'inspection_findings',
  'repair_evidence',
  'independent_qc',
  'billing_summary',
  'customer_instructions',
  'custom_fields',
  'intake_photos',
]);

export const WorkshopBrandingAssetSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().min(1).nullable(),
  storedFilename: z.string().min(1),
  originalFilename: z.string().min(1).max(200),
  detectedMime: z.enum(['image/png', 'image/jpeg']),
  byteSize: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  uploadedAt: z.string().min(1),
  uploadedBy: z.string().min(1),
});

export const WorkshopBrandingContentSchema = z.object({
  displayWorkshopName: z.string().trim().min(2).max(120),
  tagline: z.string().trim().max(160).optional(),
  website: z.string().trim().max(200).optional(),
  contactPhone: z.string().trim().max(40).default(''),
  contactEmail: z.string().trim().max(120).default(''),
  addressText: z.string().trim().max(300).default(''),
  registrationNote: z.string().trim().max(120).default(''),
  logoAssetId: z.string().trim().min(1).max(100).nullable().default(null),
  primaryColor: HexColorSchema.default('#155EEF'),
  secondaryColor: HexColorSchema.default('#0F172A'),
  typographyPreset: ReportTypographyPresetSchema.default('INTER'),
  layoutPreset: ReportLayoutPresetSchema.default('EXECUTIVE_A4'),
  headerNote: z.string().trim().max(240).default(''),
  footerNote: z.string().trim().max(240).default(''),
  customerInstructions: z.string().trim().max(800).default(''),
  warrantyNotes: z.string().trim().max(800).default(''),
});

export const WorkshopBrandingDraftSchema = WorkshopBrandingContentSchema.extend({
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  changeSummary: z.string().trim().max(500).optional(),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopBrandingSeriesSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  draft: WorkshopBrandingDraftSchema.nullable(),
  draftRevision: z.number().int().nonnegative(),
  activePublishedVersionId: z.string().min(1).nullable(),
  versionIds: z.array(z.string().min(1)),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopBrandingVersionSchema = WorkshopBrandingContentSchema.extend({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  tenantId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  versionNumber: z.number().int().positive(),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  changeSummary: z.string().max(500),
  restoredFromVersionId: z.string().min(1).nullable(),
  publishedAt: z.string().min(1),
  publishedBy: z.string().min(1),
  publishedByName: z.string().min(1),
  logoSha256Snapshot: z.string().nullable(),
});

export const ReportTemplateSectionConfigSchema = z.object({
  sectionId: ReportSectionIdSchema,
  enabled: z.boolean(),
  order: z.number().int().nonnegative().max(50),
  displayLabel: z.string().trim().min(2).max(80),
});

export const WorkshopReportTemplateContentSchema = z.object({
  sections: z.array(ReportTemplateSectionConfigSchema).min(1).max(20),
  selectedCustomFieldIds: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  includeApprovedIntakePhotos: z.boolean().default(true),
  photoPresentation: ReportPhotoPresentationSchema.default('GRID_2COL'),
  checklistPresentation: ReportChecklistPresentationSchema.default('TABLE'),
  showPartSkusToCustomer: z.boolean().default(false),
});

export const WorkshopReportTemplateDraftSchema = WorkshopReportTemplateContentSchema.extend({
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  serviceType: z.string().trim().min(1).max(80).nullable(),
  changeSummary: z.string().trim().max(500).optional(),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopReportTemplateSeriesSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  serviceType: z.string().trim().min(1).max(80).nullable(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  draft: WorkshopReportTemplateDraftSchema.nullable(),
  draftRevision: z.number().int().nonnegative(),
  activePublishedVersionId: z.string().min(1).nullable(),
  versionIds: z.array(z.string().min(1)),
  createdAt: z.string().min(1),
  createdBy: z.string().min(1),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
});

export const WorkshopReportTemplateVersionSchema = WorkshopReportTemplateContentSchema.extend({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  tenantId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  versionNumber: z.number().int().positive(),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable(),
  serviceType: z.string().trim().min(1).max(80).nullable(),
  changeSummary: z.string().max(500),
  restoredFromVersionId: z.string().min(1).nullable(),
  publishedAt: z.string().min(1),
  publishedBy: z.string().min(1),
  publishedByName: z.string().min(1),
});

export const IssuedReportFrozenEvidenceRefSchema = z.object({
  evidenceId: z.string().min(1),
  taskId: z.string().min(1),
  requirementId: z.string().min(1),
  requirementType: z.string().min(1),
  labelSnapshot: z.string(),
  originalFilename: z.string().nullable(),
  storedFilename: z.string().nullable(),
  detectedMime: z.string().nullable(),
  recordedSha256: z.string().nullable(),
  validationStatus: z.string(),
  uploadedAt: z.string(),
  reason: z.string(),
});

export const IssuedReportRecordSchema = z.object({
  id: z.string().min(1),
  reportNumber: z.string().min(1),
  tenantId: z.string().min(1),
  jobId: z.string().min(1),
  displayNumber: z.string().min(1),
  branchId: z.string().min(1),
  branchName: z.string().min(1),
  deliveryId: z.string().min(1),
  reportSchemaVersion: z.literal(1),
  rendererVersion: z.string().min(1),
  issuedAt: z.string().min(1),
  issuedByUserId: z.string().min(1),
  issuedByName: z.string().min(1),
  issuedByRole: UserRoleSchema,
  pinnedConfigManifestId: z.string().nullable(),
  pinnedConfigManifestHash: z.string().nullable(),
  pinnedReportTemplate: z.object({
    source: z.enum(['DEFAULT', 'PUBLISHED_VERSION']),
    seriesId: z.string().nullable(),
    versionId: z.string().min(1),
    versionNumber: z.number().int().nonnegative(),
    name: z.string(),
    config: WorkshopReportTemplateContentSchema,
  }),
  pinnedBranding: z.object({
    source: z.enum(['DEFAULT', 'PUBLISHED_VERSION']),
    seriesId: z.string().nullable(),
    versionId: z.string().min(1),
    versionNumber: z.number().int().nonnegative(),
    config: WorkshopBrandingContentSchema,
    logoSha256Snapshot: z.string().nullable(),
  }),
  frozenFacts: z.object({
    customer: z.object({
      id: z.string(),
      name: z.string(),
      contact: z.string(),
    }),
    vehicle: z.object({
      id: z.string(),
      registration: z.string(),
      make: z.string(),
      model: z.string(),
      year: z.number(),
      engineVariant: z.string(),
      fuel: z.string(),
    }),
    complaint: z.string(),
    complaintDetails: z.string().nullable(),
    serviceType: z.string().nullable(),
    odometerKm: z.number().nullable(),
    fuelLevel: z.string().nullable(),
    inspectionChecklist: z.array(IntakeChecklistItemSchema),
    inspectionNotes: z.string().nullable(),
    diagnosis: z.string().nullable(),
    actualCause: z.string().nullable(),
    repairSummary: z.string().nullable(),
    beforeAfterFindings: z.string().nullable(),
    dtc: z.array(z.string()),
    diagnosticTests: z.array(DiagnosticTestRecordSchema),
    customFieldValues: z.array(WorkshopCustomFieldValueSchema),
    customChecklistValues: z.array(WorkshopCustomChecklistValueSchema),
    customDiagnosticValues: z.array(WorkshopCustomFieldValueSchema),
    acceptedEvidenceRefs: z.array(IssuedReportFrozenEvidenceRefSchema),
    qcReview: z
      .object({
        id: z.string(),
        decision: z.enum(['APPROVED', 'REJECTED']),
        reviewedAt: z.string(),
        reviewedBy: z.string(),
        reviewedByName: z.string().nullable(),
        notes: z.string(),
      })
      .nullable(),
    invoice: z
      .object({
        id: z.string(),
        invoiceNumber: z.string(),
        estimateVersion: z.number(),
        items: z.array(InvoiceLineItemSchema),
        labourTotalPaise: z.number(),
        partsTotalPaise: z.number(),
        totalPaise: z.number(),
        paymentStatus: z.enum(['UNPAID', 'PAID']),
        paymentMethod: z
          .enum(['MANUAL_DEMO_CASH', 'MANUAL_DEMO_UPI', 'MANUAL_DEMO_CARD'])
          .nullable(),
        paidAmountPaise: z.number().nullable(),
        paidAt: z.string().nullable(),
        issuedAt: z.string(),
      })
      .nullable(),
    handoverChecklist: z.array(HandoverChecklistItemSchema),
    serviceRecommendations: z.array(z.string()),
    outcomeSummary: z.string().nullable(),
    deliveredAt: z.string(),
  }),
  snapshotSha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export const ReportAmendmentRecordSchema = z.object({
  id: z.string().min(1),
  amendmentNumber: z.string().min(1),
  tenantId: z.string().min(1),
  originalReportId: z.string().min(1),
  originalReportNumber: z.string().min(1),
  jobId: z.string().min(1),
  branchId: z.string().min(1),
  amendmentType: z.enum(['TYPO_CORRECTION', 'CLARIFICATION', 'INSTRUCTION_UPDATE', 'DATA_ADDENDUM']),
  summary: z.string().trim().min(3).max(200),
  reason: z.string().trim().min(5).max(800),
  createdAt: z.string().min(1),
  createdByUserId: z.string().min(1),
  createdByName: z.string().min(1),
  createdByRole: UserRoleSchema,
  auditLogId: z.string().nullable(),
});

// Phase 7 API request schemas
export const CreateBrandingSeriesSchema = WorkshopBrandingContentSchema.extend({
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
});

export const SaveBrandingDraftSchema = WorkshopBrandingContentSchema.extend({
  expectedDraftRevision: z.number().int().nonnegative(),
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  changeSummary: z.string().trim().max(500).optional(),
});

export const PublishBrandingSchema = z.object({
  expectedDraftRevision: z.number().int().nonnegative(),
  changeSummary: z.string().trim().max(500).optional(),
});

export const RevertBrandingSchema = z.object({
  versionId: z.string().trim().min(1),
  changeSummary: z.string().trim().max(500).optional(),
});

export const CreateReportTemplateSeriesSchema = WorkshopReportTemplateContentSchema.extend({
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  serviceType: z.string().trim().min(1).max(80).nullable().optional(),
});

export const SaveReportTemplateDraftSchema = WorkshopReportTemplateContentSchema.extend({
  expectedDraftRevision: z.number().int().nonnegative(),
  name: z.string().trim().min(2).max(120),
  scopeType: WorkshopSetupScopeTypeSchema,
  branchId: z.string().trim().min(1).max(64).nullable().optional(),
  serviceType: z.string().trim().min(1).max(80).nullable().optional(),
  changeSummary: z.string().trim().max(500).optional(),
});

export const PublishReportTemplateSchema = z.object({
  expectedDraftRevision: z.number().int().nonnegative(),
  changeSummary: z.string().trim().max(500).optional(),
});

export const RevertReportTemplateSchema = z.object({
  versionId: z.string().trim().min(1),
  changeSummary: z.string().trim().max(500).optional(),
});

export const CreateReportAmendmentSchema = z.object({
  amendmentType: z.enum(['TYPO_CORRECTION', 'CLARIFICATION', 'INSTRUCTION_UPDATE', 'DATA_ADDENDUM']),
  summary: z.string().trim().min(3, 'Amendment summary must be at least 3 characters').max(200),
  reason: z.string().trim().min(5, 'Reason for amendment is required').max(800),
});



