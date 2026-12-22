export type UserRole =
  | 'ADVISOR'
  | 'MANAGER'
  | 'TECHNICIAN'
  | 'PARTS'
  | 'QC'
  | 'BILLING'
  | 'ADMIN';

export type JobTab = 'overview' | 'diagnosis' | 'estimate' | 'repairs' | 'evidence' | 'history';

export type JobStage =
  | 'BOOKED'
  | 'CHECKED_IN'
  | 'INSPECTED'
  | 'JOB_CREATED'
  | 'ESTIMATED'
  | 'APPROVED'
  | 'ASSIGNED'
  | 'PARTS_READY'
  | 'IN_REPAIR'
  | 'QC_PENDING'
  | 'QC_REWORK'
  | 'QC_PASSED'
  | 'BILLED'
  | 'PAID'
  | 'DELIVERED'
  | 'CLOSED'
  | 'CANCELLED';

export type BookingStatus =
  | 'BOOKED'
  | 'CHECKED_IN'
  | 'INSPECTED'
  | 'JOB_CREATED'
  | 'CANCELLED';

export interface Branch {
  id: string;
  name: string;
  tenantId: string;
  demo: boolean;
  code?: string;
  city?: string;
  active?: boolean;
  createdAt?: string;
  createdBy?: string;
}

export type AuthProviderKind =
  | 'LOCAL_PASSWORD'
  | 'DEV_TEST_IDENTITY'
  | 'GOOGLE_PENDING_CONFIG';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  /** Optional multi-role authorization list within the active company (includes primary role). */
  roles?: UserRole[];
  allowedBranchIds: string[];
  active: boolean;
  demo: boolean;
  /** Optional explicit company/tenant ID for multi-company deployments. Derived from branches for legacy records. */
  tenantId?: string;
  companyName?: string;
  /** Optional verified email address for identity/invitation matching. */
  email?: string;
  emailVerified?: boolean;
  authProvider?: AuthProviderKind;
  /** Explicit platform-operator flag (strictly separate from company ADMIN role). */
  platformAdmin?: boolean;
  /** Optional membership revision incremented on role/branch/deactivation changes for session revocation. */
  membershipVersion?: number;
}

export interface StoredUser extends PublicUser {
  passwordHash: string;
  salt: string;
  externalAuthUid?: string;
}

export type MembershipStatus = 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
export type CompanyStatus = 'ACTIVE' | 'SUSPENDED';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface Company {
  id: string;
  name: string;
  slug: string;
  countryCode: string;
  currencyCode: string;
  timezone: string;
  status: CompanyStatus;
  standardPackVersion: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  demo?: boolean;
}

export interface CompanyProvisioningRequest {
  idempotencyKey: string;
  actorUserId: string | null;
  companyId: string;
  branchId: string;
  membershipId: string;
  slug: string;
  status: 'COMPLETED';
  createdAt: string;
}

export interface CompanyMembership {
  id: string;
  companyId: string;
  userId: string;
  role: UserRole;
  roles?: UserRole[];
  allowedBranchIds: string[];
  status: MembershipStatus;
  membershipVersion: number;
  isLegacyDerived: boolean;
  createdAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface MembershipInvitation {
  id: string;
  companyId: string;
  email: string;
  role: UserRole;
  roles?: UserRole[];
  branchIds: string[];
  tokenHash: string;
  status: InvitationStatus;
  invitedBy: string;
  invitedByName: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt?: string | null;
  acceptedByUserId?: string | null;
  revokedAt?: string | null;
  revokedBy?: string | null;
  deliveryMode: 'DEV_TEST_LINK' | 'EMAIL_NOT_CONFIGURED';
}

export interface BranchTransferLog {
  id: string;
  companyId: string;
  membershipId: string;
  userId: string;
  userDisplayName: string;
  fromBranchIds: string[];
  toBranchIds: string[];
  reason: string;
  approvedBy: string;
  approvedByName: string;
  effectiveAt: string;
  createdAt: string;
  openJobsFlaggedForReview: number;
}

export interface AuthProviderStatus {
  demoModeEnabled: boolean;
  googleSignInConfigured: boolean;
  emailDeliveryConfigured: boolean;
  mode: 'DEMO_AND_LOCAL' | 'LOCAL_ONLY_NO_EXTERNAL_IDP';
  notes: string;
}

export interface UserCompanySummary {
  companyId: string;
  companyName: string;
  membershipId: string;
  role: UserRole;
  roles: UserRole[];
  allowedBranchIds: string[];
  status: MembershipStatus;
}

export interface CompanyMemberSummary {
  membershipId: string;
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  emailVerified: boolean;
  role: UserRole;
  roles: UserRole[];
  allowedBranchIds: string[];
  status: MembershipStatus;
  membershipVersion: number;
  isLegacyDerived: boolean;
  userActive: boolean;
  demo: boolean;
  openAssignedJobCount: number;
  updatedAt: string | null;
}

export interface PublicInvitationSummary {
  id: string;
  companyId: string;
  email: string;
  role: UserRole;
  roles: UserRole[];
  branchIds: string[];
  status: InvitationStatus;
  invitedByName: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  deliveryMode: 'DEV_TEST_LINK' | 'EMAIL_NOT_CONFIGURED';
}

export interface CompanyOverviewResponse {
  company: {
    id: string;
    name: string;
    slug: string;
    countryCode: string;
    currencyCode: string;
    timezone: string;
    status: CompanyStatus;
    standardPackVersion: string;
    isLegacyRecord: boolean;
    createdAt: string | null;
  };
  branches: Branch[];
  members: CompanyMemberSummary[];
  invitations: PublicInvitationSummary[];
  transferLogs: BranchTransferLog[];
  authStatus: AuthProviderStatus;
  configSummary: {
    publishedSetupCount: number;
    publishedMasterCount: number;
    publishedBrandingCount: number;
    publishedReportTemplateCount: number;
  };
}

export interface TenantSecurityContext {
  companyId: string;
  userId: string;
  role: UserRole;
  roles: UserRole[];
  membershipId: string;
  membershipVersion: number;
  allowedBranchIds: string[];
  isPlatformAdmin: boolean;
  isLegacySingleTenant: boolean;
}

export interface AssignmentHistoryEntry {
  technicianId: string;
  assignedAt: string;
  assignedBy: string;
  bay?: string | null;
  reason?: string;
}

export interface DemoAccountSummary {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  allowedBranchIds: string[];
}

export interface DemoAccountsResponse {
  demoMode: boolean;
  accounts: DemoAccountSummary[];
}

export interface VehicleSpec {
  make: string;
  model: string;
  year: number;
  engineVariant: string;
  fuel: string;
}

export interface Customer {
  id: string;
  tenantId?: string;
  name: string;
  contact: string;
  branchId: string;
  demo: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

export interface Vehicle extends VehicleSpec {
  id: string;
  tenantId?: string;
  customerId: string;
  branchId: string;
  registration: string;
  demo: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

export interface IntakeChecklistItem {
  item: string;
  status: 'OK' | 'ATTENTION' | 'NA';
  note?: string;
}

export interface IntakeAttachment {
  id: string;
  originalFilename: string;
  storedFilename: string;
  sha256: string;
  detectedMime: string;
  byteSize: number;
  caption?: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface BookingInspection {
  odometerKm: number;
  fuelLevel: string;
  notes: string;
  existingCondition?: string;
  damageNotes?: string;
  checklist?: IntakeChecklistItem[];
  attachments?: IntakeAttachment[];
  customFieldValues?: WorkshopCustomFieldValue[];
  customChecklistValues?: WorkshopCustomChecklistValue[];
  inspectedAt: string;
  inspectedBy: string;
}

export interface Booking {
  id: string;
  customerId: string;
  vehicleId: string;
  branchId: string;
  serviceType?: string;
  appointmentAt: string;
  preferredDeliveryAt?: string | null;
  complaint: string;
  complaintDetails?: string;
  symptomDuration?: string;
  walkIn: boolean;
  status: BookingStatus;
  checkedInAt: string | null;
  checkedInBy: string | null;
  inspection: BookingInspection | null;
  intakeAttachments?: IntakeAttachment[];
  jobId: string | null;
  repeatOfJobId?: string | null;
  setupVersionId?: string | null;
  setupVersionNumber?: number | null;
  setupSeriesName?: string | null;
  setupSnapshot?: WorkshopSetupRuntimeSnapshot | null;
  configManifestId?: string | null;
  demo: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

export interface EstimatePartLine {
  sku: string;
  qty: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface EstimateItem {
  id: string;
  repairType: string;
  description: string;
  labourPaise: number;
  parts: EstimatePartLine[];
  noPartsRequired: boolean;
  lineTotalPaise: number;
  estimatedDurationMinutes?: number;
}

export interface EstimateSnapshot {
  version: number;
  items: EstimateItem[];
  labourTotalPaise: number;
  partsTotalPaise: number;
  totalPaise: number;
  totalEstimatedDurationMinutes?: number;
  appliedPackageIds?: string[];
  notes: string;
  createdAt: string;
  createdBy: string;
}

export interface ApprovalRecord {
  estimateVersion: number;
  decision: 'APPROVED' | 'DECLINED';
  customerName: string;
  note: string;
  decidedAt: string;
  recordedBy: string;
}

export interface RequiredPartSpec {
  sku: string;
  qty: number;
}

export interface PartConsumedEntry {
  sku: string;
  qty: number;
  note?: string;
}

export interface RepairTask {
  id: string;
  jobId: string;
  repairType: string;
  description: string;
  requiredPartSku: string[];
  requiredParts: RequiredPartSpec[];
  status: 'PENDING' | 'COMPLETED';
  actualWork: string;
  startedAt?: string | null;
  startedBy?: string | null;
  completedAt: string | null;
  completedBy: string | null;
  partsConsumed?: PartConsumedEntry[];
  linkedEvidenceIds?: string[];
  templateVersion: number;
  approvedEstimateVersion: number;
  taskConfigRef?: WorkshopTaskConfigRef | null;
  taskConfigSnapshot?: WorkshopTaskConfigSnapshot | null;
  customTaskValues?: WorkshopCustomFieldValue[];
  taskChecklistValues?: WorkshopCustomChecklistValue[];
  appliedPackageIds?: string[];
}

export interface WorkLogEntry {
  id: string;
  jobId: string;
  branchId: string;
  taskId: string | null;
  repairType?: string | null;
  actorId: string;
  actorRole: UserRole;
  actorName: string;
  action: string;
  beforeState?: string | null;
  afterState?: string | null;
  note: string;
  partsConsumed?: PartConsumedEntry[];
  linkedEvidenceIds?: string[];
  timestamp: string;
}

export interface InventoryReservation {
  id: string;
  jobId: string;
  taskId: string;
  branchId: string;
  sku: string;
  qty: number;
  state: 'ISSUED' | 'RELEASED';
  createdAt: string;
  createdBy: string;
  releasedAt: string | null;
}

export type EvidenceValidationStatus = 'PENDING' | 'PASSED' | 'FAILED' | 'REVIEW_REQUIRED';

export interface JobRequirementSnapshot {
  id: string;
  jobId: string;
  taskId: string;
  requirementKey: string;
  type: string;
  label: string;
  allowedRoles: UserRole[];
  templateVersion: number;
  estimateVersion: number;
  required: boolean;
  validationStatus: EvidenceValidationStatus;
  activeEvidenceId: string | null;
  isAdditionalPolicy?: boolean;
  policySourceLabel?: string;
  packageId?: string | null;
  customerDisplayAllowed?: boolean;
}

export interface EvidenceMetrics {
  width: number;
  height: number;
  pixelCount: number;
  meanBrightness: number;
  laplacianVariance: number;
  minWidth?: number;
  minHeight?: number;
  minMeanBrightness?: number;
  maxMeanBrightness?: number;
  minLaplacianVariance?: number;
}

export interface EvidenceRecord {
  id: string;
  requirementId: string;
  jobId: string;
  taskId: string;
  estimateVersion: number;
  requirementType: string;
  version: number;
  storedFilename: string | null;
  originalFilename: string | null;
  sha256: string | null;
  detectedMime: string | null;
  byteSize: number;
  extractedText: string | null;
  confidence: number | null;
  decodedValue: string | null;
  matchedSkus: string[];
  metrics: EvidenceMetrics | null;
  validationStatus: EvidenceValidationStatus;
  reason: string;
  uploadedBy: string;
  uploadedByRole: UserRole;
  uploadedAt: string;
  syntheticFixture: boolean;
}

export type QcDecision = 'APPROVED' | 'REJECTED';

export interface QcEvidenceSnapshotHash {
  requirementId: string;
  evidenceId: string;
  sha256: string | null;
  requirementType: string;
}

export interface QcTaskCheck {
  taskId: string;
  repairType: string;
  passed: boolean;
  beforeFinding?: string;
  afterFinding?: string;
  notes?: string;
}

export interface QcEvidenceResultSummary {
  requirementId: string;
  taskId: string;
  requirementType: string;
  validationStatus: EvidenceValidationStatus;
  evidenceId: string | null;
  reason: string;
}

export interface QcReview {
  id: string;
  jobId: string;
  estimateVersion: number;
  evidenceSnapshotHashes: QcEvidenceSnapshotHash[];
  decision: QcDecision;
  physicalInspectionConfirmed: boolean;
  notes: string;
  taskChecks?: QcTaskCheck[];
  beforeAfterFindings?: string;
  evidenceResults?: QcEvidenceResultSummary[];
  reviewerId: string;
  reviewerRole: UserRole;
  reviewedAt: string;
}

export interface ReleaseBlocker {
  code: string;
  message: string;
  requirementId?: string;
  taskId?: string;
  requirementType?: string;
}

export interface EvidenceProgressSummary {
  totalRequired: number;
  passedNonQc: number;
  totalNonQcRequired: number;
  qcSupervisorStatus: EvidenceValidationStatus;
  allTasksCompleted: boolean;
  readyForQcSubmission: boolean;
  readyForQcApproval: boolean;
  integrityOk: boolean;
  blockers: ReleaseBlocker[];
}

export type PaymentStatus = 'UNPAID' | 'PAID';

export type PaymentMethod =
  | 'MANUAL_DEMO_CASH'
  | 'MANUAL_DEMO_UPI'
  | 'MANUAL_DEMO_CARD';

export interface InvoiceLineItem {
  repairType: string;
  description: string;
  labourPaise: number;
  partsTotalPaise: number;
  lineTotalPaise: number;
}

export interface Invoice {
  id: string;
  tenantId?: string;
  invoiceNumber: string;
  jobId: string;
  branchId: string;
  estimateVersion: number;
  items: InvoiceLineItem[];
  labourTotalPaise: number;
  partsTotalPaise: number;
  totalPaise: number;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod | null;
  paymentReference: string | null;
  paidAmountPaise: number | null;
  paidAt: string | null;
  paidBy: string | null;
  syntheticManualPayment: boolean;
  issuedAt: string;
  issuedBy: string;
}

export interface HandoverChecklistItem {
  item: string;
  checked: boolean;
  note?: string;
}

export interface DeliveryRecord {
  id: string;
  jobId: string;
  branchId: string;
  invoiceId: string;
  qcReviewId: string;
  estimateVersion: number;
  releaseApprovedBy: string;
  releaseApprovedRole: UserRole;
  confirmation: string;
  outcomeSummary?: string;
  handoverChecklist?: HandoverChecklistItem[];
  serviceRecommendations?: string[];
  publishedCaseId: string | null;
  timestamp: string;
}

export type RecurringComplaintStatus =
  | 'NONE'
  | 'MONITORING'
  | 'CONFIRMED_REPEAT'
  | 'RESOLVED';

export interface FeedbackRecord {
  id: string;
  jobId: string;
  branchId: string;
  vehicleId: string;
  comment: string;
  rating: number | null;
  followUpDate?: string | null;
  recurringComplaintStatus?: RecurringComplaintStatus;
  repeatComplaint: boolean;
  previousJobId: string | null;
  flaggedCaseId: string | null;
  submittedBy: string;
  submittedByRole: UserRole;
  submittedAt: string;
}

export interface ReleaseGateStatus {
  jobId: string;
  jobDisplayNumber: string;
  stage: JobStage;
  eligibleForRelease: boolean;
  alreadyDelivered: boolean;
  blockers: ReleaseBlocker[];
  checks: {
    stagePaid: boolean;
    approvedEstimateValid: boolean;
    allTasksCompleted: boolean;
    mandatoryEvidencePassed: boolean;
    evidenceIntegrityValid: boolean;
    qcApprovalValid: boolean;
    noOutstandingRework: boolean;
    invoiceAndPaymentValid: boolean;
  };
  invoice: Invoice | null;
  delivery: DeliveryRecord | null;
  publishedCase: RepairCase | null;
}

export interface DiagnosticTestRecord {
  id: string;
  testName: string;
  observedResult: string;
  measuredValue?: string;
  unit?: string;
  notes?: string;
  recordedAt: string;
  recordedBy: string;
}

export interface PriorVehicleJobSummary {
  id: string;
  displayNumber: string;
  serviceType?: string | null;
  complaint: string;
  stage: JobStage;
  odometerKm?: number | null;
  actualCause?: string;
  repairSummary?: string;
  deliveredAt: string | null;
  publishedCaseId: string | null;
  publishedCaseQualityStatus: string | null;
  publishedCaseRepeatFlagged: boolean;
}

export interface VehicleHistoryJobRecord {
  jobId: string;
  displayNumber: string;
  branchId: string;
  stage: JobStage;
  serviceType: string | null;
  complaint: string;
  complaintDetails: string | null;
  odometerKm: number | null;
  fuelLevel: string | null;
  diagnosis: string;
  affectedSystem: string | null;
  actualCause: string;
  repairSummary: string;
  diagnosticTests: DiagnosticTestRecord[];
  tasks: Array<{
    id: string;
    repairType: string;
    description: string;
    status: 'PENDING' | 'COMPLETED';
    actualWork: string;
    partsUsed: RequiredPartSpec[];
    completedAt: string | null;
  }>;
  invoiceTotalPaise: number | null;
  deliveredAt: string | null;
  deliveryOutcome: string | null;
  serviceRecommendations: string[];
  latestFeedback: {
    comment: string;
    rating: number | null;
    followUpDate: string | null;
    recurringComplaintStatus: RecurringComplaintStatus | null;
    repeatComplaint: boolean;
    submittedAt: string;
  } | null;
  publishedCaseId: string | null;
  publishedCaseQualityStatus: string | null;
  publishedCaseRepeatFlagged: boolean;
  qcDecisionAtDelivery?: QcDecision | null;
  qcReviewedAt?: string | null;
  isDelivered?: boolean;
  createdAt: string;
}

export interface VehicleServiceHistoryResponse {
  vehicle: Vehicle;
  customer: Customer | null;
  jobs: VehicleHistoryJobRecord[];
}

export interface JobCard {
  id: string;
  tenantId?: string;
  displayNumber: string;
  bookingId: string;
  branchId: string;
  customerId: string;
  vehicleId: string;
  serviceType?: string;
  complaint: string;
  complaintDetails?: string;
  symptomDuration?: string;
  preferredAppointmentAt?: string | null;
  preferredDeliveryAt?: string | null;
  intakeOdometerKm?: number | null;
  intakeFuelLevel?: string | null;
  dtc: string[];
  structuredSymptoms?: string[];
  affectedSystem?: string;
  symptomConditions?: string;
  diagnosticTests?: DiagnosticTestRecord[];
  ruledOutCauses?: string[];
  diagnosis: string;
  actualCause: string;
  repairSummary: string;
  stage: JobStage;
  estimateVersion: number;
  estimate: EstimateSnapshot | null;
  estimateHistory: EstimateSnapshot[];
  assignedTechnicianId: string | null;
  assignmentHistory?: AssignmentHistoryEntry[];
  bay: string | null;
  partsMode: 'UNSET' | 'ALLOCATED' | 'NO_PARTS';
  taskIds: string[];
  approval: ApprovalRecord | null;
  approvalHistory: ApprovalRecord[];
  qcReviewId: string | null;
  invoiceId: string | null;
  deliveredAt: string | null;
  repeatOfJobId: string | null;
  repeatAssessment?: RepeatAssessmentRecord | null;
  repeatAssessmentHistory?: RepeatAssessmentRecord[];
  setupVersionId?: string | null;
  setupVersionNumber?: number | null;
  setupSeriesName?: string | null;
  setupSnapshot?: WorkshopSetupRuntimeSnapshot | null;
  configManifestId?: string | null;
  manifestHistoryIds?: string[];
  customDiagnosticValues?: WorkshopCustomFieldValue[];
  appliedPackageIds?: string[];
  revision: number;
  demo: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

export type RepeatAssessmentOutcome = 'CONFIRMED_REPEAT' | 'DIFFERENT_FAULT' | 'INCONCLUSIVE';

export interface RepeatAssessmentRecord {
  id: string;
  previousJobId: string;
  previousJobDisplayNumber: string;
  currentJobId: string;
  outcome: RepeatAssessmentOutcome;
  reason: string;
  investigationRef: string;
  assessedBy: string;
  assessedByName: string;
  assessedByRole: UserRole;
  assessedAt: string;
  flaggedCaseId: string | null;
  previousCaseStatusAtDecision: string | null;
  reinstatementRequired?: boolean;
}

export interface FollowUpBookingPrefill {
  branchId: string;
  customerId: string;
  vehicleId: string;
  serviceType?: string | null;
  repeatOfJobId: string;
  previousJobDisplayNumber: string;
  previousJobDeliveredAt?: string | null;
  previousComplaint?: string | null;
}

export interface JobListItem {
  id: string;
  displayNumber: string;
  bookingId: string;
  branchId: string;
  customerId: string;
  customerName: string;
  vehicleId: string;
  vehicleRegistration: string;
  vehicleSummary: string;
  serviceType?: string;
  complaint: string;
  stage: JobStage;
  estimateVersion: number;
  estimateTotalPaise: number;
  assignedTechnicianId: string | null;
  assignedTechnicianName: string | null;
  bay: string | null;
  partsMode: 'UNSET' | 'ALLOCATED' | 'NO_PARTS';
  revision: number;
  demo: boolean;
  updatedAt: string;
}

export interface NextActionDescriptor {
  action: string;
  label: string;
  allowedRoles: UserRole[];
  blockedReason: string | null;
}

export interface JobDetailResponse {
  job: JobCard;
  customer: Customer;
  vehicle: Vehicle;
  booking: Booking;
  tasks: RepairTask[];
  reservations: InventoryReservation[];
  requirements: JobRequirementSnapshot[];
  evidence: EvidenceRecord[];
  qcReviews: QcReview[];
  evidenceProgress: EvidenceProgressSummary;
  invoice: Invoice | null;
  delivery: DeliveryRecord | null;
  feedback: FeedbackRecord[];
  publishedCase: RepairCase | null;
  releaseStatus: ReleaseGateStatus;
  priorVehicleJobs: PriorVehicleJobSummary[];
  vehicleHistory: VehicleHistoryJobRecord[];
  workLogs: WorkLogEntry[];
  branchTechnicians: PublicUser[];
  auditLogs: AuditLogEntry[];
  nextAction: NextActionDescriptor;
  applicableServicePackages?: WorkshopServicePackage[];
}

export interface EmbeddingMetadata {
  modelId: string;
  dimensions: number;
  textHash: string;
  strategyVersion?: string;
  vector: number[];
  computedAt: string;
}

export interface RepairCaseInvestigation {
  testName: string;
  observedResult: string;
  measuredValue?: string | null;
  unit?: string | null;
  notes?: string | null;
}

export interface RepairCaseTaskSummary {
  repairType: string;
  description: string;
  actualWork?: string | null;
  status: 'PENDING' | 'COMPLETED';
}

export interface RepairCasePartUsed {
  sku: string;
  description?: string | null;
  qty: number;
  identifier?: string | null;
  unitPricePaise?: number | null;
}

export interface RepairCaseEvidenceSummary {
  requirementType: string;
  label?: string | null;
  validationStatus: string;
  summary: string;
}

export interface RepairCaseQcOutcome {
  decision: string;
  reviewerRole?: string | null;
  reviewedAt?: string | null;
  physicalInspectionConfirmed?: boolean | null;
  notes?: string | null;
  beforeAfterFindings?: string | null;
  evidenceSummary?: RepairCaseEvidenceSummary[];
  reworkCount?: number;
  reworkHistory?: string[];
}

export interface RepairCaseFollowUpStatus {
  status: 'NONE' | 'MONITORING' | 'CONFIRMED_REPEAT' | 'RESOLVED';
  followUpDate?: string | null;
  repeatComplaint: boolean;
  repeatFlagReason?: string | null;
  flaggedAt?: string | null;
}

export interface RepairCaseTimelineEvent {
  timestamp: string;
  stage: string;
  label: string;
  actorRef?: string | null;
  detail?: string | null;
}

export interface RepairCaseMatchExplanation {
  vehicleCompatibilitySummary: string;
  yearDelta: number;
  matchedSymptomTerms: string[];
  matchedDtc: string[];
  matchedSystem: boolean;
  cosineScore: number;
  reasons: string[];
}

export interface RepairCase {
  id: string;
  source: string;
  synthetic: boolean;
  provenance: string;
  branchId: string;
  tenantId?: string;
  knowledgeScope?: 'TENANT_PRIVATE' | 'PLATFORM_SEED';
  vehicle: VehicleSpec;
  odometerKm?: number | null;
  complaint: string;
  symptomDuration?: string | null;
  occurrenceConditions?: string | null;
  affectedSystem?: string | null;
  complaintCategory?: string | null;
  dtc: string[];
  symptomTags: string[];
  testsPerformed: string[];
  diagnosticInvestigations?: RepairCaseInvestigation[];
  rootCause: string;
  ruledOutCauses?: string[];
  repairSummary: string;
  tasksPerformed?: RepairCaseTaskSummary[];
  partsConsumed?: RepairCasePartUsed[];
  actualLabourMinutes?: number | null;
  labourCostPaise?: number | null;
  partsCostPaise?: number | null;
  historicalCostPaise?: number | null;
  beforeAfterFindings?: string | null;
  qcOutcome?: RepairCaseQcOutcome | null;
  technicianRef?: string | null;
  followUpStatus?: RepairCaseFollowUpStatus | null;
  timeline?: RepairCaseTimelineEvent[];
  qualityStatus: string;
  repeatComplaint: boolean;
  completedAt: string;
  sourceJobId: string | null;
  eligibleForRetrieval: boolean;
  embeddingMetadata: EmbeddingMetadata | null;
  indexStatus: string;
  enrichmentVersion?: number;
}

export interface SimilarCaseMatch {
  rank: number;
  caseId: string;
  source: string;
  synthetic: boolean;
  provenance: string;
  branchId: string;
  tenantId: string;
  vehicle: VehicleSpec;
  odometerKm?: number | null;
  complaint: string;
  symptomDuration?: string | null;
  occurrenceConditions?: string | null;
  affectedSystem?: string | null;
  complaintCategory?: string | null;
  dtc: string[];
  matchedDtc: string[];
  symptomTags: string[];
  testsPerformed: string[];
  rootCause: string;
  repairSummary: string;
  technicianRef?: string | null;
  actualLabourMinutes?: number | null;
  historicalCostPaise?: number | null;
  followUpStatus?: RepairCaseFollowUpStatus | null;
  matchExplanation?: RepairCaseMatchExplanation;
  qualityStatus: string;
  repeatComplaint: boolean;
  completedAt: string;
  sourceJobId: string | null;
  similarityScore: number;
  embeddingInfo: {
    modelId: string;
    dimensions: number;
    textHash: string;
    strategyVersion?: string;
    computedAt: string;
  };
}

export interface SimilarCasesSearchResponse {
  jobId: string;
  jobDisplayNumber: string;
  revision: number;
  modelId: string;
  dimensions: number;
  threshold: number;
  queryText: string;
  queryDtc: string[];
  vehicleUsed: VehicleSpec;
  totalTenantCases: number;
  eligibleTenantCases: number;
  vehicleCompatibleCases: number;
  excludedNonEligibleCount: number;
  matches: SimilarCaseMatch[];
  emptyReason: string | null;
  searchedAt: string;
  disclaimer: string;
}

export interface RepairCasesIndexStatus {
  modelId: string;
  dimensions: number;
  strategyVersion?: string;
  total: number;
  eligible: number;
  indexed: number;
  pendingEligible: number;
  excluded: number;
  failed: number;
  lastError: string | null;
  lastIndexedAt: string | null;
}

export interface RepairCasesIndexResponse {
  modelId: string;
  dimensions: number;
  batchSize: number;
  newlyIndexed: number;
  skippedAlreadyIndexed: number;
  excludedNonEligible: number;
  status: RepairCasesIndexStatus;
}

export interface RepairCaseListResponse {
  status: RepairCasesIndexStatus;
  cases: RepairCase[];
}

export interface InventoryItem {
  branchId: string;
  sku: string;
  description: string;
  availableQty: number;
  reservedQty: number;
  demo: boolean;
}

export interface EvidenceTemplateRequirement {
  requirementKey: string;
  type: string;
  label: string;
  required: boolean;
  allowedRoles: UserRole[];
  validation?: Record<string, unknown>;
  validationStage?: string;
  preQcSubmissionRequired?: boolean;
}

export interface EvidenceTemplate {
  repairType: string;
  name: string;
  version: number;
  requirements: EvidenceTemplateRequirement[];
  notes?: string;
  defaultDemoSku: string | null;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorRole: UserRole | 'SYSTEM';
  branchId: string | null;
  action: string;
  jobId: string | null;
  beforeStage: string | null;
  afterStage: string | null;
  reason: string;
  timestamp: string;
  requestId: string;
}

export interface SeedMeta {
  schemaVersion: number;
  repairCasesImportedAt: string | null;
  repairCasesCount: number;
  repairCasesEligibleCount: number;
  repairCasesEnrichmentVersion?: number;
  evidenceTemplatesImportedAt: string | null;
  evidenceTemplatesCount: number;
  usersSeededAt: string | null;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  store: {
    ready: boolean;
    corrupted: boolean;
    error: string | null;
    schemaVersion: number;
    revision: number;
    dataDir: string;
    evidenceDirReady: boolean;
    backupExists: boolean;
  };
  counts: {
    branches: number;
    users: number;
    repairCases: number;
    repairCasesEligible: number;
    evidenceTemplates: number;
    inventoryItems: number;
    jobs: number;
    auditLogs: number;
  };
  runtime: {
    nodeVersion: string;
    transformersCacheExists: boolean;
    tesseractCacheExists: boolean;
    demoMode: boolean;
  };
}

export interface DashboardSummaryResponse {
  phase: number;
  tenantId: string;
  activeBranchFilter: string | 'ALL';
  accessibleBranches: Branch[];
  counts: {
    activeJobs: number;
    pendingApproval: number;
    qcPending: number;
    delivered: number;
    bookingsOpen: number;
    customers: number;
    vehicles: number;
    repairCasesTotal: number;
    repairCasesEligible: number;
    repairCasesIndexed: number;
    evidenceTemplates: number;
    inventorySkus: number;
    auditEvents: number;
  };
  seedMeta: SeedMeta;
  recentAudit: AuditLogEntry[];
  storeInfo: {
    revision: number;
    lastSavedAt: string;
    dataDir: string;
    evidenceDirReady: boolean;
  };
}

export interface RuntimeProbeResult {
  checkedAt: string;
  nodeVersion: string;
  bgeEmbedding: {
    ok: boolean;
    modelId: string;
    dimensions: number;
    allFinite: boolean;
    norm: number;
    sampleValues: number[];
    error?: string;
  };
  jimpDecode: {
    ok: boolean;
    width: number;
    height: number;
    error?: string;
  };
  zxingDecode: {
    ok: boolean;
    expectedText: string;
    decodedText: string | null;
    matched: boolean;
    error?: string;
  };
  tesseractOcr: {
    ok: boolean;
    confidence: number;
    extractedText: string;
    matchedFields: boolean;
    error?: string;
  };
}

export interface BackupBundleFile {
  storedFilename: string;
  sha256: string;
  byteSize: number;
  detectedMime: string;
  contentBase64: string;
  assetKind?: 'EVIDENCE' | 'BRANDING_LOGO';
}

export interface BackupBundle {
  format: 'zauto-backup-v1';
  exportedAt: string;
  appSchemaVersion: number;
  sourceRevision: number;
  tenantId: string;
  bundleSha256: string;
  counts: {
    customers: number;
    vehicles: number;
    bookings: number;
    jobs: number;
    tasks: number;
    evidenceRecords: number;
    evidenceFiles: number;
    qcReviews: number;
    invoices: number;
    deliveries: number;
    feedback: number;
    repairCases: number;
    auditLogs: number;
    brandingAssets?: number;
    brandingVersions?: number;
    reportTemplateVersions?: number;
    issuedReports?: number;
    reportAmendments?: number;
  };
  state: Record<string, unknown>;
  files: BackupBundleFile[];
}

export interface BackupStatusSummary {
  dataDir: string;
  schemaVersion: number;
  revision: number;
  lastSavedAt: string;
  backupExists: boolean;
  evidenceDirReady: boolean;
  evidenceFileCount: number;
  evidenceTotalBytes: number;
  counts: {
    customers: number;
    vehicles: number;
    bookings: number;
    jobs: number;
    tasks: number;
    evidenceRecords: number;
    qcReviews: number;
    invoices: number;
    deliveries: number;
    feedback: number;
    repairCases: number;
    workLogs: number;
    auditLogs: number;
  };
}

export interface BackupRestoreSummary {
  restoredAt: string;
  preRestoreBackupDir: string;
  revision: number;
  restoredFiles: number;
  verifiedSha256Files: number;
  counts: {
    customers: number;
    vehicles: number;
    bookings: number;
    jobs: number;
    tasks: number;
    evidenceRecords: number;
    qcReviews: number;
    invoices: number;
    deliveries: number;
    feedback: number;
    repairCases: number;
    workLogs: number;
    auditLogs: number;
  };
}

// --- Phase 7A: Digital Repair Passport (Read-Only) ---

export type RepairPassportEvidenceIntegrityStatus =
  | 'NOT_APPLICABLE'
  | 'VERIFIED'
  | 'MISSING'
  | 'INTEGRITY_MISMATCH';

export interface RepairPassportEvidenceItem {
  id: string;
  requirementId: string;
  taskId: string;
  requirementType: string;
  label: string;
  version: number;
  estimateVersion: number;
  validationStatus: EvidenceValidationStatus;
  isAcceptedSnapshot: boolean;
  isActiveAttempt: boolean;
  hasFile: boolean;
  detectedMime: string | null;
  originalFilename: string | null;
  byteSize: number;
  metrics: EvidenceMetrics | null;
  confidence: number | null;
  decodedValue: string | null;
  matchedSkus: string[];
  reason: string;
  syntheticFixture: boolean;
  uploadedAt: string;
  uploadedByName: string | null;
  uploadedByRole: UserRole;
  integrity: {
    status: RepairPassportEvidenceIntegrityStatus;
    message: string;
  };
  fileUrl: string | null;
}

export interface RepairPassportTaskItem {
  id: string;
  repairType: string;
  description: string;
  status: 'PENDING' | 'COMPLETED';
  actualWork: string | null;
  requiredParts: RequiredPartSpec[];
  issuedParts: Array<{
    sku: string;
    qty: number;
    issuedAt: string | null;
  }>;
  partsConsumed: PartConsumedEntry[];
  completedAt: string | null;
  completedByName: string | null;
  acceptedEvidence: RepairPassportEvidenceItem[];
  attemptHistory: RepairPassportEvidenceItem[];
  customTaskValues?: WorkshopCustomFieldValue[];
  taskChecklistValues?: WorkshopCustomChecklistValue[];
  appliedPackageNames?: string[];
}

export interface RepairPassportLinkedJob {
  jobId: string;
  displayNumber: string;
  branchId: string;
  stage: JobStage;
  complaint: string;
  createdAt: string;
  deliveredAt: string | null;
  repeatAssessment?: {
    outcome: RepeatAssessmentOutcome;
    reason: string;
    investigationRef: string;
    assessedByName: string;
    assessedAt: string;
    flaggedCaseId: string | null;
  } | null;
}

export interface RepairPassportIntegrityIssue {
  evidenceId: string;
  taskId: string;
  requirementType: string;
  status: 'MISSING' | 'INTEGRITY_MISMATCH';
  message: string;
}

export interface RepairPassportIntakePhotoItem {
  fieldId: string;
  labelSnapshot: string;
  attachmentId: string;
  originalFilename: string;
  detectedMime: 'image/png' | 'image/jpeg';
  byteSize: number;
  caption: string | null;
  uploadedAt: string;
  customerDisplayAllowed: boolean;
  isRepairProof: false;
  integrityStatus: 'VERIFIED' | 'MISSING' | 'INTEGRITY_MISMATCH';
  integrityMessage: string;
  fileUrl: string | null;
}

export interface RepairPassportResponse {
  schemaVersion: number;
  jobId: string;
  displayNumber: string;
  branchId: string;
  branchName: string;
  stage: JobStage;
  isDelivered: boolean;
  syntheticDemo: boolean;
  generatedAt: string;
  customer: {
    id: string;
    name: string;
    contact: string;
  };
  vehicle: {
    id: string;
    registration: string;
    make: string;
    model: string;
    year: number;
    engineVariant: string;
    fuel: string;
  };
  summary: {
    acceptedMandatoryCount: number;
    totalMandatoryCount: number;
    acceptedTaskProofCount: number;
    totalTaskProofRequired: number;
    qcSignOffPassedCount: number;
    qcSignOffRequiredCount: number;
    proofDenominatorLabel: string;
    qcDecisionAtDelivery: QcDecision | null;
    qcReviewedAt: string | null;
    totalPaidPaise: number | null;
    paymentStatus: PaymentStatus | null;
    followUpLabel: string;
    repeatFlagged: boolean;
    publishedCaseId: string | null;
    publishedCaseQualityStatus: string | null;
    missingOrTamperedFileCount: number;
    snapshotComplete: boolean;
    snapshotDisclosures: string[];
  };
  intake: {
    bookingId: string | null;
    serviceType: string | null;
    complaint: string;
    complaintDetails: string | null;
    symptomDuration: string | null;
    preferredAppointmentAt: string | null;
    preferredDeliveryAt: string | null;
    odometerKm: number | null;
    fuelLevel: string | null;
    existingCondition: string | null;
    damageNotes: string | null;
    inspectionChecklist: IntakeChecklistItem[];
    inspectionNotes: string | null;
    checkedInAt: string | null;
    inspectedAt: string | null;
    customFieldValues?: WorkshopCustomFieldValue[];
    customChecklistValues?: WorkshopCustomChecklistValue[];
    intakePhotoItems?: RepairPassportIntakePhotoItem[];
  };
  diagnosis: {
    structuredSymptoms: string[];
    affectedSystem: string | null;
    symptomConditions: string | null;
    dtc: string[];
    diagnosticTests: DiagnosticTestRecord[];
    ruledOutCauses: string[];
    diagnosis: string | null;
    actualCause: string | null;
    repairSummary: string | null;
    beforeAfterFindings: string | null;
    customDiagnosticValues?: WorkshopCustomFieldValue[];
  };
  workshopSetup?: {
    setupVersionId: string | null;
    setupVersionNumber: number | null;
    setupSeriesName: string | null;
    configManifestId?: string | null;
    manifestRevision?: number | null;
    appliedServicePackages?: Array<{
      id: string;
      name: string;
      description?: string;
      repairTypes: string[];
      customerReportEligible?: boolean;
    }>;
  } | null;
  estimate: {
    version: number;
    approvedAt: string | null;
    approvedByCustomerName: string | null;
    items: EstimateItem[];
    labourTotalPaise: number;
    partsTotalPaise: number;
    totalPaise: number;
  } | null;
  assignedTechnicianName: string | null;
  tasks: RepairPassportTaskItem[];
  qc: {
    id: string;
    decision: QcDecision;
    reviewerName: string | null;
    reviewerRole: UserRole;
    reviewedAt: string;
    estimateVersion: number;
    physicalInspectionConfirmed: boolean;
    notes: string;
    beforeAfterFindings: string | null;
    taskChecks: QcTaskCheck[];
  } | null;
  billing: {
    invoiceId: string;
    invoiceNumber: string;
    estimateVersion: number;
    items: InvoiceLineItem[];
    labourTotalPaise: number;
    partsTotalPaise: number;
    totalPaise: number;
    paymentStatus: PaymentStatus;
    paymentMethod: PaymentMethod | null;
    paidAmountPaise: number | null;
    paidAt: string | null;
    issuedAt: string;
    syntheticManualPayment: boolean;
  } | null;
  delivery: {
    id: string;
    timestamp: string;
    releaseApprovedRole: UserRole;
    releaseApprovedByName: string | null;
    confirmation: string;
    outcomeSummary: string | null;
    handoverChecklist: HandoverChecklistItem[];
    serviceRecommendations: string[];
    estimateVersion: number;
    publishedCaseId: string | null;
  } | null;
  followUp: {
    latestFeedback: {
      comment: string;
      rating: number | null;
      followUpDate: string | null;
      recurringComplaintStatus: RecurringComplaintStatus | null;
      repeatComplaint: boolean;
      submittedAt: string;
    } | null;
    linkedFollowUpJobs: RepairPassportLinkedJob[];
    priorJobReference: {
      jobId: string;
      displayNumber: string;
      stage: JobStage;
      branchId: string;
    } | null;
    repeatCaseStatus: {
      caseId: string;
      qualityStatus: string;
      eligibleForRetrieval: boolean;
      repeatComplaint: boolean;
      indexStatus: string;
      repeatFlagReason?: string | null;
      flaggedAt?: string | null;
    } | null;
    currentAssessment?: RepeatAssessmentRecord | null;
  };
  missingDataFields: string[];
  integrityIssues: RepairPassportIntegrityIssue[];
  evidenceNotes: {
    verificationScopeNote: string;
    deliveryEvidenceCaveat: string;
  };
  staffOnly: {
    auditLogsCount: number;
    totalAttemptCount: number;
    rejectedOrSupersededCount: number;
    privatePathsExposed: false;
  };
  reportMeta?: RepairPassportReportMeta;
  branding?: ResolvedReportBranding;
  reportTemplate?: ResolvedReportTemplate;
  amendments?: ReportAmendmentRecord[];
  currentAddendum?: {
    hasPostDeliveryUpdates: boolean;
    repeatFlagged: boolean;
    publishedCaseQualityStatus: string | null;
    underReviewReason: string | null;
    linkedFollowUpCount: number;
    latestFollowUpSummary: string | null;
    latestFeedbackAt: string | null;
    latestFeedbackOutcome: string | null;
    note: string;
  };
  effectiveLayout?: {
    customer: EffectiveReportRenderModel;
    staff: EffectiveReportRenderModel;
  };
}

// --- AI-Assisted Workshop Setup (Low-Code / No-Code Configuration) ---

export type WorkshopSetupScopeType = 'TENANT' | 'BRANCH';

export type WorkshopSetupSeriesStatus = 'ACTIVE' | 'ARCHIVED';

export type WorkshopSetupSection = 'INTAKE' | 'DIAGNOSIS' | 'TASK';

export type WorkshopCustomFieldType =
  | 'SHORT_TEXT'
  | 'LONG_TEXT'
  | 'NUMBER'
  | 'SINGLE_CHOICE'
  | 'YES_NO_NOT_CHECKED'
  | 'DATE'
  | 'PHOTO_ATTACHMENT';

export type WorkshopSetupMergeMode = 'EXTEND' | 'REPLACE';

export type WorkshopPolicyLayer = 'PLATFORM' | 'COMPANY' | 'BRANCH_SERVICE';

export type WorkshopDataClassification =
  | 'PRIVATE_OPERATIONAL'
  | 'INTERNAL_TECHNICAL'
  | 'CUSTOMER_VISIBLE'
  | 'CANDIDATE_KNOWLEDGE';

export type WorkshopExtensionPointId =
  | 'booking.intake_form'
  | 'booking.intake_checklist'
  | 'booking.intake_media'
  | 'job.diagnosis_form'
  | 'job.estimate_presets'
  | 'task.evidence_policy'
  | 'qc.review_checklist'
  | 'delivery.handover_checklist'
  | 'report.passport_template'
  | 'task.diagnostic_fields'
  | 'task.repair_checklist';

export type WorkshopValidationCheckpoint =
  | 'NONE'
  | 'COMPLETE_INTAKE_INSPECTION'
  | 'PATCH_JOB_DIAGNOSIS'
  | 'BEFORE_ESTIMATE'
  | 'ESTIMATE_SUBMISSION_AND_APPROVAL'
  | 'BEFORE_TASK_COMPLETE'
  | 'PRE_QC_SUBMIT_AND_RELEASE_GATE'
  | 'QC_REVIEW_SUBMISSION'
  | 'RELEASE_GATE_VERIFICATION'
  | 'ON_PASSPORT_READ_AND_PRINT';

export interface WorkshopExtensionPointContract {
  extensionPointId: WorkshopExtensionPointId;
  formId: string;
  displayName: string;
  description: string;
  parentEntityType:
    | 'BOOKING'
    | 'JOB_CARD'
    | 'REPAIR_TASK'
    | 'QC_REVIEW'
    | 'DELIVERY'
    | 'REPAIR_PASSPORT';
  applicableStages: string[];
  applicableSection: WorkshopSetupSection | null;
  permittedFieldTypes: WorkshopCustomFieldType[];
  viewRoles: UserRole[];
  editRoles: UserRole[];
  submitRoles: UserRole[];
  draftAndSubmitBehavior: string;
  validationCheckpoint: WorkshopValidationCheckpoint;
  allowedCheckpoints: WorkshopValidationCheckpoint[];
  repeatabilityRule: string;
  amendmentRule: string;
  reportVisibilityPolicy: string;
  knowledgeEligibilityPolicy: string;
  protectedRequirements: string[];
  availabilityStatus: 'OPERATIONAL' | 'RESERVED_FUTURE';
  availabilityNote: string;
}

export type WorkshopConditionOperator =
  | 'EQUALS'
  | 'NOT_EQUALS'
  | 'CONTAINS'
  | 'NOT_CONTAINS'
  | 'GT'
  | 'LT'
  | 'GTE'
  | 'LTE'
  | 'IS_EMPTY'
  | 'IS_NOT_EMPTY';

export type WorkshopConditionCombinator = 'AND' | 'OR';

export interface WorkshopFieldConditionClause {
  id: string;
  sourceFieldId: string;
  operator: WorkshopConditionOperator;
  value?: WorkshopCustomValuePrimitive;
}

export interface WorkshopFieldRuleGroup {
  combinator: WorkshopConditionCombinator;
  behavior?: 'SHOW_WHEN' | 'HIDE_WHEN';
  clauses: WorkshopFieldConditionClause[];
}

export type WorkshopChoiceSourceType =
  | 'STATIC'
  | 'MASTER_DATA'
  | 'DEPENDENT'
  | 'BACKEND_ENTITY';

export type WorkshopBackendChoiceEntity =
  | 'BRANCH_TECHNICIANS'
  | 'BRANCH_INVENTORY_SKUS'
  | 'REPAIR_TEMPLATES'
  | 'SERVICE_TYPES'
  | 'ACCESSIBLE_BRANCHES';

export interface WorkshopFieldOption {
  id: string;
  label: string;
  tamilLabel?: string;
  active?: boolean;
  sortOrder?: number;
  parentOptionIds?: string[];
}

export interface WorkshopDropdownMasterItem {
  id: string;
  label: string;
  tamilLabel?: string;
  active: boolean;
  sortOrder: number;
  parentOptionIds?: string[];
}

export interface WorkshopDropdownMasterDraft {
  name: string;
  description?: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  parentMasterId?: string | null;
  items: WorkshopDropdownMasterItem[];
  changeSummary?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopDropdownMasterSeries {
  id: string;
  tenantId: string;
  machineKey: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  name: string;
  description?: string;
  parentMasterId?: string | null;
  activePublishedVersionId: string | null;
  draftRevision: number;
  draft: WorkshopDropdownMasterDraft | null;
  status: WorkshopSetupSeriesStatus;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopDropdownMasterVersion {
  id: string;
  masterId: string;
  versionNumber: number;
  tenantId: string;
  machineKey: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  name: string;
  description?: string;
  parentMasterId?: string | null;
  items: WorkshopDropdownMasterItem[];
  sha256: string;
  status: 'PUBLISHED' | 'ARCHIVED';
  changeSummary: string;
  publishedAt: string;
  publishedBy: string;
  restoredFromVersionId?: string | null;
}

export interface WorkshopPinnedDropdownMaster {
  masterId: string;
  masterVersionId: string;
  versionNumber: number;
  name: string;
  machineKey: string;
  parentMasterId?: string | null;
  sha256: string;
  items: WorkshopDropdownMasterItem[];
}

export interface WorkshopCustomFieldDef {
  id: string;
  fieldId?: string;
  machineKey?: string;
  formId?: string;
  extensionPointId?: WorkshopExtensionPointId;
  label: string;
  tamilLabel?: string;
  historicalLabels?: string[];
  helperText?: string;
  section: WorkshopSetupSection;
  type: WorkshopCustomFieldType;
  unit?: string;
  min?: number;
  max?: number;
  options?: WorkshopFieldOption[];
  choiceSource?: WorkshopChoiceSourceType;
  masterId?: string | null;
  masterVersionId?: string | null;
  masterVersionNumber?: number | null;
  parentFieldId?: string | null;
  backendEntitySource?: WorkshopBackendChoiceEntity | null;
  requiredAtIntake: boolean;
  required?: boolean;
  validationCheckpoint?: WorkshopValidationCheckpoint;
  allowNotApplicable: boolean;
  customerDisplayAllowed: boolean;
  lockedPrivacy?: boolean;
  lockedRequired?: boolean;
  policyLayer?: WorkshopPolicyLayer;
  dataClassification?: WorkshopDataClassification;
  order: number;
  active: boolean;
  mappedCoreFieldId?: string | null;
  applicableRepairTypes?: string[];
  visibilityRule?: WorkshopFieldRuleGroup | null;
  requiredRule?: WorkshopFieldRuleGroup | null;
}

export interface WorkshopChecklistItemDef {
  id: string;
  machineKey?: string;
  formId?: string;
  extensionPointId?: WorkshopExtensionPointId;
  section?: 'INTAKE' | 'TASK';
  applicableRepairTypes?: string[];
  label: string;
  historicalLabels?: string[];
  helperText?: string;
  requiredAtIntake: boolean;
  allowNotApplicable: boolean;
  customerDisplayAllowed: boolean;
  lockedPrivacy?: boolean;
  lockedRequired?: boolean;
  policyLayer?: WorkshopPolicyLayer;
  order: number;
  active: boolean;
}

export interface WorkshopServicePresetPart {
  sku: string;
  qty: number;
  unitPricePaise?: number | null;
}

export interface WorkshopServicePresetItem {
  repairType: string;
  description: string;
  defaultLabourPaise?: number | null;
  estimatedDurationMinutes?: number | null;
  noPartsRequired?: boolean;
  defaultParts?: WorkshopServicePresetPart[];
}

export interface WorkshopServicePreset {
  id: string;
  machineKey?: string;
  formId?: string;
  extensionPointId?: WorkshopExtensionPointId;
  name: string;
  serviceType: string;
  items: WorkshopServicePresetItem[];
  policyLayer?: WorkshopPolicyLayer;
  active: boolean;
}

export type WorkshopAdditionalEvidenceType =
  | 'IMAGE_QUALITY'
  | 'REPORT_OCR'
  | 'TECHNICIAN_CONFIRMATION';

export interface WorkshopAdditionalEvidenceRule {
  id: string;
  machineKey?: string;
  repairType: string;
  requirementKey: string;
  type: WorkshopAdditionalEvidenceType;
  label: string;
  helperText?: string;
  required: boolean;
  customerDisplayAllowed?: boolean;
  policyLayer?: WorkshopPolicyLayer;
  active: boolean;
}

export interface WorkshopVehicleFilter {
  makes?: string[];
  models?: string[];
  fuelTypes?: string[];
  yearFrom?: number | null;
  yearTo?: number | null;
}

export interface WorkshopServicePackage {
  id: string;
  machineKey?: string;
  name: string;
  description?: string;
  active: boolean;
  branchId?: string | null;
  serviceType: string;
  vehicleFilter?: WorkshopVehicleFilter | null;
  repairTypes: string[];
  intakeFieldIds: string[];
  diagnosisFieldIds: string[];
  taskFieldIds: string[];
  checklistItemIds: string[];
  taskChecklistItemIds: string[];
  estimatePresetItems: WorkshopServicePresetItem[];
  additionalEvidenceRules: WorkshopAdditionalEvidenceRule[];
  customerReportEligible?: boolean;
  policyLayer?: WorkshopPolicyLayer;
}

export interface WorkshopSetupContent {
  fields: WorkshopCustomFieldDef[];
  checklistItems: WorkshopChecklistItemDef[];
  servicePresets: WorkshopServicePreset[];
  servicePackages?: WorkshopServicePackage[];
  additionalEvidenceRules?: WorkshopAdditionalEvidenceRule[];
}

export interface WorkshopImportProvenance {
  method: 'OCR_TESSERACT_BGE' | 'OCR_TESSERACT_EXACT_ONLY' | 'MANUAL';
  sourceKind: 'PNG' | 'JPEG' | 'MANUAL';
  importedAt: string;
  importedBy: string;
  semanticStatus: 'USED' | 'UNAVAILABLE' | 'SKIPPED';
  candidateCount: number;
  acceptedNewCount: number;
  mappedCoreCount: number;
  ignoredCount: number;
  ocrConfidence?: number | null;
  processingTimeMs?: number;
  manuallyAddedCount?: number;
  reordered?: boolean;
  rejectedCount?: number;
  disclaimer: string;
}

export interface WorkshopSetupDraft extends WorkshopSetupContent {
  name: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  serviceType: string;
  mergeMode?: WorkshopSetupMergeMode;
  changeSummary?: string;
  importProvenance?: WorkshopImportProvenance | null;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopSetupSeries {
  id: string;
  tenantId: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  serviceType: string;
  name: string;
  activePublishedVersionId: string | null;
  draftRevision: number;
  draft: WorkshopSetupDraft | null;
  status: WorkshopSetupSeriesStatus;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopSetupVersion extends WorkshopSetupContent {
  id: string;
  seriesId: string;
  versionNumber: number;
  tenantId: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  serviceType: string;
  name: string;
  mergeMode?: WorkshopSetupMergeMode;
  dependencyDigest?: string | null;
  pinnedDropdownMasters?: WorkshopPinnedDropdownMaster[];
  status: 'PUBLISHED' | 'ARCHIVED';
  changeSummary: string;
  importProvenance?: WorkshopImportProvenance | null;
  publishedAt: string;
  publishedBy: string;
  restoredFromVersionId?: string | null;
}

export interface WorkshopDependencyRef {
  kind: 'SETUP_VERSION' | 'EVIDENCE_TEMPLATE' | 'PLATFORM_POLICY' | 'DROPDOWN_MASTER';
  scopeType?: WorkshopSetupScopeType;
  branchId?: string | null;
  serviceType?: string;
  seriesId?: string | null;
  versionId: string | null;
  versionNumber?: number;
  mergeMode?: WorkshopSetupMergeMode | 'LEGACY_REPLACE' | null;
  repairType?: string;
  masterId?: string;
  sha256?: string | null;
}

export interface WorkshopScopeLayerTrace {
  layer: WorkshopPolicyLayer;
  sourceLabel: string;
  scopeType: WorkshopSetupScopeType | 'PLATFORM' | 'STANDARD';
  branchId: string | null;
  serviceType: string;
  seriesId: string | null;
  versionId: string | null;
  versionNumber: number;
  mergeModeApplied: WorkshopSetupMergeMode | 'LEGACY_REPLACE' | 'PLATFORM_LOCKED';
  applied: boolean;
}

export interface WorkshopPolicyConflict {
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  fieldId?: string;
  machineKey?: string;
  extensionPointId?: WorkshopExtensionPointId;
  parentVersionId?: string | null;
  childVersionId?: string | null;
}

export interface WorkshopSetupRuntimeSnapshot extends WorkshopSetupContent {
  setupVersionId: string | null;
  seriesId: string | null;
  setupVersionNumber: number;
  setupSeriesName: string;
  scopeType: WorkshopSetupScopeType | 'STANDARD';
  branchId: string | null;
  serviceType: string;
  precedenceLevel: number;
  precedenceLabel: string;
  isStandardBaseline: boolean;
  mergeModeApplied?: WorkshopSetupMergeMode | 'LEGACY_REPLACE';
  platformPolicyVersion?: string;
  protectedInvariants?: string[];
  appliedLayers?: WorkshopScopeLayerTrace[];
  dependencyDigest?: string;
  dependencies?: WorkshopDependencyRef[];
  pinnedDropdownMasters?: WorkshopPinnedDropdownMaster[];
}

export interface WorkshopTaskConfigSnapshot {
  manifestId: string;
  approvedEstimateVersion: number;
  repairType: string;
  appliedPackageIds?: string[];
  appliedPackageNames?: string[];
  taskFields: WorkshopCustomFieldDef[];
  taskChecklistItems: WorkshopChecklistItemDef[];
  pinnedDropdownMasters: WorkshopPinnedDropdownMaster[];
  additionalEvidenceRules: WorkshopAdditionalEvidenceRule[];
  pinnedAt: string;
}

export interface WorkshopTaskConfigRef {
  manifestId: string;
  approvedEstimateVersion: number;
  repairType: string;
  extensionPointId: 'task.evidence_policy';
  templateVersion: number;
  templateSha256: string;
  conditionalPartsApplied: boolean;
  requirementKeys: string[];
  pinnedAt: string;
  taskExtensionPoints?: WorkshopExtensionPointId[];
  packageIds?: string[];
  taskFieldIds?: string[];
  taskChecklistItemIds?: string[];
  additionalRequirementKeys?: string[];
}

export interface WorkshopConfigurationManifest {
  manifestId: string;
  manifestRevision: number;
  previousManifestId: string | null;
  tenantId: string;
  branchId: string;
  serviceType: string;
  bookingId: string | null;
  jobId: string | null;
  estimateVersion: number | null;
  createdAt: string;
  createdBy: string;
  reason: string;
  platformPolicyVersion: string;
  resolvedFromVersionId: string | null;
  resolvedFromSeriesId: string | null;
  resolvedFromVersionNumber: number;
  mergeModeApplied: WorkshopSetupMergeMode | 'LEGACY_REPLACE';
  dependencyDigest: string;
  dependencyVersions: WorkshopDependencyRef[];
  extensionPoints: {
    'booking.intake_form': {
      formId: string;
      versionId: string | null;
      fieldIds: string[];
      machineKeys: string[];
    };
    'booking.intake_checklist': {
      formId: string;
      versionId: string | null;
      itemIds: string[];
    };
    'booking.intake_media': {
      formId: string;
      versionId: string | null;
      fieldIds: string[];
    };
    'job.diagnosis_form': {
      formId: string;
      versionId: string | null;
      fieldIds: string[];
      machineKeys: string[];
    };
    'job.estimate_presets': {
      formId: string;
      versionId: string | null;
      presetIds: string[];
    };
    'task.evidence_policy': {
      policyVersion: string;
      taskPolicies: Array<{
        taskId: string;
        repairType: string;
        templateVersion: number;
        templateSha256: string;
        conditionalPartsApplied: boolean;
        requirementKeys: string[];
        additionalRequirementKeys?: string[];
      }>;
    };
    'task.diagnostic_fields'?: {
      formId: string;
      versionId: string | null;
      fieldIds: string[];
      machineKeys: string[];
    };
    'task.repair_checklist'?: {
      formId: string;
      versionId: string | null;
      itemIds: string[];
    };
    'services.packages'?: {
      versionId: string | null;
      packageIds: string[];
      additionalRuleIds: string[];
    };
    'qc.review_checklist': { policyVersion: string; independentQcRequired: boolean };
    'delivery.handover_checklist': { policyVersion: string; releaseGateInvariants: number };
    'report.passport_template': { policyVersion: string; customerOptInDefaultOff: boolean };
  };
  effectiveSnapshot: WorkshopSetupRuntimeSnapshot;
}

export type WorkshopCustomValuePrimitive = string | number | boolean | null;

export interface WorkshopCustomFieldValue {
  fieldId: string;
  labelSnapshot: string;
  section: WorkshopSetupSection;
  type: WorkshopCustomFieldType;
  value: WorkshopCustomValuePrimitive;
  attachmentId?: string;
  unitSnapshot?: string;
  optionLabelSnapshot?: string;
  notApplicable?: boolean;
  naReason?: string;
  customerDisplayAllowedSnapshot?: boolean;
  recordedAt: string;
  recordedBy: string;
}

export type WorkshopCustomChecklistStatus = 'OK' | 'ATTENTION' | 'NA' | 'NOT_CHECKED';

export interface WorkshopCustomChecklistValue {
  itemId: string;
  labelSnapshot: string;
  status: WorkshopCustomChecklistStatus;
  note?: string;
  naReason?: string;
  customerDisplayAllowedSnapshot?: boolean;
  recordedAt: string;
  recordedBy: string;
}

export interface WorkshopCustomFieldValueInput {
  fieldId: string;
  value?: WorkshopCustomValuePrimitive;
  attachmentId?: string;
  notApplicable?: boolean;
  naReason?: string;
}

export interface WorkshopCustomChecklistValueInput {
  itemId: string;
  status: WorkshopCustomChecklistStatus;
  note?: string;
  naReason?: string;
}

export interface CanonicalFieldCatalogEntry {
  id: string;
  label: string;
  section: 'BOOKING' | 'INTAKE' | 'DIAGNOSIS' | 'VEHICLE' | 'CUSTOMER';
  description: string;
  locked: boolean;
  lockReason: string;
  aliases: string[];
  embeddingText: string;
  locationLabel: string;
}

export type BlankFormSuggestedAction =
  | 'MAP_TO_EXISTING'
  | 'ADD_NEW_FIELD'
  | 'ADD_CHECKLIST_ITEM'
  | 'REVIEW_AMBIGUOUS'
  | 'IGNORE';

export type BlankFormLayoutKind =
  | 'LABELED_FIELD'
  | 'CHECKBOX_ITEM'
  | 'TABLE_ROW'
  | 'CHOICE_GROUP'
  | 'SECTION_HEADER';

export type BlankFormReviewStatus =
  | 'AUTO_SUGGEST_REUSE'
  | 'REVIEW_REQUIRED'
  | 'PRIVACY_WARNING'
  | 'UNSAFE_EXCLUDED'
  | 'DUPLICATE_DETECTED';

export interface BlankFormSourceRegion {
  page: number;
  /** Normalized 0..1 bounding box relative to original image dimensions */
  x: number;
  y: number;
  width: number;
  height: number;
  lineIndex: number;
  ocrConfidence: number | null;
}

export interface BlankFormCanonicalOption {
  id: string;
  label: string;
  section: CanonicalFieldCatalogEntry['section'];
  locked: boolean;
  locationLabel: string;
}

export interface BlankFormFieldMatchCandidate {
  canonicalFieldId: string;
  canonicalLabel: string;
  section: CanonicalFieldCatalogEntry['section'];
  locationLabel: string;
  method: 'EXACT_ALIAS' | 'BGE_SEMANTIC';
  similarityScore: number | null;
  protectedField?: boolean;
}

export interface BlankFormCandidate {
  id: string;
  rawSnippet: string;
  suggestedLabel: string;
  suggestedSection: WorkshopSetupSection;
  suggestedExtensionPointId?: WorkshopExtensionPointId;
  suggestedType: WorkshopCustomFieldType;
  suggestedUnit?: string;
  suggestedOptions?: WorkshopFieldOption[];
  suggestedAction: BlankFormSuggestedAction;
  matchedCoreFieldId: string | null;
  matchedCoreFieldLabel: string | null;
  protectedMatch?: boolean;
  matchMethod: 'EXACT_ALIAS' | 'BGE_SEMANTIC' | 'NONE';
  matchReason?: string | null;
  topMatches: BlankFormFieldMatchCandidate[];
  lineOcrConfidence?: number | null;
  sourceRegion?: BlankFormSourceRegion | null;
  layoutKind?: BlankFormLayoutKind;
  sectionHeader?: string | null;
  reviewStatus?: BlankFormReviewStatus;
  ambiguityWarning: string | null;
  duplicateWarning: string | null;
  piiWarning: string | null;
  unsafeContentWarning: string | null;
  needsManualReview: boolean;
}

export interface BlankFormImportResult {
  sourceKind: 'PNG' | 'JPEG';
  ocrStatus: 'OK' | 'FAILED';
  ocrConfidence: number | null;
  ocrError: string | null;
  semanticStatus: 'USED' | 'UNAVAILABLE' | 'SKIPPED';
  semanticModelId: string | null;
  semanticError: string | null;
  rawLineCount: number;
  extractedPreviewLines: string[];
  candidates: BlankFormCandidate[];
  warnings: string[];
  disclaimer: string;
  processedAt: string;
  imageWidth?: number | null;
  imageHeight?: number | null;
  orientationNote?: string | null;
  preprocessingSteps?: string[];
  detectedSections?: string[];
  potentialFilledDocument?: boolean;
  filledDocumentWarning?: string | null;
  processingTimeMs?: number;
  retentionPolicyNote?: string;
  canonicalCatalogOptions?: BlankFormCanonicalOption[];
  scoreInterpretationNote?: string;
}

export interface BlankFormImportCapabilities {
  supportedFormats: Array<'PNG' | 'JPEG'>;
  unsupportedFormats: Array<{
    format: string;
    supported: boolean;
    reason: string;
  }>;
  maxFileBytes: number;
  maxPixels: number;
  maxDimensionPx: number;
  processingTimeoutMs: number;
  ocrEngine: {
    id: string;
    available: boolean;
    structuredRegions: boolean;
    handwritingSupport: boolean;
    note: string;
  };
  semanticMatcher: {
    id: string;
    available: boolean;
    note: string;
  };
  doclingAvailable: boolean;
  pdfToolsAvailable: {
    pdftoppm: boolean;
    pdftotext: boolean;
    pdfinfo: boolean;
    mutool: boolean;
    qpdf: boolean;
    libreoffice: boolean;
  };
  privacyPolicy: string;
}

export type FormLibraryCustomizability =
  | 'CONFIGURABLE'
  | 'PARTIALLY_PROTECTED'
  | 'PROTECTED';

export interface VerifiedFormCatalogEntry {
  formId: string;
  extensionPointId: WorkshopExtensionPointId | null;
  displayName: string;
  purpose: string;
  workflowModule:
    | 'INTAKE'
    | 'DIAGNOSIS'
    | 'ESTIMATE'
    | 'REPAIR_EXECUTION'
    | 'QC_GATE'
    | 'RELEASE_BILLING'
    | 'PASSPORT_REPORT'
    | 'FOLLOW_UP'
    | 'CRM';
  workflowStageLabel: string;
  supportedScopeLabel: string;
  customizability: FormLibraryCustomizability;
  customizationSummary: string;
  protectedBoundaries: string[];
  permittedFieldTypes: WorkshopCustomFieldType[];
  validationCheckpoint: string;
  canCreateOrEditDraft: boolean;
  hasVersionHistory: boolean;
  matchingSeriesCount: number;
  publishedVersionCount: number;
  draftCount: number;
  latestVersionNumber: number | null;
  lastPublishedAt: string | null;
  primarySeriesId: string | null;
}

export interface WorkshopSetupListResponse {
  tenantId: string;
  canManageTenant: boolean;
  manageableBranchIds: string[];
  accessibleBranchIds: string[];
  serviceTypes: Array<{ value: string; label: string }>;
  repairTemplates: Array<{ repairType: string; name: string; defaultDemoSku: string | null }>;
  canonicalFields: CanonicalFieldCatalogEntry[];
  extensionPoints: WorkshopExtensionPointContract[];
  formLibrary?: VerifiedFormCatalogEntry[];
  protectedInvariants: string[];
  series: WorkshopSetupSeries[];
  versions: WorkshopSetupVersion[];
  dropdownMasterSeries?: WorkshopDropdownMasterSeries[];
  dropdownMasterVersions?: WorkshopDropdownMasterVersion[];
  standardBaseline: WorkshopSetupRuntimeSnapshot;
  dependencyDigest?: string;
  dependencies?: WorkshopDependencyRef[];
}

export interface WorkshopSetupEffectiveResponse {
  effective: WorkshopSetupRuntimeSnapshot;
  appliedLayers: WorkshopScopeLayerTrace[];
  conflicts: WorkshopPolicyConflict[];
  dependencyDigest: string;
  dependencies: WorkshopDependencyRef[];
  protectedInvariants: string[];
}

export interface WorkshopSetupChangeSummary {
  addedFields: string[];
  removedFields: string[];
  modifiedFields: string[];
  addedChecklistItems: string[];
  removedChecklistItems: string[];
  addedPresets: string[];
  removedPresets: string[];
  modifiedPresets: string[];
  addedPackages?: string[];
  removedPackages?: string[];
  modifiedPackages?: string[];
  addedEvidenceRules?: string[];
  removedEvidenceRules?: string[];
  modifiedEvidenceRules?: string[];
  totalChanges: number;
}

// =========================================================================
// PHASE 7: Configurable Report Designer, Branding & Immutable Report Issuance
// =========================================================================

export type ReportTypographyPreset = 'INTER' | 'SYSTEM_SANS' | 'CLASSIC_SERIF';
export type ReportLayoutPreset = 'EXECUTIVE_A4' | 'COMPACT_A4' | 'CLASSIC_BORDERED';
export type ReportPhotoPresentation = 'GRID_2COL' | 'COMPACT_LIST';
export type ReportChecklistPresentation = 'TABLE' | 'COMPACT';

export type ReportSectionId =
  | 'vehicle_details'
  | 'complaint'
  | 'diagnosis'
  | 'repair_work'
  | 'approved_parts'
  | 'measurements'
  | 'inspection_findings'
  | 'repair_evidence'
  | 'independent_qc'
  | 'billing_summary'
  | 'customer_instructions'
  | 'custom_fields'
  | 'intake_photos';

export interface WorkshopBrandingAsset {
  id: string;
  tenantId: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  storedFilename: string;
  originalFilename: string;
  detectedMime: 'image/png' | 'image/jpeg';
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface WorkshopBrandingContent {
  displayWorkshopName: string;
  tagline?: string;
  website?: string;
  contactPhone: string;
  contactEmail: string;
  addressText: string;
  registrationNote: string;
  logoAssetId: string | null;
  primaryColor: string;
  secondaryColor: string;
  typographyPreset: ReportTypographyPreset;
  layoutPreset: ReportLayoutPreset;
  headerNote: string;
  footerNote: string;
  customerInstructions: string;
  warrantyNotes: string;
}

export interface WorkshopBrandingDraft extends WorkshopBrandingContent {
  name: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  changeSummary?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopBrandingSeries {
  id: string;
  tenantId: string;
  name: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  draft: WorkshopBrandingDraft | null;
  draftRevision: number;
  activePublishedVersionId: string | null;
  versionIds: string[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopBrandingVersion extends WorkshopBrandingContent {
  id: string;
  seriesId: string;
  tenantId: string;
  name: string;
  versionNumber: number;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  changeSummary: string;
  restoredFromVersionId: string | null;
  publishedAt: string;
  publishedBy: string;
  publishedByName: string;
  logoSha256Snapshot: string | null;
}

export interface ResolvedReportBranding {
  source: 'DEFAULT' | 'PUBLISHED_VERSION' | 'FROZEN_SNAPSHOT';
  seriesId: string | null;
  versionId: string;
  versionNumber: number;
  config: WorkshopBrandingContent;
  logoUrl: string | null;
  logoIntegrityStatus: 'NONE' | 'VERIFIED' | 'MISSING' | 'INTEGRITY_MISMATCH';
  logoIntegrityMessage: string | null;
  logoSha256: string | null;
  resolvedAt: string;
}

export interface ReportSectionCatalogEntry {
  sectionId: ReportSectionId;
  defaultLabel: string;
  description: string;
  protected: boolean;
  fixedPosition?: boolean;
  positionNote?: string;
  requiresOptIn: boolean;
  defaultEnabled: boolean;
  defaultOrder: number;
}

export interface ReportTemplateSectionConfig {
  sectionId: ReportSectionId;
  enabled: boolean;
  order: number;
  displayLabel: string;
}

export interface ResolvedReportSection {
  sectionId: ReportSectionId;
  enabled: boolean;
  order: number;
  displayLabel: string;
  protected: boolean;
  fixedPosition: boolean;
  requiresOptIn: boolean;
}

export interface EffectiveReportRenderModel {
  audience: 'CUSTOMER' | 'STAFF';
  templateSource: 'DEFAULT' | 'PUBLISHED_VERSION' | 'FROZEN_SNAPSHOT';
  templateVersionId: string;
  templateVersionNumber: number;
  templateName: string;
  headerSection: {
    sectionId: ReportSectionId;
    displayLabel: string;
    protected: true;
    fixedPosition: true;
  };
  orderedVisibleSectionIds: ReportSectionId[];
  hiddenOptionalSectionIds: ReportSectionId[];
  sections: Array<{
    sectionId: ReportSectionId;
    displayLabel: string;
    order: number;
    protected: boolean;
    fixedPosition: boolean;
    enabledInTemplate: boolean;
    renderedInView: boolean;
  }>;
  includedCustomFieldIds: string[];
  excludedCustomFieldIds: string[];
  isCustomFieldSelectionRestricted: boolean;
  intakePhotosIncluded: boolean;
  eligibleIntakePhotoCount: number;
  photoPresentation: ReportPhotoPresentation;
  checklistPresentation: ReportChecklistPresentation;
  showPartSkusToCustomer: boolean;
  layoutPreset: ReportLayoutPreset;
  typographyPreset: ReportTypographyPreset;
  primaryColor: string;
  secondaryColor: string;
  mandatoryWarningsProtected: true;
  hasMandatoryIntegrityWarning: boolean;
}

export interface WorkshopReportTemplateContent {
  sections: ReportTemplateSectionConfig[];
  selectedCustomFieldIds: string[];
  includeApprovedIntakePhotos: boolean;
  photoPresentation: ReportPhotoPresentation;
  checklistPresentation: ReportChecklistPresentation;
  showPartSkusToCustomer: boolean;
}

export interface WorkshopReportTemplateDraft extends WorkshopReportTemplateContent {
  name: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  serviceType: string | null;
  changeSummary?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopReportTemplateSeries {
  id: string;
  tenantId: string;
  name: string;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  serviceType: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  draft: WorkshopReportTemplateDraft | null;
  draftRevision: number;
  activePublishedVersionId: string | null;
  versionIds: string[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkshopReportTemplateVersion extends WorkshopReportTemplateContent {
  id: string;
  seriesId: string;
  tenantId: string;
  name: string;
  versionNumber: number;
  scopeType: WorkshopSetupScopeType;
  branchId: string | null;
  serviceType: string | null;
  changeSummary: string;
  restoredFromVersionId: string | null;
  publishedAt: string;
  publishedBy: string;
  publishedByName: string;
}

export interface ResolvedReportTemplate {
  source: 'DEFAULT' | 'PUBLISHED_VERSION' | 'FROZEN_SNAPSHOT';
  seriesId: string | null;
  versionId: string;
  versionNumber: number;
  name: string;
  config: WorkshopReportTemplateContent;
  resolvedAt: string;
}

export interface IssuedReportFrozenEvidenceRef {
  evidenceId: string;
  taskId: string;
  requirementId: string;
  requirementType: string;
  labelSnapshot: string;
  originalFilename: string | null;
  storedFilename: string | null;
  detectedMime: string | null;
  recordedSha256: string | null;
  validationStatus: string;
  uploadedAt: string;
  reason: string;
}

export interface IssuedReportRecord {
  id: string;
  reportNumber: string;
  tenantId: string;
  jobId: string;
  displayNumber: string;
  branchId: string;
  branchName: string;
  deliveryId: string;
  reportSchemaVersion: 1;
  rendererVersion: string;
  issuedAt: string;
  issuedByUserId: string;
  issuedByName: string;
  issuedByRole: UserRole;
  pinnedConfigManifestId: string | null;
  pinnedConfigManifestHash: string | null;
  pinnedReportTemplate: {
    source: 'DEFAULT' | 'PUBLISHED_VERSION';
    seriesId: string | null;
    versionId: string;
    versionNumber: number;
    name: string;
    config: WorkshopReportTemplateContent;
  };
  pinnedBranding: {
    source: 'DEFAULT' | 'PUBLISHED_VERSION';
    seriesId: string | null;
    versionId: string;
    versionNumber: number;
    config: WorkshopBrandingContent;
    logoSha256Snapshot: string | null;
  };
  frozenFacts: {
    customer: {
      id: string;
      name: string;
      contact: string;
    };
    vehicle: {
      id: string;
      registration: string;
      make: string;
      model: string;
      year: number;
      engineVariant: string;
      fuel: string;
    };
    complaint: string;
    complaintDetails: string | null;
    serviceType: string | null;
    odometerKm: number | null;
    fuelLevel: string | null;
    inspectionChecklist: IntakeChecklistItem[];
    inspectionNotes: string | null;
    diagnosis: string | null;
    actualCause: string | null;
    repairSummary: string | null;
    beforeAfterFindings: string | null;
    dtc: string[];
    diagnosticTests: DiagnosticTestRecord[];
    customFieldValues: WorkshopCustomFieldValue[];
    customChecklistValues: WorkshopCustomChecklistValue[];
    customDiagnosticValues: WorkshopCustomFieldValue[];
    acceptedEvidenceRefs: IssuedReportFrozenEvidenceRef[];
    qcReview: {
      id: string;
      decision: QcDecision;
      reviewedAt: string;
      reviewedBy: string;
      reviewedByName: string | null;
      notes: string;
    } | null;
    invoice: {
      id: string;
      invoiceNumber: string;
      estimateVersion: number;
      items: InvoiceLineItem[];
      labourTotalPaise: number;
      partsTotalPaise: number;
      totalPaise: number;
      paymentStatus: PaymentStatus;
      paymentMethod: PaymentMethod | null;
      paidAmountPaise: number | null;
      paidAt: string | null;
      issuedAt: string;
    } | null;
    handoverChecklist: HandoverChecklistItem[];
    serviceRecommendations: string[];
    outcomeSummary: string | null;
    deliveredAt: string;
  };
  snapshotSha256: string;
}

export interface ReportAmendmentRecord {
  id: string;
  amendmentNumber: string;
  tenantId: string;
  originalReportId: string;
  originalReportNumber: string;
  jobId: string;
  branchId: string;
  amendmentType: 'TYPO_CORRECTION' | 'CLARIFICATION' | 'INSTRUCTION_UPDATE' | 'DATA_ADDENDUM';
  summary: string;
  reason: string;
  createdAt: string;
  createdByUserId: string;
  createdByName: string;
  createdByRole: UserRole;
  auditLogId: string | null;
}

export interface RepairPassportReportMeta {
  issuanceMode: 'FROZEN_ISSUED_SNAPSHOT' | 'LEGACY_RECONSTRUCTED' | 'PRE_DELIVERY_PREVIEW';
  issuedReportId: string | null;
  reportNumber: string | null;
  reportSchemaVersion: number | null;
  rendererVersion: string | null;
  issuedAt: string | null;
  issuedByName: string | null;
  issuedByRole: UserRole | null;
  pinnedConfigManifestId: string | null;
  pinnedConfigManifestHash: string | null;
  snapshotSha256: string | null;
  snapshotIntegrityStatus: 'VERIFIED' | 'INTEGRITY_MISMATCH' | 'NOT_APPLICABLE';
  disclosure: string | null;
  amendmentCount: number;
}

export interface ReportDesignerOverviewResponse {
  tenantId: string;
  canManageTenant: boolean;
  manageableBranchIds: string[];
  sectionCatalog: ReportSectionCatalogEntry[];
  eligibleCustomFields: Array<{
    fieldId: string;
    label: string;
    section: WorkshopSetupSection;
    serviceType: string;
    type: WorkshopCustomFieldType;
    customerDisplayAllowed: boolean;
  }>;
  brandingAssets: WorkshopBrandingAsset[];
  brandingSeries: WorkshopBrandingSeries[];
  brandingVersions: WorkshopBrandingVersion[];
  reportTemplateSeries: WorkshopReportTemplateSeries[];
  reportTemplateVersions: WorkshopReportTemplateVersion[];
  defaultBranding: WorkshopBrandingContent;
  defaultTemplate: WorkshopReportTemplateContent;
}

