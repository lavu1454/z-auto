import type {
  AuditLogEntry,
  AuthProviderStatus,
  BackupBundle,
  BackupRestoreSummary,
  BackupStatusSummary,
  Booking,
  Branch,
  BranchTransferLog,
  Company,
  CompanyMembership,
  CompanyOverviewResponse,
  CompanyMemberSummary,
  Customer,
  DashboardSummaryResponse,
  MembershipStatus,
  PublicInvitationSummary,
  UserCompanySummary,
  UserRole,
  DeliveryRecord,
  DemoAccountsResponse,
  DiagnosticTestRecord,
  EvidenceRecord,
  EvidenceTemplate,
  EvidenceTemplateRequirement,
  FeedbackRecord,
  HandoverChecklistItem,
  HealthResponse,
  IntakeAttachment,
  IntakeChecklistItem,
  InventoryItem,
  InventoryReservation,
  Invoice,
  JobCard,
  JobDetailResponse,
  JobListItem,
  JobRequirementSnapshot,
  PartConsumedEntry,
  PaymentMethod,
  PublicUser,
  QcTaskCheck,
  RecurringComplaintStatus,
  ReleaseGateStatus,
  RepairCase,
  RepairCaseListResponse,
  RepairCasesIndexResponse,
  RepairCasesIndexStatus,
  RepairPassportResponse,
  RuntimeProbeResult,
  SeedMeta,
  SimilarCasesSearchResponse,
  Vehicle,
  VehicleServiceHistoryResponse,
  WorkLogEntry,
  BlankFormImportCapabilities,
  BlankFormImportResult,
  VerifiedFormCatalogEntry,
  WorkshopAdditionalEvidenceRule,
  WorkshopBackendChoiceEntity,
  WorkshopChecklistItemDef,
  WorkshopChoiceSourceType,
  WorkshopCustomChecklistValueInput,
  WorkshopCustomFieldDef,
  WorkshopCustomFieldValueInput,
  WorkshopDropdownMasterItem,
  WorkshopDropdownMasterSeries,
  WorkshopDropdownMasterVersion,
  WorkshopExtensionPointContract,
  WorkshopExtensionPointId,
  WorkshopFieldOption,
  WorkshopImportProvenance,
  WorkshopServicePackage,
  WorkshopServicePreset,
  WorkshopSetupChangeSummary,
  WorkshopSetupEffectiveResponse,
  WorkshopSetupListResponse,
  WorkshopSetupMergeMode,
  WorkshopSetupScopeType,
  WorkshopSetupSeries,
  WorkshopSetupVersion,
  ReportAmendmentRecord,
  ReportDesignerOverviewResponse,
  ResolvedReportBranding,
  WorkshopBrandingAsset,
  WorkshopBrandingContent,
  WorkshopBrandingSeries,
  WorkshopBrandingVersion,
  WorkshopReportTemplateContent,
  WorkshopReportTemplateSeries,
  WorkshopReportTemplateVersion,
} from '../shared/types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details: unknown;

  constructor(status: number, code: string, message: string, details: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Ephemeral in-memory fallback token used ONLY when a browser inside a cross-site iframe
// blocks HttpOnly cookies; never persisted to localStorage or sessionStorage.
let memorySessionToken: string | null = null;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  if (init?.body && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (memorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await response.text();
  let data: Record<string, unknown> | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
    const message =
      typeof data?.message === 'string'
        ? data.message
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, code, message, data?.details ?? null);
  }

  return (data ?? {}) as T;
}

async function requestBlob(url: string): Promise<{ blob: Blob; filename: string | null }> {
  const headers = new Headers();
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  const response = await fetch(url, {
    headers,
    credentials: 'include',
  });
  if (!response.ok) {
    const text = await response.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      data = null;
    }
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
    const message =
      typeof data?.message === 'string'
        ? data.message
        : `Binary request failed with status ${response.status}`;
    throw new ApiError(response.status, code, message, data?.details ?? null);
  }
  const disp = response.headers.get('Content-Disposition');
  const match = disp?.match(/filename="([^"]+)"/i);
  return {
    blob: await response.blob(),
    filename: match ? match[1] : null,
  };
}

async function verifySessionPersistence(issuedToken?: string): Promise<void> {
  memorySessionToken = null;
  try {
    await requestJson<{ user: PublicUser; branches: Branch[] }>('/api/auth/me');
    return;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && issuedToken) {
      memorySessionToken = issuedToken;
      await requestJson<{ user: PublicUser; branches: Branch[] }>('/api/auth/me');
      return;
    }
    throw err;
  }
}

export const api = {
  getHealth: () => requestJson<HealthResponse>('/api/health'),
  getDemoAccounts: () => requestJson<DemoAccountsResponse>('/api/auth/demo-accounts'),
  getSession: () =>
    requestJson<{
      authenticated: boolean;
      user: PublicUser | null;
      branches: Branch[];
      memberships: UserCompanySummary[];
      authStatus: AuthProviderStatus;
    }>('/api/auth/session'),
  getMe: () => requestJson<{ user: PublicUser; branches: Branch[] }>('/api/auth/me'),
  login: async (username: string, password: string) => {
    memorySessionToken = null;
    const res = await requestJson<{
      user: PublicUser;
      expiresAt: string;
      sessionToken?: string;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    await verifySessionPersistence(res.sessionToken);
    return { user: res.user, expiresAt: res.expiresAt };
  },
  demoLogin: async (username: string) => {
    memorySessionToken = null;
    const res = await requestJson<{
      user: PublicUser;
      expiresAt: string;
      sessionToken?: string;
    }>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ username }),
    });
    await verifySessionPersistence(res.sessionToken);
    return { user: res.user, expiresAt: res.expiresAt };
  },
  logout: async () => {
    try {
      return await requestJson<{ ok: boolean }>('/api/auth/logout', {
        method: 'POST',
      });
    } finally {
      memorySessionToken = null;
    }
  },
  getDashboard: (branchId?: string) => {
    const qs = branchId && branchId !== 'ALL' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return requestJson<DashboardSummaryResponse>(`/api/dashboard${qs}`);
  },
  getAudit: (branchId?: string) => {
    const qs = branchId && branchId !== 'ALL' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return requestJson<{ logs: AuditLogEntry[] }>(`/api/audit${qs}`);
  },
  getTemplates: () =>
    requestJson<{
      templates: EvidenceTemplate[];
      conditionalPartRequirements: EvidenceTemplateRequirement[];
    }>('/api/templates'),
  getInventory: () =>
    requestJson<{ items: InventoryItem[]; reservations: InventoryReservation[] }>('/api/inventory'),
  getRepairCasesPreview: () =>
    requestJson<{
      total: number;
      eligible: number;
      indexed: number;
      status: RepairCasesIndexStatus;
      cases: RepairCase[];
    }>('/api/repair-cases'),
  getRepairCases: (params?: {
    branchId?: string;
    eligibleOnly?: boolean;
    excludedOnly?: boolean;
    q?: string;
  }) => {
    const sp = new URLSearchParams();
    if (params?.branchId && params.branchId !== 'ALL') sp.set('branchId', params.branchId);
    if (params?.eligibleOnly) sp.set('eligibleOnly', 'true');
    if (params?.excludedOnly) sp.set('excludedOnly', 'true');
    if (params?.q) sp.set('q', params.q);
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return requestJson<RepairCaseListResponse>(`/api/repair-cases${qs}`);
  },
  getRepairCaseDetail: (id: string) =>
    requestJson<{ repairCase: RepairCase }>(`/api/repair-cases/${encodeURIComponent(id)}`),
  indexPendingRepairCases: (payload?: { batchSize?: number; forceReindex?: boolean }) =>
    requestJson<RepairCasesIndexResponse>('/api/repair-cases/index-pending', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  flagRepeatRepairCase: (id: string, payload: { reason: string; linkedJobId?: string }) =>
    requestJson<{ repairCase: RepairCase; status: RepairCasesIndexStatus }>(
      `/api/repair-cases/${encodeURIComponent(id)}/flag-repeat`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  // Customers & Vehicles
  getCustomers: (branchId?: string) => {
    const qs = branchId && branchId !== 'ALL' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return requestJson<{ customers: Customer[] }>(`/api/customers${qs}`);
  },
  createCustomer: (payload: { name: string; contact: string; branchId: string }) =>
    requestJson<{ customer: Customer }>('/api/customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCustomer: (id: string, payload: { name?: string; contact?: string }) =>
    requestJson<{ customer: Customer }>(`/api/customers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getVehicles: (branchId?: string) => {
    const qs = branchId && branchId !== 'ALL' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return requestJson<{ vehicles: Vehicle[] }>(`/api/vehicles${qs}`);
  },
  createVehicle: (payload: {
    customerId: string;
    branchId: string;
    registration: string;
    make: string;
    model: string;
    year: number;
    engineVariant: string;
    fuel: string;
  }) =>
    requestJson<{ vehicle: Vehicle }>('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateVehicle: (
    id: string,
    payload: {
      registration?: string;
      make?: string;
      model?: string;
      year?: number;
      engineVariant?: string;
      fuel?: string;
    },
  ) =>
    requestJson<{ vehicle: Vehicle }>(`/api/vehicles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getVehicleHistory: (id: string) =>
    requestJson<VehicleServiceHistoryResponse>(
      `/api/vehicles/${encodeURIComponent(id)}/history`,
    ),

  // Bookings & Check-in / Inspection / Job Card creation
  getBookings: (branchId?: string) => {
    const qs = branchId && branchId !== 'ALL' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return requestJson<{ bookings: Booking[] }>(`/api/bookings${qs}`);
  },
  createBooking: (payload: {
    customerId: string;
    vehicleId: string;
    branchId: string;
    serviceType?: string;
    appointmentAt?: string;
    preferredDeliveryAt?: string | null;
    complaint: string;
    complaintDetails?: string;
    symptomDuration?: string;
    walkIn: boolean;
    repeatOfJobId?: string;
  }) =>
    requestJson<{ booking: Booking }>('/api/bookings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBooking: (
    id: string,
    payload: {
      serviceType?: string;
      appointmentAt?: string;
      preferredDeliveryAt?: string | null;
      complaint?: string;
      complaintDetails?: string;
      symptomDuration?: string;
    },
  ) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  checkInBooking: (id: string) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${encodeURIComponent(id)}/check-in`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  inspectBooking: (
    id: string,
    payload: {
      odometerKm: number;
      fuelLevel: string;
      notes: string;
      existingCondition?: string;
      damageNotes?: string;
      checklist?: IntakeChecklistItem[];
      expectedSetupVersionId?: string | null;
      customFieldValues?: WorkshopCustomFieldValueInput[];
      customChecklistValues?: WorkshopCustomChecklistValueInput[];
    },
  ) =>
    requestJson<{ booking: Booking }>(`/api/bookings/${encodeURIComponent(id)}/inspect`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadBookingAttachment: (bookingId: string, file: File | Blob, caption?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (caption?.trim()) {
      form.append('caption', caption.trim());
    }
    return requestJson<{ booking: Booking; attachment: IntakeAttachment }>(
      `/api/bookings/${encodeURIComponent(bookingId)}/attachments`,
      {
        method: 'POST',
        body: form,
      },
    );
  },
  fetchBookingAttachmentBlob: (bookingId: string, attId: string) =>
    requestBlob(
      `/api/bookings/${encodeURIComponent(bookingId)}/attachments/${encodeURIComponent(attId)}/file`,
    ),
  createJobCardFromBooking: (id: string) =>
    requestJson<{ booking: Booking; job: JobCard }>(
      `/api/bookings/${encodeURIComponent(id)}/job-card`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),

  // Job Cards & Connected Workflow
  getJobs: (params?: { branchId?: string; stage?: string; q?: string }) => {
    const sp = new URLSearchParams();
    if (params?.branchId && params.branchId !== 'ALL') sp.set('branchId', params.branchId);
    if (params?.stage && params.stage !== 'ALL') sp.set('stage', params.stage);
    if (params?.q) sp.set('q', params.q);
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return requestJson<{ jobs: JobListItem[] }>(`/api/jobs${qs}`);
  },
  getJobDetail: (id: string) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}`),
  patchJob: (
    id: string,
    payload: {
      expectedRevision: number;
      serviceType?: string;
      complaint?: string;
      complaintDetails?: string;
      symptomDuration?: string;
      dtc?: string[];
      structuredSymptoms?: string[];
      affectedSystem?: string;
      symptomConditions?: string;
      diagnosticTests?: Array<
        Pick<
          DiagnosticTestRecord,
          'testName' | 'observedResult' | 'measuredValue' | 'unit' | 'notes'
        > & { id?: string }
      >;
      ruledOutCauses?: string[];
      diagnosis?: string;
      actualCause?: string;
      repairSummary?: string;
      expectedSetupVersionId?: string | null;
      customDiagnosticValues?: WorkshopCustomFieldValueInput[];
    },
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  createOrReviseEstimate: (
    id: string,
    payload: {
      expectedRevision: number;
      diagnosis?: string;
      dtc?: string[];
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
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/estimate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveOrDeclineJob: (
    id: string,
    payload: {
      expectedRevision: number;
      decision: 'APPROVED' | 'DECLINED';
      customerName: string;
      note: string;
    },
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  assignJob: (
    id: string,
    payload: { expectedRevision: number; assignedTechnicianId: string; bay: string },
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  allocateParts: (
    id: string,
    payload: { expectedRevision: number; noPartsRequired: boolean },
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/allocate-parts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  startRepair: (id: string, payload: { expectedRevision: number }) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/start`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addWorkLog: (
    id: string,
    payload: {
      expectedRevision?: number;
      taskId?: string | null;
      action?:
        | 'TASK_STARTED'
        | 'TASK_PROGRESS_LOG'
        | 'INSPECTION_FINDING'
        | 'PARTS_CONSUMPTION_LOG'
        | 'REWORK_ACTION'
        | 'GENERAL_WORK_NOTE';
      note: string;
      partsConsumed?: PartConsumedEntry[];
      linkedEvidenceIds?: string[];
    },
  ) =>
    requestJson<JobDetailResponse & { workLogEntry: WorkLogEntry }>(
      `/api/jobs/${encodeURIComponent(id)}/work-logs`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  completeTask: (
    id: string,
    payload: {
      expectedRevision: number;
      taskId: string;
      actualWork: string;
      partsConsumed?: PartConsumedEntry[];
      linkedEvidenceIds?: string[];
      actualCause?: string;
      repairSummary?: string;
      customTaskValues?: WorkshopCustomFieldValueInput[];
      taskChecklistValues?: WorkshopCustomChecklistValueInput[];
    },
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/complete-task`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cancelJob: (id: string, payload: { expectedRevision: number; reason: string }) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  findSimilarCases: (
    id: string,
    payload?: { expectedRevision?: number; threshold?: number; maxResults?: number },
  ) =>
    requestJson<SimilarCasesSearchResponse>(`/api/jobs/${encodeURIComponent(id)}/similar-cases`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  // Phase 4: Digital Repair Proof & QC
  uploadRequirementEvidenceFile: (
    jobId: string,
    requirementId: string,
    file: File | Blob,
    options?: {
      expectedRevision?: number;
      syntheticFixture?: boolean;
      filename?: string;
      onUploadProgress?: (pct: number) => void;
    },
  ) => {
    const form = new FormData();
    if (options?.filename) {
      form.append('file', file, options.filename);
    } else {
      form.append('file', file);
    }
    if (typeof options?.expectedRevision === 'number') {
      form.append('expectedRevision', String(options.expectedRevision));
    }
    if (options?.syntheticFixture) {
      form.append('syntheticFixture', 'true');
    }
    const url = `/api/jobs/${encodeURIComponent(jobId)}/requirements/${encodeURIComponent(requirementId)}/evidence`;

    return new Promise<{
      evidence: EvidenceRecord;
      requirement: JobRequirementSnapshot;
      jobDetail: JobDetailResponse;
    }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      if (memorySessionToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${memorySessionToken}`);
      }

      if (xhr.upload && options?.onUploadProgress) {
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            options.onUploadProgress?.(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
          }
        };
      }

      xhr.onload = () => {
        const text = xhr.responseText || '';
        let data: Record<string, unknown> | null = null;
        if (text) {
          try {
            data = JSON.parse(text) as Record<string, unknown>;
          } catch {
            data = null;
          }
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          options?.onUploadProgress?.(100);
          resolve(
            (data ?? {}) as {
              evidence: EvidenceRecord;
              requirement: JobRequirementSnapshot;
              jobDetail: JobDetailResponse;
            },
          );
        } else {
          const code = typeof data?.code === 'string' ? data.code : `HTTP_${xhr.status}`;
          const message =
            typeof data?.message === 'string'
              ? data.message
              : `Upload failed with status ${xhr.status}`;
          reject(new ApiError(xhr.status, code, message, data?.details ?? null));
        }
      };

      xhr.onerror = () => {
        reject(new ApiError(0, 'NETWORK_ERROR', 'Network error while uploading evidence file.'));
      };
      xhr.onabort = () => {
        reject(new ApiError(0, 'UPLOAD_ABORTED', 'Evidence upload was aborted.'));
      };
      xhr.send(form);
    });
  },
  verifyNonFileRequirement: (
    jobId: string,
    requirementId: string,
    payload?: { expectedRevision?: number; note?: string },
  ) =>
    requestJson<{
      evidence: EvidenceRecord;
      requirement: JobRequirementSnapshot;
      jobDetail: JobDetailResponse;
    }>(
      `/api/jobs/${encodeURIComponent(jobId)}/requirements/${encodeURIComponent(requirementId)}/evidence`,
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      },
    ),
  fetchEvidenceFileBlob: (evidenceId: string) =>
    requestBlob(`/api/evidence/${encodeURIComponent(evidenceId)}/file`),
  fetchSyntheticFixtureBlob: (jobId: string, requirementId: string, variant = 'valid') =>
    requestBlob(
      `/api/demo/fixtures/${encodeURIComponent(jobId)}/${encodeURIComponent(requirementId)}?variant=${encodeURIComponent(variant)}`,
    ),
  submitForQc: (jobId: string, payload: { expectedRevision: number }) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(jobId)}/submit-qc`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitQcReview: (
    jobId: string,
    payload: {
      expectedRevision: number;
      decision: 'APPROVED' | 'REJECTED';
      physicalInspectionConfirmed: boolean;
      notes: string;
      taskChecks?: QcTaskCheck[];
      beforeAfterFindings?: string;
    },
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(jobId)}/qc-review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Phase 5: Billing, Manual Demo Payment, Release Gate, Verified Knowledge Feedback & Repeat Management
  createInvoice: (
    jobId: string,
    payload: { expectedRevision: number; estimateVersion?: number },
  ) =>
    requestJson<JobDetailResponse & { invoice: Invoice | null }>(
      `/api/jobs/${encodeURIComponent(jobId)}/invoice`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  recordPayment: (
    jobId: string,
    payload: {
      expectedRevision: number;
      invoiceId?: string;
      estimateVersion?: number;
      amountPaise: number;
      paymentMethod: PaymentMethod;
      paymentReference: string;
    },
  ) =>
    requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(jobId)}/payment`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getReleaseStatus: (jobId: string) =>
    requestJson<{ releaseStatus: ReleaseGateStatus }>(
      `/api/jobs/${encodeURIComponent(jobId)}/release-status`,
    ),
  releaseVehicle: (
    jobId: string,
    payload?: {
      expectedRevision?: number;
      confirmation?: string;
      outcomeSummary?: string;
      handoverChecklist?: HandoverChecklistItem[];
      serviceRecommendations?: string[];
    },
  ) =>
    requestJson<
      JobDetailResponse & {
        idempotentReplay?: boolean;
        indexingResult?: { indexed: boolean; error?: string };
        issuedReport?: {
          id: string;
          reportNumber: string;
          issuedAt: string;
          snapshotSha256: string;
          pinnedReportTemplateVersionId: string;
          pinnedBrandingVersionId: string;
        } | null;
      }
    >(`/api/jobs/${encodeURIComponent(jobId)}/release`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  retryKnowledgeIndex: (jobId: string) =>
    requestJson<
      JobDetailResponse & { indexingResult: { indexed: boolean; error?: string } }
    >(`/api/jobs/${encodeURIComponent(jobId)}/retry-index`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  confirmRepeatComplaint: (
    jobId: string,
    payload: {
      expectedRevision: number;
      previousJobId: string;
      outcome?: 'CONFIRMED_REPEAT' | 'DIFFERENT_FAULT' | 'INCONCLUSIVE';
      investigationRef?: string;
      reason: string;
    },
  ) =>
    requestJson<
      JobDetailResponse & {
        flaggedCase: RepairCase | null;
        assessment?: import('../shared/types').RepeatAssessmentRecord | null;
        alreadyUnderReview?: boolean;
        reinstatementRequired?: boolean;
        idempotentReplay?: boolean;
      }
    >(`/api/jobs/${encodeURIComponent(jobId)}/confirm-repeat`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitJobFeedback: (
    jobId: string,
    payload: {
      expectedRevision?: number;
      comment: string;
      rating?: number;
      followUpDate?: string | null;
      recurringComplaintStatus?: RecurringComplaintStatus;
      repeatComplaint: boolean;
      previousJobId?: string;
    },
  ) =>
    requestJson<JobDetailResponse & { feedbackRecord: FeedbackRecord }>(
      `/api/jobs/${encodeURIComponent(jobId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  // Admin & Probes
  runSeedImport: (expectedRevision?: number) =>
    requestJson<{
      summary: {
        addedCases: number;
        skippedCases: number;
        totalCases: number;
        eligibleCases: number;
        addedTemplates: number;
        skippedTemplates: number;
        addedInventory: number;
        skippedInventory: number;
      };
      revision: number;
      seedMeta: SeedMeta;
    }>('/api/admin/seed-import', {
      method: 'POST',
      body: JSON.stringify(
        typeof expectedRevision === 'number' ? { expectedRevision } : {},
      ),
    }),
  runRuntimeProbe: () =>
    requestJson<RuntimeProbeResult>('/api/runtime/probe', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getBackupStatus: () => requestJson<BackupStatusSummary>('/api/admin/backup/status'),
  exportBackupBundle: () => requestBlob('/api/admin/backup/export'),
  restoreBackupBundle: (bundle: BackupBundle | Record<string, unknown>) =>
    requestJson<BackupRestoreSummary>('/api/admin/backup/restore', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),
  getRepairPassport: (jobId: string) =>
    requestJson<RepairPassportResponse>(`/api/jobs/${encodeURIComponent(jobId)}/passport`),

  // AI-Assisted Workshop Setup (S1 No-Code Config + S2 Blank-Form OCR & BGE + Phase 2 Foundation + Phase 3 Form Library)
  getWorkshopExtensionPoints: () =>
    requestJson<{
      platformPolicyVersion: string;
      protectedInvariants: string[];
      extensionPoints: WorkshopExtensionPointContract[];
    }>('/api/workshop-setup/extension-points'),
  getWorkshopForms: () =>
    requestJson<{
      forms: VerifiedFormCatalogEntry[];
      totalCount: number;
      configurableCount: number;
      protectedCount: number;
    }>('/api/workshop-setup/forms'),
  getEffectiveWorkshopSetup: (branchId: string, serviceType?: string) => {
    const sp = new URLSearchParams({ branchId });
    if (serviceType) sp.set('serviceType', serviceType);
    return requestJson<WorkshopSetupEffectiveResponse>(
      `/api/workshop-setup/effective?${sp.toString()}`,
    );
  },
  getWorkshopSetups: () => requestJson<WorkshopSetupListResponse>('/api/workshop-setup'),
  createWorkshopSetupSeries: (payload: {
    name: string;
    scopeType: WorkshopSetupScopeType;
    branchId?: string | null;
    serviceType: string;
    targetExtensionPointId?: WorkshopExtensionPointId;
    mergeMode?: WorkshopSetupMergeMode;
    cloneFromEffective?: boolean;
    cloneFromSeriesId?: string;
    fields?: WorkshopCustomFieldDef[];
    checklistItems?: WorkshopChecklistItemDef[];
    servicePresets?: WorkshopServicePreset[];
    servicePackages?: WorkshopServicePackage[];
    additionalEvidenceRules?: WorkshopAdditionalEvidenceRule[];
    importProvenance?: WorkshopImportProvenance | null;
  }) =>
    requestJson<{ series: WorkshopSetupSeries }>('/api/workshop-setup/series', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveWorkshopSetupDraft: (
    id: string,
    payload: {
      expectedDraftRevision: number;
      name: string;
      scopeType: WorkshopSetupScopeType;
      branchId?: string | null;
      serviceType: string;
      mergeMode?: WorkshopSetupMergeMode;
      fields: WorkshopCustomFieldDef[];
      checklistItems: WorkshopChecklistItemDef[];
      servicePresets: WorkshopServicePreset[];
      servicePackages?: WorkshopServicePackage[];
      additionalEvidenceRules?: WorkshopAdditionalEvidenceRule[];
      changeSummary?: string;
      importProvenance?: WorkshopImportProvenance | null;
    },
  ) =>
    requestJson<{ series: WorkshopSetupSeries }>(
      `/api/workshop-setup/series/${encodeURIComponent(id)}/draft`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),
  discardWorkshopSetupDraft: (id: string) =>
    requestJson<{ deletedSeries: boolean; series: WorkshopSetupSeries | null }>(
      `/api/workshop-setup/series/${encodeURIComponent(id)}/draft`,
      {
        method: 'DELETE',
      },
    ),
  publishWorkshopSetup: (
    id: string,
    payload: {
      expectedDraftRevision: number;
      expectedDependencyDigest?: string;
      mergeMode?: WorkshopSetupMergeMode;
      changeSummary?: string;
      confirmFutureBookingsOnly: boolean;
    },
  ) =>
    requestJson<{
      series: WorkshopSetupSeries;
      version: WorkshopSetupVersion;
      changeSummary: WorkshopSetupChangeSummary;
    }>(`/api/workshop-setup/series/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revertWorkshopSetup: (
    id: string,
    payload: {
      versionId: string;
      expectedDependencyDigest?: string;
      changeSummary?: string;
      confirmFutureBookingsOnly: boolean;
    },
  ) =>
    requestJson<{ series: WorkshopSetupSeries; version: WorkshopSetupVersion }>(
      `/api/workshop-setup/series/${encodeURIComponent(id)}/revert`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  archiveWorkshopSetup: (id: string) =>
    requestJson<{ series: WorkshopSetupSeries }>(
      `/api/workshop-setup/series/${encodeURIComponent(id)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
  duplicateWorkshopSetup: (
    id: string,
    payload: {
      name: string;
      scopeType: WorkshopSetupScopeType;
      branchId?: string | null;
      serviceType: string;
    },
  ) =>
    requestJson<{ series: WorkshopSetupSeries }>(
      `/api/workshop-setup/series/${encodeURIComponent(id)}/duplicate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  importBlankWorkshopForm: (file: File | Blob, filename?: string) => {
    const form = new FormData();
    if (filename) {
      form.append('file', file, filename);
    } else {
      form.append('file', file);
    }
    return requestJson<BlankFormImportResult>('/api/workshop-setup/import-blank-form', {
      method: 'POST',
      body: form,
    });
  },
  getBlankFormImportCapabilities: () =>
    requestJson<BlankFormImportCapabilities>('/api/workshop-setup/import-capabilities'),
  fetchBlankFormFixtureBlob: (
    kind: 'ac-blank' | 'general-blank' | 'table-checklist' | 'task-card' | 'low-contrast',
  ) => requestBlob(`/api/workshop-setup/demo-fixtures/${encodeURIComponent(kind)}`),

  // Phase 4: Dropdown & Master Data Manager + Runtime Choice Resolution
  getDropdownMasters: () =>
    requestJson<{
      dropdownMasterSeries: WorkshopDropdownMasterSeries[];
      dropdownMasterVersions: WorkshopDropdownMasterVersion[];
    }>('/api/workshop-setup/masters'),
  createDropdownMaster: (payload: {
    name: string;
    description?: string;
    scopeType: WorkshopSetupScopeType;
    branchId?: string | null;
    parentMasterId?: string | null;
    items: WorkshopDropdownMasterItem[];
  }) =>
    requestJson<{ series: WorkshopDropdownMasterSeries }>('/api/workshop-setup/masters', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveDropdownMasterDraft: (
    id: string,
    payload: {
      expectedDraftRevision: number;
      name: string;
      description?: string;
      scopeType: WorkshopSetupScopeType;
      branchId?: string | null;
      parentMasterId?: string | null;
      items: WorkshopDropdownMasterItem[];
      changeSummary?: string;
    },
  ) =>
    requestJson<{ series: WorkshopDropdownMasterSeries }>(
      `/api/workshop-setup/masters/${encodeURIComponent(id)}/draft`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),
  discardDropdownMasterDraft: (id: string) =>
    requestJson<{ deletedSeries: boolean; series: WorkshopDropdownMasterSeries | null }>(
      `/api/workshop-setup/masters/${encodeURIComponent(id)}/draft`,
      {
        method: 'DELETE',
      },
    ),
  publishDropdownMaster: (
    id: string,
    payload: {
      expectedDraftRevision: number;
      changeSummary?: string;
    },
  ) =>
    requestJson<{
      series: WorkshopDropdownMasterSeries;
      version: WorkshopDropdownMasterVersion;
    }>(`/api/workshop-setup/masters/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revertDropdownMaster: (
    id: string,
    payload: {
      versionId: string;
      changeSummary?: string;
    },
  ) =>
    requestJson<{
      series: WorkshopDropdownMasterSeries;
      version: WorkshopDropdownMasterVersion;
    }>(`/api/workshop-setup/masters/${encodeURIComponent(id)}/revert`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  archiveDropdownMaster: (id: string) =>
    requestJson<{ series: WorkshopDropdownMasterSeries }>(
      `/api/workshop-setup/masters/${encodeURIComponent(id)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
  resolveWorkshopFieldChoices: (payload: {
    branchId: string;
    serviceType?: string;
    bookingId?: string;
    jobId?: string;
    taskId?: string;
    repairType?: string;
    fieldId: string;
    parentValue?: string | null;
    draftFields?: WorkshopCustomFieldDef[];
  }) =>
    requestJson<{
      fieldId: string;
      choiceSource: WorkshopChoiceSourceType;
      options: WorkshopFieldOption[];
      masterId: string | null;
      masterVersionId: string | null;
      masterVersionNumber: number | null;
      parentFieldId: string | null;
      parentRequired: boolean;
      backendEntitySource: WorkshopBackendChoiceEntity | null;
    }>('/api/workshop-setup/resolve-choices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Phase 7: Report Designer, Branding & Audited Amendments
  getEffectiveBranding: (branchId?: string) => {
    const qs = branchId && branchId !== 'ALL' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return requestJson<ResolvedReportBranding>(`/api/branding/effective${qs}`);
  },
  getReportDesignerOverview: () =>
    requestJson<ReportDesignerOverviewResponse>('/api/workshop-setup/report-designer'),
  uploadBrandingLogo: (payload: {
    file: File | Blob;
    filename?: string;
    scopeType: WorkshopSetupScopeType;
    branchId?: string | null;
  }) => {
    const form = new FormData();
    if (payload.filename) {
      form.append('file', payload.file, payload.filename);
    } else {
      form.append('file', payload.file);
    }
    form.append('scopeType', payload.scopeType);
    if (payload.branchId) {
      form.append('branchId', payload.branchId);
    }
    return requestJson<{ asset: WorkshopBrandingAsset; logoUrl: string }>(
      '/api/workshop-setup/branding/assets',
      {
        method: 'POST',
        body: form,
      },
    );
  },
  fetchBrandingAssetBlob: (assetId: string) =>
    requestBlob(`/api/workshop-setup/branding/assets/${encodeURIComponent(assetId)}`),
  createBrandingSeries: (
    payload: WorkshopBrandingContent & {
      name: string;
      scopeType: WorkshopSetupScopeType;
      branchId?: string | null;
    },
  ) =>
    requestJson<WorkshopBrandingSeries>('/api/workshop-setup/branding', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveBrandingDraft: (
    id: string,
    payload: WorkshopBrandingContent & {
      expectedDraftRevision: number;
      name: string;
      scopeType: WorkshopSetupScopeType;
      branchId?: string | null;
      changeSummary?: string;
    },
  ) =>
    requestJson<WorkshopBrandingSeries>(
      `/api/workshop-setup/branding/${encodeURIComponent(id)}/draft`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),
  publishBranding: (
    id: string,
    payload: { expectedDraftRevision: number; changeSummary?: string },
  ) =>
    requestJson<{ series: WorkshopBrandingSeries; version: WorkshopBrandingVersion }>(
      `/api/workshop-setup/branding/${encodeURIComponent(id)}/publish`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  revertBranding: (
    id: string,
    payload: { versionId: string; changeSummary?: string },
  ) =>
    requestJson<{ series: WorkshopBrandingSeries; version: WorkshopBrandingVersion }>(
      `/api/workshop-setup/branding/${encodeURIComponent(id)}/revert`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  createReportTemplateSeries: (
    payload: WorkshopReportTemplateContent & {
      name: string;
      scopeType: WorkshopSetupScopeType;
      branchId?: string | null;
      serviceType?: string | null;
    },
  ) =>
    requestJson<WorkshopReportTemplateSeries>('/api/workshop-setup/report-templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveReportTemplateDraft: (
    id: string,
    payload: WorkshopReportTemplateContent & {
      expectedDraftRevision: number;
      name: string;
      scopeType: WorkshopSetupScopeType;
      branchId?: string | null;
      serviceType?: string | null;
      changeSummary?: string;
    },
  ) =>
    requestJson<WorkshopReportTemplateSeries>(
      `/api/workshop-setup/report-templates/${encodeURIComponent(id)}/draft`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),
  publishReportTemplate: (
    id: string,
    payload: { expectedDraftRevision: number; changeSummary?: string },
  ) =>
    requestJson<{
      series: WorkshopReportTemplateSeries;
      version: WorkshopReportTemplateVersion;
    }>(`/api/workshop-setup/report-templates/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revertReportTemplate: (
    id: string,
    payload: { versionId: string; changeSummary?: string },
  ) =>
    requestJson<{
      series: WorkshopReportTemplateSeries;
      version: WorkshopReportTemplateVersion;
    }>(`/api/workshop-setup/report-templates/${encodeURIComponent(id)}/revert`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createReportAmendment: (
    jobId: string,
    payload: {
      amendmentType: 'TYPO_CORRECTION' | 'CLARIFICATION' | 'INSTRUCTION_UPDATE' | 'DATA_ADDENDUM';
      summary: string;
      reason: string;
    },
  ) =>
    requestJson<ReportAmendmentRecord>(
      `/api/jobs/${encodeURIComponent(jobId)}/passport/amendments`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  // Phase 8B.2: Company Provisioning, Branches, Invitations & Memberships
  getAuthProviderStatus: () =>
    requestJson<AuthProviderStatus>('/api/auth/provider-status'),
  switchCompany: (targetCompanyId: string) =>
    requestJson<{
      user: PublicUser;
      branches: Branch[];
      memberships: UserCompanySummary[];
      expiresAt: string;
      sessionToken: string;
    }>('/api/auth/switch-company', {
      method: 'POST',
      body: JSON.stringify({ targetCompanyId }),
    }),
  provisionCompany: (payload: {
    idempotencyKey?: string;
    companyName: string;
    slug: string;
    firstBranchName: string;
    firstBranchCode?: string;
    firstBranchCity?: string;
    countryCode?: string;
    currencyCode?: string;
    timezone?: string;
    ownerName?: string;
    ownerEmail?: string;
    ownerUsername?: string;
    ownerPassword?: string;
    devIdentityConfirmed?: boolean;
  }) =>
    requestJson<{
      company: Company;
      firstBranch: Branch;
      membership: CompanyMembership;
      ownerUser: PublicUser;
      idempotentReplay: boolean;
      standardPackVersion: string;
      sessionToken?: string;
      expiresAt?: string;
      authStatus: AuthProviderStatus;
    }>('/api/onboarding/companies', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  acceptInvitation: (payload: {
    token: string;
    email?: string;
    displayName?: string;
    username?: string;
    password?: string;
    devIdentityConfirmed?: boolean;
  }) =>
    requestJson<{
      user: PublicUser;
      company: Company | null;
      membership: CompanyMembership;
      sessionToken: string;
      expiresAt: string;
    }>('/api/invitations/accept', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getCompanyOverview: () =>
    requestJson<CompanyOverviewResponse>('/api/company/overview'),
  createCompanyBranch: (payload: { name: string; code?: string; city?: string }) =>
    requestJson<{ branch: Branch }>('/api/company/branches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createEmployeeInvitation: (payload: {
    email: string;
    role: UserRole;
    roles?: UserRole[];
    branchIds: string[];
    expiresInHours?: number;
  }) =>
    requestJson<{
      invitation: PublicInvitationSummary;
      emailSent: boolean;
      deliveryNotice: string;
      devInviteToken: string;
    }>('/api/company/invitations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revokeEmployeeInvitation: (invitationId: string) =>
    requestJson<{ invitation: PublicInvitationSummary }>(
      `/api/company/invitations/${encodeURIComponent(invitationId)}/revoke`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  updateCompanyMembership: (
    membershipId: string,
    payload: {
      role: UserRole;
      roles?: UserRole[];
      branchIds: string[];
      reason?: string;
    },
  ) =>
    requestJson<{ membership: CompanyMembership; revokedSessions: number }>(
      `/api/company/memberships/${encodeURIComponent(membershipId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  updateCompanyMembershipStatus: (
    membershipId: string,
    payload: { status: MembershipStatus; reason: string },
  ) =>
    requestJson<{ membership: CompanyMembership; revokedSessions: number }>(
      `/api/company/memberships/${encodeURIComponent(membershipId)}/status`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  transferMemberBranches: (
    membershipId: string,
    payload: { toBranchIds: string[]; reason: string; effectiveAt?: string },
  ) =>
    requestJson<{
      membership: CompanyMembership;
      transferLog: BranchTransferLog;
      revokedSessions: number;
    }>(`/api/company/memberships/${encodeURIComponent(membershipId)}/transfer`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listCompanyMembers: () =>
    requestJson<{ members: CompanyMemberSummary[] }>('/api/company/memberships'),
};

export function formatPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
