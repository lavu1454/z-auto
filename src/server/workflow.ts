import crypto from 'crypto';
import type { StoreState } from './schema.ts';
import type {
  AuditLogEntry,
  DeliveryRecord,
  EstimateItem,
  EstimatePartLine,
  EstimateSnapshot,
  EvidenceProgressSummary,
  EvidenceRecord,
  FeedbackRecord,
  InventoryReservation,
  Invoice,
  JobCard,
  JobDetailResponse,
  JobListItem,
  JobRequirementSnapshot,
  NextActionDescriptor,
  PartConsumedEntry,
  PriorVehicleJobSummary,
  PublicUser,
  QcReview,
  ReleaseBlocker,
  ReleaseGateStatus,
  RepairCase,
  RepairTask,
  UserRole,
  VehicleHistoryJobRecord,
  WorkLogEntry,
  WorkshopExtensionPointId,
  WorkshopSetupRuntimeSnapshot,
} from '../shared/types.ts';
import { toPublicUser, userCanAccessBranch } from './auth.ts';
import {
  getPinnedSnapshotForRecord,
  resolveApplicableServicePackages,
  resolveTaskConfigSnapshotForRepairType,
} from './workshopSetup.ts';

import { HttpError } from './httpError.ts';
import {
  findQcIndependenceConflicts,
  nextCompanyInvoiceNumber,
  nextCompanyJobDisplayNumber,
  resolveCompanyIdForBranch,
} from './tenantSecurity.ts';

export { HttpError };

export function normalizeRegistration(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function addAudit(
  draft: StoreState,
  actor: PublicUser,
  params: {
    branchId: string | null;
    action: string;
    jobId?: string | null;
    beforeStage?: string | null;
    afterStage?: string | null;
    reason: string;
  },
): void {
  const resolvedTenantId =
    resolveCompanyIdForBranch(draft, params.branchId) ??
    actor.tenantId ??
    draft.tenantId;
  const entry: AuditLogEntry = {
    id: crypto.randomUUID(),
    actorId: actor.id,
    actorRole: actor.role,
    branchId: params.branchId,
    action: params.action,
    jobId: params.jobId ?? null,
    beforeStage: params.beforeStage ?? null,
    afterStage: params.afterStage ?? null,
    reason: params.reason,
    timestamp: new Date().toISOString(),
    requestId: crypto.randomUUID(),
  };
  (entry as AuditLogEntry & { tenantId?: string }).tenantId = resolvedTenantId;
  draft.auditLogs.push(entry);
}

export function appendWorkLog(
  draft: StoreState,
  actor: PublicUser,
  params: {
    jobId: string;
    branchId: string;
    taskId?: string | null;
    repairType?: string | null;
    action: string;
    beforeState?: string | null;
    afterState?: string | null;
    note: string;
    partsConsumed?: PartConsumedEntry[];
    linkedEvidenceIds?: string[];
    timestamp?: string;
  },
): WorkLogEntry {
  const resolvedTenantId =
    resolveCompanyIdForBranch(draft, params.branchId) ??
    actor.tenantId ??
    draft.tenantId;
  const entry: WorkLogEntry = {
    id: crypto.randomUUID(),
    jobId: params.jobId,
    branchId: params.branchId,
    taskId: params.taskId ?? null,
    repairType: params.repairType ?? null,
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.displayName,
    action: params.action,
    beforeState: params.beforeState ?? null,
    afterState: params.afterState ?? null,
    note: params.note,
    ...(params.partsConsumed && params.partsConsumed.length > 0
      ? { partsConsumed: params.partsConsumed }
      : {}),
    ...(params.linkedEvidenceIds && params.linkedEvidenceIds.length > 0
      ? { linkedEvidenceIds: params.linkedEvidenceIds }
      : {}),
    timestamp: params.timestamp ?? new Date().toISOString(),
  };
  (entry as WorkLogEntry & { tenantId?: string }).tenantId = resolvedTenantId;
  draft.workLogs.push(entry);
  return entry;
}

export function buildVehicleHistory(
  snap: StoreState,
  vehicleId: string,
  excludeJobId?: string,
): VehicleHistoryJobRecord[] {
  return snap.jobs
    .filter((j) => j.vehicleId === vehicleId && j.id !== excludeJobId)
    .map((j) => {
      const booking = snap.bookings.find((b) => b.id === j.bookingId);
      const tasks = snap.tasks.filter((t) => j.taskIds.includes(t.id));
      const invoice = j.invoiceId
        ? snap.invoices.find((i) => i.id === j.invoiceId)
        : snap.invoices.find((i) => i.jobId === j.id);
      const delivery = snap.deliveries.find((d) => d.jobId === j.id) ?? null;
      const qcReview = j.qcReviewId
        ? snap.qcReviews.find((q) => q.id === j.qcReviewId) ?? null
        : snap.qcReviews
            .filter((q) => q.jobId === j.id)
            .slice()
            .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0] ?? null;
      const fbList = snap.feedback.filter((f) => f.jobId === j.id);
      const latestFb = fbList.length > 0 ? fbList[fbList.length - 1] : null;
      const rc = snap.repairCases.find((c) => c.sourceJobId === j.id);

      return {
        jobId: j.id,
        displayNumber: j.displayNumber,
        branchId: j.branchId,
        stage: j.stage,
        serviceType: j.serviceType ?? booking?.serviceType ?? null,
        complaint: j.complaint,
        complaintDetails: j.complaintDetails ?? booking?.complaintDetails ?? null,
        odometerKm: booking?.inspection?.odometerKm ?? j.intakeOdometerKm ?? null,
        fuelLevel: booking?.inspection?.fuelLevel ?? j.intakeFuelLevel ?? null,
        diagnosis: j.diagnosis,
        affectedSystem: j.affectedSystem ?? null,
        actualCause: j.actualCause,
        repairSummary: j.repairSummary,
        diagnosticTests: j.diagnosticTests ?? [],
        tasks: tasks.map((t) => ({
          id: t.id,
          repairType: t.repairType,
          description: t.description,
          status: t.status,
          actualWork: t.actualWork,
          partsUsed: t.requiredParts,
          completedAt: t.completedAt,
        })),
        invoiceTotalPaise: invoice?.totalPaise ?? j.estimate?.totalPaise ?? null,
        deliveredAt: j.deliveredAt ?? delivery?.timestamp ?? null,
        deliveryOutcome: delivery?.outcomeSummary ?? delivery?.confirmation ?? null,
        serviceRecommendations: delivery?.serviceRecommendations ?? [],
        latestFeedback: latestFb
          ? {
              comment: latestFb.comment,
              rating: latestFb.rating,
              followUpDate: latestFb.followUpDate ?? null,
              recurringComplaintStatus: latestFb.recurringComplaintStatus ?? null,
              repeatComplaint: latestFb.repeatComplaint,
              submittedAt: latestFb.submittedAt,
            }
          : null,
        publishedCaseId: rc?.id ?? null,
        publishedCaseQualityStatus: rc?.qualityStatus ?? null,
        publishedCaseRepeatFlagged: rc?.repeatComplaint ?? false,
        qcDecisionAtDelivery: qcReview?.decision ?? null,
        qcReviewedAt: qcReview?.reviewedAt ?? null,
        isDelivered: Boolean(delivery || ['DELIVERED', 'CLOSED'].includes(j.stage)),
        createdAt: j.createdAt,
      };
    })
    .reverse();
}

export function assertBranchAccess(user: PublicUser, branchId: string): void {
  if (!userCanAccessBranch(user, branchId)) {
    throw new HttpError(403, 'FORBIDDEN_BRANCH', `Access denied for branch ${branchId}`, {
      allowedBranchIds: user.allowedBranchIds,
    });
  }
}

export function assertJobRevision(job: JobCard, expectedRevision: number): void {
  if (job.revision !== expectedRevision) {
    throw new HttpError(
      409,
      'REVISION_CONFLICT',
      `Job ${job.displayNumber} has changed (expected revision ${expectedRevision}, current ${job.revision}). Refresh and try again.`,
      { expectedRevision, actualRevision: job.revision },
    );
  }
}

export function nextJobDisplayNumber(draft: StoreState, companyId?: string): string {
  const resolved = companyId ?? draft.tenantId;
  return nextCompanyJobDisplayNumber(draft, resolved);
}

export function nextInvoiceNumber(draft: StoreState, companyId?: string): string {
  const resolved = companyId ?? draft.tenantId;
  return nextCompanyInvoiceNumber(draft, resolved);
}

export function computeEvidenceProgress(
  job: JobCard,
  tasks: RepairTask[],
  requirements: JobRequirementSnapshot[],
  evidence: EvidenceRecord[],
  reservations: InventoryReservation[],
  integrityBlockers: ReleaseBlocker[] = [],
): EvidenceProgressSummary {
  const activeReqs = requirements.filter((r) => r.required);
  const nonQcRequired = activeReqs.filter((r) => r.type !== 'QC_SUPERVISOR');
  const qcReqs = activeReqs.filter((r) => r.type === 'QC_SUPERVISOR');
  const allTasksCompleted = tasks.length > 0 && tasks.every((t) => t.status === 'COMPLETED');

  const blockers: ReleaseBlocker[] = [];

  if (job.approval?.decision !== 'APPROVED' || tasks.length === 0) {
    blockers.push({
      code: 'NO_APPROVED_ESTIMATE',
      message: 'Active customer-approved estimate and snapshotted tasks are required.',
    });
  }

  for (const t of tasks) {
    if (t.status !== 'COMPLETED') {
      blockers.push({
        code: 'TASK_INCOMPLETE',
        message: `Task ${t.repairType} is not marked COMPLETED yet.`,
        taskId: t.id,
      });
    }
  }

  let passedNonQc = 0;
  for (const req of nonQcRequired) {
    if (req.validationStatus === 'PASSED') {
      // Cross-check active evidence record and persisted reservations where applicable
      if (req.type === 'MATERIAL_ISSUE') {
        const task = tasks.find((t) => t.id === req.taskId);
        const taskIssued = reservations.filter(
          (r) => r.jobId === job.id && r.taskId === req.taskId && r.state === 'ISSUED',
        );
        const issuedMap = new Map<string, number>();
        for (const res of taskIssued) {
          issuedMap.set(res.sku, (issuedMap.get(res.sku) ?? 0) + res.qty);
        }
        const allMatched =
          task !== undefined &&
          task.requiredParts.every((p) => (issuedMap.get(p.sku) ?? 0) >= p.qty);
        if (!allMatched) {
          blockers.push({
            code: 'MATERIAL_ISSUE_MISSING',
            message: `Issued inventory reservation does not cover approved parts for ${req.label}.`,
            requirementId: req.id,
            taskId: req.taskId,
            requirementType: req.type,
          });
          continue;
        }
      } else if (!req.activeEvidenceId || !evidence.some((e) => e.id === req.activeEvidenceId && e.validationStatus === 'PASSED')) {
        blockers.push({
          code: 'EVIDENCE_RECORD_MISSING',
          message: `Passed evidence record missing for "${req.label}".`,
          requirementId: req.id,
          taskId: req.taskId,
          requirementType: req.type,
        });
        continue;
      }
      passedNonQc++;
    } else {
      blockers.push({
        code: 'REQUIREMENT_NOT_PASSED',
        message: `Mandatory requirement "${req.label}" (${req.type}) is ${req.validationStatus}.`,
        requirementId: req.id,
        taskId: req.taskId,
        requirementType: req.type,
      });
    }
  }

  for (const ib of integrityBlockers) {
    blockers.push(ib);
  }

  let qcSupervisorStatus: EvidenceProgressSummary['qcSupervisorStatus'] = 'PENDING';
  if (qcReqs.length > 0) {
    if (qcReqs.every((r) => r.validationStatus === 'PASSED')) {
      qcSupervisorStatus = 'PASSED';
    } else if (qcReqs.some((r) => r.validationStatus === 'FAILED')) {
      qcSupervisorStatus = 'FAILED';
    }
  }

  const integrityOk = integrityBlockers.length === 0;
  const readyForQcSubmission =
    job.approval?.decision === 'APPROVED' &&
    allTasksCompleted &&
    passedNonQc === nonQcRequired.length &&
    integrityOk &&
    blockers.length === 0;
  const readyForQcApproval = job.stage === 'QC_PENDING' && readyForQcSubmission;

  return {
    totalRequired: activeReqs.length,
    passedNonQc,
    totalNonQcRequired: nonQcRequired.length,
    qcSupervisorStatus,
    allTasksCompleted,
    readyForQcSubmission,
    readyForQcApproval,
    integrityOk,
    blockers,
  };
}

export function computeReleaseGateStatus(
  snap: StoreState,
  job: JobCard,
  integrityBlockers: ReleaseBlocker[] = [],
): ReleaseGateStatus {
  const tasks = snap.tasks.filter((t) => job.taskIds.includes(t.id));
  const approvedVer = job.approval?.decision === 'APPROVED' ? job.approval.estimateVersion : null;
  const requirements = snap.jobRequirements.filter(
    (r) => r.jobId === job.id && (approvedVer !== null ? r.estimateVersion === approvedVer : false),
  );
  const jobEvidence = snap.evidence.filter((e) => e.jobId === job.id);
  const reservations = snap.reservations.filter((r) => r.jobId === job.id);

  const evidenceProgress = computeEvidenceProgress(
    job,
    tasks,
    requirements,
    jobEvidence,
    reservations,
    integrityBlockers,
  );

  const invoice: Invoice | null =
    (job.invoiceId
      ? snap.invoices.find((i) => i.id === job.invoiceId && i.jobId === job.id)
      : snap.invoices.find((i) => i.jobId === job.id)) ?? null;
  const delivery: DeliveryRecord | null =
    snap.deliveries.find((d) => d.jobId === job.id) ?? null;
  const publishedCase: RepairCase | null =
    snap.repairCases.find((rc) => rc.sourceJobId === job.id) ?? null;
  const qcReview: QcReview | null =
    (job.qcReviewId
      ? snap.qcReviews.find((q) => q.id === job.qcReviewId && q.jobId === job.id)
      : null) ?? null;

  const blockers: ReleaseBlocker[] = [];

  const approvedEstimateValid = Boolean(
    job.approval?.decision === 'APPROVED' &&
      job.estimate !== null &&
      job.estimate.version === job.approval.estimateVersion &&
      job.estimateVersion === job.approval.estimateVersion,
  );
  if (!approvedEstimateValid) {
    blockers.push({
      code: 'NO_APPROVED_ESTIMATE',
      message: 'Current customer-approved estimate is missing or does not match active estimate version.',
    });
  }

  const allTasksCompleted =
    tasks.length > 0 &&
    approvedVer !== null &&
    tasks.every(
      (t) =>
        t.approvedEstimateVersion === approvedVer &&
        t.status === 'COMPLETED' &&
        t.actualWork.trim().length > 0,
    );
  if (!allTasksCompleted && !evidenceProgress.blockers.some((b) => b.code === 'TASK_INCOMPLETE')) {
    blockers.push({
      code: 'TASK_INCOMPLETE',
      message: 'All approved repair tasks must be marked COMPLETED with actual work notes.',
    });
  }

  const evidenceIntegrityValid = integrityBlockers.length === 0;
  const mandatoryEvidencePassed =
    evidenceProgress.totalNonQcRequired > 0
      ? evidenceProgress.passedNonQc === evidenceProgress.totalNonQcRequired &&
        evidenceIntegrityValid
      : approvedEstimateValid && evidenceIntegrityValid;

  for (const b of evidenceProgress.blockers) {
    if (!blockers.some((existing) => existing.code === b.code && existing.requirementId === b.requirementId)) {
      blockers.push(b);
    }
  }

  const noOutstandingRework =
    job.stage !== 'QC_REWORK' &&
    !requirements.some(
      (r) => r.validationStatus === 'FAILED' || r.validationStatus === 'REVIEW_REQUIRED',
    );
  if (!noOutstandingRework) {
    blockers.push({
      code: 'QC_REWORK_OUTSTANDING',
      message: 'Job has rejected or failed requirements requiring rework before release.',
    });
  }

  // Independent QC approval check matching current estimate version, full participation history & active evidence SHA-256 snapshot
  const qcConflicts = qcReview
    ? findQcIndependenceConflicts(snap, job, qcReview.reviewerId)
    : [];
  let qcApprovalValid = Boolean(
    qcReview &&
      qcReview.decision === 'APPROVED' &&
      qcReview.physicalInspectionConfirmed === true &&
      approvedVer !== null &&
      qcReview.estimateVersion === approvedVer &&
      qcConflicts.length === 0 &&
      evidenceProgress.qcSupervisorStatus === 'PASSED',
  );

  if (!qcApprovalValid) {
    blockers.push({
      code: 'QC_NOT_APPROVED',
      message:
        'Independent authorized QC approval with physical inspection confirmation is required for the current estimate.',
    });
  } else if (qcReview) {
    const nonQcReqs = requirements.filter((r) => r.required && r.type !== 'QC_SUPERVISOR');
    const hashMap = new Map(qcReview.evidenceSnapshotHashes.map((h) => [h.requirementId, h]));
    for (const reqItem of nonQcReqs) {
      const snapHash = hashMap.get(reqItem.id);
      const activeEv = reqItem.activeEvidenceId
        ? jobEvidence.find((e) => e.id === reqItem.activeEvidenceId)
        : null;
      if (
        !snapHash ||
        !activeEv ||
        snapHash.evidenceId !== activeEv.id ||
        snapHash.sha256 !== (activeEv.sha256 ?? null)
      ) {
        qcApprovalValid = false;
        blockers.push({
          code: 'QC_EVIDENCE_SNAPSHOT_STALE',
          message: `Active evidence for "${reqItem.label}" changed or differs from QC-approved SHA-256 snapshot.`,
          requirementId: reqItem.id,
          taskId: reqItem.taskId,
          requirementType: reqItem.type,
        });
      }
    }
  }

  const invoiceAndPaymentValid = Boolean(
    invoice &&
      approvedVer !== null &&
      job.estimate !== null &&
      invoice.estimateVersion === approvedVer &&
      invoice.totalPaise === job.estimate.totalPaise &&
      invoice.paymentStatus === 'PAID' &&
      invoice.paidAmountPaise === invoice.totalPaise,
  );
  if (!invoice) {
    blockers.push({
      code: 'MISSING_INVOICE',
      message: 'A finalized invoice matching the approved estimate must be generated before release.',
    });
  } else if (
    approvedVer === null ||
    !job.estimate ||
    invoice.estimateVersion !== approvedVer ||
    invoice.totalPaise !== job.estimate.totalPaise
  ) {
    blockers.push({
      code: 'INVOICE_ESTIMATE_MISMATCH',
      message: `Invoice v${invoice.estimateVersion} (${invoice.totalPaise} paise) does not match approved estimate.`,
    });
  } else if (invoice.paymentStatus !== 'PAID' || invoice.paidAmountPaise !== invoice.totalPaise) {
    blockers.push({
      code: 'PAYMENT_REQUIRED',
      message: `Manual demo payment of full invoice total (${invoice.totalPaise} paise) must be recorded before release.`,
    });
  }

  const alreadyDelivered =
    (job.stage === 'DELIVERED' || job.stage === 'CLOSED') && delivery !== null;
  const stagePaid = job.stage === 'PAID' || alreadyDelivered;
  if (!stagePaid) {
    blockers.push({
      code: 'STAGE_NOT_PAID',
      message: `Job stage must reach PAID before vehicle delivery release (current: ${job.stage}).`,
    });
  }

  const eligibleForRelease =
    stagePaid &&
    approvedEstimateValid &&
    allTasksCompleted &&
    mandatoryEvidencePassed &&
    evidenceIntegrityValid &&
    qcApprovalValid &&
    noOutstandingRework &&
    invoiceAndPaymentValid &&
    blockers.length === 0;

  return {
    jobId: job.id,
    jobDisplayNumber: job.displayNumber,
    stage: job.stage,
    eligibleForRelease,
    alreadyDelivered,
    blockers,
    checks: {
      stagePaid,
      approvedEstimateValid,
      allTasksCompleted,
      mandatoryEvidencePassed,
      evidenceIntegrityValid,
      qcApprovalValid,
      noOutstandingRework,
      invoiceAndPaymentValid,
    },
    invoice,
    delivery,
    publishedCase,
  };
}

export function computeNextAction(
  job: JobCard,
  tasks: RepairTask[],
  progress?: EvidenceProgressSummary,
  releaseStatus?: ReleaseGateStatus,
): NextActionDescriptor {
  switch (job.stage) {
    case 'JOB_CREATED':
      return {
        action: 'CREATE_ESTIMATE',
        label: 'Record Diagnosis & Create Estimate',
        allowedRoles: ['ADVISOR', 'MANAGER'],
        blockedReason: null,
      };
    case 'ESTIMATED':
      return {
        action: 'CUSTOMER_APPROVAL',
        label: 'Record Customer Approval or Decline',
        allowedRoles: ['ADVISOR', 'MANAGER'],
        blockedReason: null,
      };
    case 'APPROVED':
      return {
        action: 'ASSIGN_TECHNICIAN',
        label: 'Allocate Technician & Bay',
        allowedRoles: ['MANAGER', 'ADVISOR'],
        blockedReason: null,
      };
    case 'ASSIGNED': {
      const needsParts = tasks.some((t) => t.requiredParts.length > 0);
      return {
        action: 'ALLOCATE_PARTS',
        label: needsParts ? 'Reserve & Issue Required Parts' : 'Confirm No Parts Required',
        allowedRoles: needsParts ? ['PARTS'] : ['PARTS', 'MANAGER'],
        blockedReason: null,
      };
    }
    case 'PARTS_READY':
      return {
        action: 'START_REPAIR',
        label: 'Start Repair Work',
        allowedRoles: ['TECHNICIAN', 'MANAGER'],
        blockedReason: null,
      };
    case 'IN_REPAIR': {
      const allDone = tasks.length > 0 && tasks.every((t) => t.status === 'COMPLETED');
      if (!allDone) {
        return {
          action: 'COMPLETE_TASKS',
          label: 'Record Completed Repair Task Work',
          allowedRoles: ['TECHNICIAN', 'MANAGER'],
          blockedReason: null,
        };
      }
      if (progress && !progress.readyForQcSubmission) {
        return {
          action: 'UPLOAD_EVIDENCE',
          label: `Complete Repair Evidence (${progress.passedNonQc}/${progress.totalNonQcRequired} passed)`,
          allowedRoles: ['TECHNICIAN', 'PARTS', 'QC'],
          blockedReason: progress.blockers[0]?.message ?? 'Mandatory repair evidence pending.',
        };
      }
      return {
        action: 'SUBMIT_QC',
        label: 'Submit Work & Validated Evidence for QC',
        allowedRoles: ['TECHNICIAN', 'MANAGER'],
        blockedReason: null,
      };
    }
    case 'QC_REWORK':
      return {
        action: 'REWORK_EVIDENCE',
        label: 'Address QC Rejection & Re-Submit for QC',
        allowedRoles: ['TECHNICIAN', 'MANAGER', 'PARTS'],
        blockedReason: progress && !progress.readyForQcSubmission ? progress.blockers[0]?.message ?? null : null,
      };
    case 'QC_PENDING':
      return {
        action: 'QC_REVIEW',
        label: 'Independent QC Inspection & Approval',
        allowedRoles: ['QC'],
        blockedReason:
          progress && !progress.readyForQcApproval
            ? progress.blockers[0]?.message ?? 'Evidence verification incomplete'
            : null,
      };
    case 'QC_PASSED':
      return {
        action: 'CREATE_INVOICE',
        label: 'Generate Invoice from Approved Estimate',
        allowedRoles: ['BILLING', 'MANAGER'],
        blockedReason:
          progress && !progress.integrityOk
            ? progress.blockers[0]?.message ?? 'Evidence integrity check failed.'
            : null,
      };
    case 'BILLED':
      return {
        action: 'RECORD_PAYMENT',
        label: 'Record Manual Demo Payment',
        allowedRoles: ['BILLING', 'MANAGER'],
        blockedReason: null,
      };
    case 'PAID':
      return {
        action: 'RELEASE_VEHICLE',
        label: 'Verify Release Gate & Deliver Vehicle',
        allowedRoles: ['ADVISOR', 'BILLING', 'MANAGER'],
        blockedReason:
          releaseStatus && !releaseStatus.eligibleForRelease
            ? releaseStatus.blockers[0]?.message ?? 'Release gate checks incomplete.'
            : null,
      };
    case 'DELIVERED':
      return {
        action: 'RECORD_FEEDBACK',
        label: 'Delivered · Record Customer Follow-up & Feedback',
        allowedRoles: ['ADVISOR', 'MANAGER'],
        blockedReason: null,
      };
    case 'CLOSED':
      return {
        action: 'NONE',
        label: 'Job Closed (Read-Only)',
        allowedRoles: [],
        blockedReason: 'Closed job is read-only. Create a new job for further service.',
      };
    case 'CANCELLED':
      return {
        action: 'NONE',
        label: 'Job Cancelled',
        allowedRoles: [],
        blockedReason: 'Cancelled job is read-only.',
      };
    default:
      return {
        action: 'NONE',
        label: `Stage ${job.stage}`,
        allowedRoles: [],
        blockedReason: null,
      };
  }
}

export function buildJobListItem(snap: StoreState, job: JobCard): JobListItem {
  const customer = snap.customers.find((c) => c.id === job.customerId);
  const vehicle = snap.vehicles.find((v) => v.id === job.vehicleId);
  const tech = job.assignedTechnicianId
    ? snap.users.find((u) => u.id === job.assignedTechnicianId)
    : undefined;

  return {
    id: job.id,
    displayNumber: job.displayNumber,
    bookingId: job.bookingId,
    branchId: job.branchId,
    customerId: job.customerId,
    customerName: customer?.name ?? 'Unknown Customer',
    vehicleId: job.vehicleId,
    vehicleRegistration: vehicle?.registration ?? '—',
    vehicleSummary: vehicle
      ? `${vehicle.year} ${vehicle.make} ${vehicle.model} · ${vehicle.engineVariant}`
      : 'Unknown Vehicle',
    serviceType: job.serviceType,
    complaint: job.complaint,
    stage: job.stage,
    estimateVersion: job.estimateVersion,
    estimateTotalPaise: job.estimate?.totalPaise ?? 0,
    assignedTechnicianId: job.assignedTechnicianId,
    assignedTechnicianName: tech?.displayName ?? null,
    bay: job.bay,
    partsMode: job.partsMode,
    revision: job.revision,
    demo: job.demo,
    updatedAt: job.updatedAt,
  };
}

export function buildJobDetail(
  snap: StoreState,
  job: JobCard,
  integrityBlockers: ReleaseBlocker[] = [],
): JobDetailResponse {
  const customer = snap.customers.find((c) => c.id === job.customerId);
  const vehicle = snap.vehicles.find((v) => v.id === job.vehicleId);
  const booking = snap.bookings.find((b) => b.id === job.bookingId);
  if (!customer || !vehicle || !booking) {
    throw new HttpError(500, 'INTEGRITY_ERROR', 'Connected customer, vehicle, or booking missing for job');
  }

  const tasks = snap.tasks.filter((t) => job.taskIds.includes(t.id));
  const reservations = snap.reservations.filter((r) => r.jobId === job.id);
  const requirements = snap.jobRequirements.filter(
    (req) =>
      req.jobId === job.id &&
      (job.approval?.decision === 'APPROVED'
        ? req.estimateVersion === job.approval.estimateVersion
        : false),
  );
  const evidence = snap.evidence
    .filter((ev) => ev.jobId === job.id)
    .slice()
    .reverse();
  const qcReviews = snap.qcReviews
    .filter((q) => q.jobId === job.id)
    .slice()
    .reverse();
  const branchTechnicians = snap.users
    .filter(
      (u) => u.active && u.role === 'TECHNICIAN' && u.allowedBranchIds.includes(job.branchId),
    )
    .map(toPublicUser);
  const auditLogs = snap.auditLogs
    .filter((a) => a.jobId === job.id)
    .slice()
    .reverse();

  const jobEvidence = snap.evidence.filter((e) => e.jobId === job.id);
  const evidenceProgress = computeEvidenceProgress(
    job,
    tasks,
    requirements,
    jobEvidence,
    reservations,
    integrityBlockers,
  );

  const releaseStatus = computeReleaseGateStatus(snap, job, integrityBlockers);
  const feedback = snap.feedback
    .filter((f) => f.jobId === job.id)
    .slice()
    .reverse();

  const priorVehicleJobs: PriorVehicleJobSummary[] = snap.jobs
    .filter(
      (j) =>
        j.id !== job.id &&
        j.vehicleId === job.vehicleId &&
        ['DELIVERED', 'CLOSED'].includes(j.stage),
    )
    .map((j) => {
      const rc = snap.repairCases.find((c) => c.sourceJobId === j.id);
      const b = snap.bookings.find((bk) => bk.id === j.bookingId);
      return {
        id: j.id,
        displayNumber: j.displayNumber,
        serviceType: j.serviceType ?? b?.serviceType ?? null,
        complaint: j.complaint,
        stage: j.stage,
        odometerKm: b?.inspection?.odometerKm ?? j.intakeOdometerKm ?? null,
        actualCause: j.actualCause,
        repairSummary: j.repairSummary,
        deliveredAt: j.deliveredAt,
        publishedCaseId: rc?.id ?? null,
        publishedCaseQualityStatus: rc?.qualityStatus ?? null,
        publishedCaseRepeatFlagged: rc?.repeatComplaint ?? false,
      };
    })
    .reverse();

  const vehicleHistory = buildVehicleHistory(snap, job.vehicleId, job.id);
  const workLogs = snap.workLogs
    .filter((w) => w.jobId === job.id)
    .slice()
    .reverse();

  const pinnedSnap = getPinnedSnapshotForRecord(snap, job);
  const applicableServicePackages = resolveApplicableServicePackages(
    pinnedSnap,
    job.branchId,
    job.serviceType ?? booking.serviceType,
    vehicle,
  );

  return {
    job,
    customer,
    vehicle,
    booking,
    tasks,
    reservations,
    requirements,
    evidence,
    qcReviews,
    evidenceProgress,
    invoice: releaseStatus.invoice,
    delivery: releaseStatus.delivery,
    feedback,
    publishedCase: releaseStatus.publishedCase,
    releaseStatus,
    priorVehicleJobs,
    vehicleHistory,
    workLogs,
    branchTechnicians,
    auditLogs,
    nextAction: computeNextAction(job, tasks, evidenceProgress, releaseStatus),
    applicableServicePackages,
  };
}

export function releaseIssuedReservationsForJob(
  draft: StoreState,
  jobId: string,
  now: string,
): number {
  let releasedCount = 0;
  for (const res of draft.reservations) {
    if (res.jobId === jobId && res.state === 'ISSUED') {
      const inv = draft.inventory.find(
        (i) => i.branchId === res.branchId && i.sku === res.sku,
      );
      if (inv) {
        inv.availableQty += res.qty;
        inv.reservedQty = Math.max(0, inv.reservedQty - res.qty);
      }
      res.state = 'RELEASED';
      res.releasedAt = now;
      releasedCount++;
    }
  }
  return releasedCount;
}

export function evaluateMaterialIssueRequirement(
  draft: StoreState,
  job: JobCard,
  task: RepairTask,
  req: JobRequirementSnapshot,
  actor: PublicUser,
  now: string,
): EvidenceRecord {
  const issuedForTask = draft.reservations.filter(
    (r) => r.jobId === job.id && r.taskId === task.id && r.state === 'ISSUED',
  );
  const issuedMap = new Map<string, number>();
  for (const r of issuedForTask) {
    issuedMap.set(r.sku, (issuedMap.get(r.sku) ?? 0) + r.qty);
  }

  const matchedSkus: string[] = [];
  const missing: string[] = [];
  for (const part of task.requiredParts) {
    const qtyIssued = issuedMap.get(part.sku) ?? 0;
    if (qtyIssued >= part.qty) {
      matchedSkus.push(part.sku);
    } else {
      missing.push(`${part.sku} (needed ${part.qty}, issued ${qtyIssued})`);
    }
  }

  const passed = task.requiredParts.length > 0 && missing.length === 0;
  const priorCount = draft.evidence.filter((e) => e.requirementId === req.id).length;

  const ev: EvidenceRecord = {
    id: crypto.randomUUID(),
    requirementId: req.id,
    jobId: job.id,
    taskId: task.id,
    estimateVersion: req.estimateVersion,
    requirementType: req.type,
    version: priorCount + 1,
    storedFilename: null,
    originalFilename: null,
    sha256: null,
    detectedMime: null,
    byteSize: 0,
    extractedText: null,
    confidence: null,
    decodedValue: matchedSkus.join(', ') || null,
    matchedSkus,
    metrics: null,
    validationStatus: passed ? 'PASSED' : 'FAILED',
    reason: passed
      ? `Matched persisted ISSUED inventory reservations: ${task.requiredParts.map((p) => `${p.sku} x${p.qty}`).join(', ')}. Stock transaction only; not vehicle fitment proof.`
      : `Inventory issue mismatch for task ${task.repairType}: ${missing.join('; ') || 'no parts required'}.`,
    uploadedBy: actor.id,
    uploadedByRole: actor.role,
    uploadedAt: now,
    syntheticFixture: false,
  };

  draft.evidence.push(ev);
  req.validationStatus = ev.validationStatus;
  req.activeEvidenceId = ev.id;
  return ev;
}

export function recordTechnicianConfirmationForTask(
  draft: StoreState,
  job: JobCard,
  task: RepairTask,
  actor: PublicUser,
  now: string,
): EvidenceRecord[] {
  const created: EvidenceRecord[] = [];
  const techReqs = draft.jobRequirements.filter(
    (r) =>
      r.jobId === job.id &&
      r.taskId === task.id &&
      r.estimateVersion === task.approvedEstimateVersion &&
      r.type === 'TECHNICIAN_CONFIRMATION',
  );

  for (const req of techReqs) {
    const priorCount = draft.evidence.filter((e) => e.requirementId === req.id).length;
    const ev: EvidenceRecord = {
      id: crypto.randomUUID(),
      requirementId: req.id,
      jobId: job.id,
      taskId: task.id,
      estimateVersion: req.estimateVersion,
      requirementType: req.type,
      version: priorCount + 1,
      storedFilename: null,
      originalFilename: null,
      sha256: null,
      detectedMime: null,
      byteSize: 0,
      extractedText: task.actualWork,
      confidence: null,
      decodedValue: null,
      matchedSkus: [],
      metrics: null,
      validationStatus: 'PASSED',
      reason: `Assigned technician ${actor.displayName} confirmed completed work for ${task.repairType}.`,
      uploadedBy: actor.id,
      uploadedByRole: actor.role,
      uploadedAt: now,
      syntheticFixture: false,
    };
    draft.evidence.push(ev);
    req.validationStatus = 'PASSED';
    req.activeEvidenceId = ev.id;
    created.push(ev);
  }
  return created;
}

export function createEstimateSnapshot(
  draft: StoreState,
  job: JobCard,
  actor: PublicUser,
  input: {
    notes: string;
    appliedPackageIds?: string[];
    items: Array<{
      repairType: string;
      description: string;
      labourPaise: number;
      estimatedDurationMinutes?: number;
      noPartsRequired: boolean;
      parts: Array<{ sku: string; qty: number; unitPricePaise: number }>;
    }>;
  },
): EstimateSnapshot {
  const estimateItems: EstimateItem[] = [];
  let labourTotalPaise = 0;
  let partsTotalPaise = 0;
  let totalDurationMinutes = 0;
  let hasDuration = false;

  for (const rawItem of input.items) {
    const template = draft.evidenceTemplates.find((t) => t.repairType === rawItem.repairType);
    if (!template) {
      throw new HttpError(
        422,
        'UNSUPPORTED_REPAIR_TYPE',
        `Unsupported repair type: ${rawItem.repairType}. Choose a governed repair template.`,
        { repairType: rawItem.repairType },
      );
    }

    if (rawItem.noPartsRequired && rawItem.parts.length > 0) {
      throw new HttpError(
        422,
        'INVALID_PARTS_CONFIG',
        'Cannot mark noPartsRequired when replacement parts are included on the same task.',
      );
    }

    const parts: EstimatePartLine[] = [];
    let itemPartsTotal = 0;
    for (const p of rawItem.parts) {
      const invExists = draft.inventory.some(
        (i) => i.branchId === job.branchId && i.sku === p.sku,
      );
      if (!invExists) {
        throw new HttpError(
          422,
          'UNKNOWN_SKU',
          `Demo SKU ${p.sku} does not exist in branch ${job.branchId} inventory.`,
          { sku: p.sku, branchId: job.branchId },
        );
      }
      const lineTotalPaise = p.qty * p.unitPricePaise;
      parts.push({
        sku: p.sku,
        qty: p.qty,
        unitPricePaise: p.unitPricePaise,
        lineTotalPaise,
      });
      itemPartsTotal += lineTotalPaise;
    }

    const lineTotalPaise = rawItem.labourPaise + itemPartsTotal;
    labourTotalPaise += rawItem.labourPaise;
    partsTotalPaise += itemPartsTotal;
    if (typeof rawItem.estimatedDurationMinutes === 'number') {
      totalDurationMinutes += rawItem.estimatedDurationMinutes;
      hasDuration = true;
    }

    estimateItems.push({
      id: crypto.randomUUID(),
      repairType: rawItem.repairType,
      description: rawItem.description,
      labourPaise: rawItem.labourPaise,
      parts,
      noPartsRequired: rawItem.noPartsRequired || parts.length === 0,
      lineTotalPaise,
      ...(typeof rawItem.estimatedDurationMinutes === 'number'
        ? { estimatedDurationMinutes: rawItem.estimatedDurationMinutes }
        : {}),
    });
  }

  const nextVersion = job.estimateVersion + 1;
  return {
    version: nextVersion,
    items: estimateItems,
    labourTotalPaise,
    partsTotalPaise,
    totalPaise: labourTotalPaise + partsTotalPaise,
    ...(hasDuration ? { totalEstimatedDurationMinutes: totalDurationMinutes } : {}),
    notes: input.notes,
    ...(input.appliedPackageIds && input.appliedPackageIds.length > 0
      ? { appliedPackageIds: input.appliedPackageIds }
      : {}),
    createdAt: new Date().toISOString(),
    createdBy: actor.id,
  };
}

export function snapshotTasksAndRequirementsForApproval(
  draft: StoreState,
  job: JobCard,
  estimate: EstimateSnapshot,
  pinning?: {
    manifestId: string;
    pinnedAt: string;
    snapshot?: WorkshopSetupRuntimeSnapshot | null;
    appliedPackageIds?: string[];
  },
): {
  tasks: RepairTask[];
  requirements: JobRequirementSnapshot[];
  taskPolicies: Array<{
    taskId: string;
    repairType: string;
    templateVersion: number;
    templateSha256: string;
    conditionalPartsApplied: boolean;
    requirementKeys: string[];
    additionalRequirementKeys?: string[];
  }>;
} {
  const newTasks: RepairTask[] = [];
  const newRequirements: JobRequirementSnapshot[] = [];
  const taskPolicies: Array<{
    taskId: string;
    repairType: string;
    templateVersion: number;
    templateSha256: string;
    conditionalPartsApplied: boolean;
    requirementKeys: string[];
    additionalRequirementKeys?: string[];
  }> = [];

  for (const item of estimate.items) {
    const matchingTemplates = draft.evidenceTemplates
      .filter((t) => t.repairType === item.repairType)
      .sort((a, b) => b.version - a.version);
    const tpl = matchingTemplates[0];
    if (!tpl) {
      throw new HttpError(
        422,
        'UNSUPPORTED_REPAIR_TYPE',
        `Missing evidence template for ${item.repairType}`,
      );
    }

    const taskId = crypto.randomUUID();
    const requiredParts = item.parts.map((p) => ({ sku: p.sku, qty: p.qty }));
    const requiredPartSku = requiredParts.map((p) => p.sku);

    // Snapshot template requirements; reuse requirementKeys without duplication
    const seenKeys = new Set<string>();
    const reqList = [...tpl.requirements];

    // Conditional part rule from evidence_templates.json:
    // Whenever an approved task includes replacement SKUs, require MATERIAL_ISSUE and PART_CODE
    // (unless the template explicitly defines consumable material only, i.e., ENGINE_OIL_REPLACEMENT).
    const conditionalPartsApplied =
      requiredParts.length > 0 && tpl.repairType !== 'ENGINE_OIL_REPLACEMENT';
    if (conditionalPartsApplied) {
      for (const condReq of draft.conditionalPartRequirements) {
        if (!reqList.some((r) => r.requirementKey === condReq.requirementKey)) {
          reqList.push(condReq);
        }
      }
    }

    for (const r of reqList) {
      if (seenKeys.has(r.requirementKey)) continue;
      seenKeys.add(r.requirementKey);
      newRequirements.push({
        id: crypto.randomUUID(),
        jobId: job.id,
        taskId,
        requirementKey: r.requirementKey,
        type: r.type,
        label: r.label,
        allowedRoles: [...r.allowedRoles] as UserRole[],
        templateVersion: tpl.version,
        estimateVersion: estimate.version,
        required: r.required,
        validationStatus: 'PENDING',
        activeEvidenceId: null,
      });
    }

    const taskConfigSnapshot =
      pinning && pinning.snapshot
        ? resolveTaskConfigSnapshotForRepairType({
            snapshot: pinning.snapshot,
            manifestId: pinning.manifestId,
            approvedEstimateVersion: estimate.version,
            repairType: item.repairType,
            appliedPackageIds: pinning.appliedPackageIds ?? estimate.appliedPackageIds ?? job.appliedPackageIds,
            pinnedAt: pinning.pinnedAt,
          })
        : undefined;

    const additionalRequirementKeys: string[] = [];
    if (taskConfigSnapshot) {
      for (const addRule of taskConfigSnapshot.additionalEvidenceRules) {
        if (!addRule.active) continue;
        if (seenKeys.has(addRule.requirementKey)) continue;
        seenKeys.add(addRule.requirementKey);
        additionalRequirementKeys.push(addRule.requirementKey);
        const sourcePkg = (pinning?.snapshot?.servicePackages ?? []).find(
          (p) =>
            taskConfigSnapshot.appliedPackageIds?.includes(p.id) &&
            p.additionalEvidenceRules.some(
              (pr) => pr.requirementKey.toUpperCase() === addRule.requirementKey.toUpperCase(),
            ),
        );
        newRequirements.push({
          id: crypto.randomUUID(),
          jobId: job.id,
          taskId,
          requirementKey: addRule.requirementKey,
          type: addRule.type,
          label: addRule.label,
          allowedRoles:
            addRule.type === 'TECHNICIAN_CONFIRMATION'
              ? ['TECHNICIAN']
              : ['TECHNICIAN', 'MANAGER'],
          templateVersion: tpl.version,
          estimateVersion: estimate.version,
          required: addRule.required,
          validationStatus: 'PENDING',
          activeEvidenceId: null,
          isAdditionalPolicy: true,
          policySourceLabel: sourcePkg?.name ?? 'Workshop Task Policy',
          ...(sourcePkg ? { packageId: sourcePkg.id } : {}),
          customerDisplayAllowed: Boolean(addRule.customerDisplayAllowed ?? false),
        });
      }
    }

    const templateCanonical = {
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
    const templateSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(templateCanonical))
      .digest('hex');
    const requirementKeys = Array.from(seenKeys);

    taskPolicies.push({
      taskId,
      repairType: item.repairType,
      templateVersion: tpl.version,
      templateSha256,
      conditionalPartsApplied,
      requirementKeys,
      ...(additionalRequirementKeys.length > 0 ? { additionalRequirementKeys } : {}),
    });

    const taskExtensionPoints: WorkshopExtensionPointId[] = ['task.evidence_policy'];
    if (taskConfigSnapshot?.taskFields.length) {
      taskExtensionPoints.push('task.diagnostic_fields');
    }
    if (taskConfigSnapshot?.taskChecklistItems.length) {
      taskExtensionPoints.push('task.repair_checklist');
    }

    const task: RepairTask = {
      id: taskId,
      jobId: job.id,
      repairType: item.repairType,
      description: item.description,
      requiredPartSku,
      requiredParts,
      status: 'PENDING',
      actualWork: '',
      completedAt: null,
      completedBy: null,
      templateVersion: tpl.version,
      approvedEstimateVersion: estimate.version,
      ...(taskConfigSnapshot ? { taskConfigSnapshot } : {}),
      ...(taskConfigSnapshot?.appliedPackageIds?.length
        ? { appliedPackageIds: taskConfigSnapshot.appliedPackageIds }
        : {}),
      ...(pinning
        ? {
            taskConfigRef: {
              manifestId: pinning.manifestId,
              approvedEstimateVersion: estimate.version,
              repairType: item.repairType,
              extensionPointId: 'task.evidence_policy',
              templateVersion: tpl.version,
              templateSha256,
              conditionalPartsApplied,
              requirementKeys,
              pinnedAt: pinning.pinnedAt,
              taskExtensionPoints,
              ...(taskConfigSnapshot?.appliedPackageIds?.length
                ? { packageIds: taskConfigSnapshot.appliedPackageIds }
                : {}),
              ...(taskConfigSnapshot?.taskFields.length
                ? { taskFieldIds: taskConfigSnapshot.taskFields.map((f) => f.fieldId ?? f.id) }
                : {}),
              ...(taskConfigSnapshot?.taskChecklistItems.length
                ? { taskChecklistItemIds: taskConfigSnapshot.taskChecklistItems.map((c) => c.id) }
                : {}),
              ...(additionalRequirementKeys.length > 0 ? { additionalRequirementKeys } : {}),
            },
          }
        : {}),
    };
    newTasks.push(task);
  }

  return { tasks: newTasks, requirements: newRequirements, taskPolicies };
}
