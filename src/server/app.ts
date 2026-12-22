import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import cookieParser from 'cookie-parser';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  createRequireAuth,
  csrfOriginGuard,
  extractSessionToken,
  getSessionCookieOptions,
  requireRoles,
  SESSION_COOKIE_NAME,
  SessionManager,
  toPublicUser,
  userCanAccessBranch,
  type AuthenticatedRequest,
} from './auth.ts';
import { resolveAppConfig, type AppConfig } from './config.ts';
import {
  deletePrivateEvidenceFileQuietly,
  evaluateImageQuality,
  evaluatePartCode,
  evaluateReportOcr,
  generateSyntheticFixturePng,
  resolveSafeEvidencePath,
  savePrivateEvidenceFile,
  validateAndDecodeUploadedImage,
  verifyEvidenceFileIntegrity,
  type SyntheticFixtureVariant,
} from './evidence.ts';
import { checkModelCachePresence, runAllRuntimeProbes } from './probes.ts';
import {
  AllocatePartsSchema,
  ApproveJobSchema,
  AssignJobSchema,
  CancelJobSchema,
  CompleteTaskSchema,
  ConfirmRepeatComplaintSchema,
  CreateBookingSchema,
  CreateCustomerSchema,
  CreateDropdownMasterSchema,
  CreateInvoiceSchema,
  CreateVehicleSchema,
  CreateWorkLogSchema,
  CreateWorkshopSetupSeriesSchema,
  DemoLoginRequestSchema,
  DuplicateWorkshopSetupSchema,
  EstimateRequestSchema,
  FlagRepeatCaseSchema,
  IndexPendingCasesSchema,
  InspectBookingSchema,
  LoginRequestSchema,
  PatchJobSchema,
  PublishDropdownMasterSchema,
  PublishWorkshopSetupSchema,
  QcReviewRequestSchema,
  RecordPaymentSchema,
  ReleaseVehicleSchema,
  ResolveFieldChoicesRequestSchema,
  RevertDropdownMasterSchema,
  RevertWorkshopSetupSchema,
  SaveDropdownMasterDraftSchema,
  SaveWorkshopSetupDraftSchema,
  SimilarCasesRequestSchema,
  StartJobSchema,
  SubmitFeedbackSchema,
  SubmitQcSchema,
  UpdateBookingSchema,
  UpdateCustomerSchema,
  UpdateVehicleSchema,
  VerifyRequirementActionSchema,
  CreateBrandingSeriesSchema,
  CreateReportAmendmentSchema,
  CreateReportTemplateSeriesSchema,
  PublishBrandingSchema,
  PublishReportTemplateSchema,
  RevertBrandingSchema,
  RevertReportTemplateSchema,
  SaveBrandingDraftSchema,
  SaveReportTemplateDraftSchema,
  AcceptInvitationRequestSchema,
  CreateCompanyBranchRequestSchema,
  CreateInvitationRequestSchema,
  ProvisionCompanyRequestSchema,
  SwitchCompanyRequestSchema,
  TransferMembershipBranchesRequestSchema,
  UpdateMembershipRequestSchema,
  UpdateMembershipStatusRequestSchema,
  type StoreState,
} from './schema.ts';
import {
  flagRepairCaseAsRepeat,
  isCaseEligibleForRetrieval,
  isCaseVectorValid,
  isCaseVisibleToUser,
  KnowledgeService,
  publishVerifiedRepairCaseForDeliveredJob,
  sanitizeRepairCaseForClient,
  syncFollowUpStatusOnPublishedCase,
  type EmbeddingComputeFn,
} from './knowledge.ts';
import {
  applyIdempotentSeed,
  CURRENT_REPAIR_CASES_ENRICHMENT_VERSION,
  DEMO_USER_DEFINITIONS,
  verifyPassword,
} from './seed.ts';
import { PersistentStore, RevisionConflictError, StoreCorruptedError } from './store.ts';
import {
  addAudit,
  appendWorkLog,
  assertJobRevision,
  buildJobDetail,
  buildJobListItem,
  buildVehicleHistory,
  computeEvidenceProgress,
  computeReleaseGateStatus,
  createEstimateSnapshot,
  evaluateMaterialIssueRequirement,
  HttpError,
  nextInvoiceNumber,
  nextJobDisplayNumber,
  normalizeRegistration,
  recordTechnicianConfirmationForTask,
  releaseIssuedReservationsForJob,
  snapshotTasksAndRequirementsForApproval,
} from './workflow.ts';
import type {
  BackupBundle,
  BackupBundleFile,
  BackupRestoreSummary,
  BackupStatusSummary,
  Booking,
  Customer,
  DashboardSummaryResponse,
  DeliveryRecord,
  DiagnosticTestRecord,
  EvidenceRecord,
  FeedbackRecord,
  HealthResponse,
  IntakeAttachment,
  InventoryReservation,
  Invoice,
  JobCard,
  PublicUser,
  QcEvidenceResultSummary,
  QcReview,
  ReleaseBlocker,
  RepairCase,
  RepairPassportEvidenceItem,
  RepairPassportIntegrityIssue,
  RepairPassportResponse,
  RepairPassportTaskItem,
  RepeatAssessmentRecord,
  Vehicle,
  WorkshopSetupListResponse,
  WorkshopSetupMergeMode,
  WorkshopSetupRuntimeSnapshot,
  WorkshopSetupSeries,
  WorkshopSetupVersion,
  IssuedReportRecord,
  RepairPassportReportMeta,
  ReportDesignerOverviewResponse,
  TenantSecurityContext,
  WorkshopBrandingAsset,
  WorkshopBrandingSeries,
  WorkshopBrandingVersion,
  WorkshopReportTemplateSeries,
  WorkshopReportTemplateVersion,
  StoredUser,
} from '../shared/types.ts';
import { ScopedWorkshopRepository } from './repository.ts';
import {
  assertBranchInCompany,
  assertCompanyOwnership,
  assertNoForgedTenantContext,
  assertPlatformAdmin,
  assertProductionDemoModeGuard,
  assertQcIndependence,
  canUserAccessBranchInCompany,
  getUserRoles,
  recordBelongsToCompany,
  resolveTenantContext,
  resolveUserMemberships,
} from './tenantSecurity.ts';
import {
  acceptInvitationInDraft,
  buildCompanyOverview,
  createBranchForCompanyInDraft,
  createInvitationInDraft,
  listUserCompanySummaries,
  provisionCompanyInDraft,
  revokeInvitationInDraft,
  revokeMemberSessions,
  setMembershipStatusInDraft,
  transferMembershipBranchesInDraft,
  updateMembershipInDraft,
} from './companyLifecycle.ts';
import {
  assertDevIdentityAllowed,
  getAuthProviderStatus,
} from './identityProvider.ts';
import {
  ALL_SERVICES_SCOPE,
  buildStandardBaselineSnapshot,
  CANONICAL_FIELD_CATALOG,
  collectPublishedFieldIdsForSeries,
  computeScopeDependencies,
  computeSetupChangeSummary,
  createInitialBookingManifest,
  createSuccessorManifestForApproval,
  formatSetupChangeSummaryText,
  getPinnedSnapshotForRecord,
  resolveApplicableServicePackages,
  resolveEffectiveSetupWithTrace,
  validateCustomChecklistValues,
  validateCustomFieldValuesForSection,
  validateDiagnosisCheckpointBeforeEstimate,
  validateScopeAndService,
  validateSetupContent,
  validateTaskCheckpointBeforeQc,
  WORKSHOP_SERVICE_TYPES,
} from './workshopSetup.ts';
import {
  getExtensionPointContract,
  listExtensionPoints,
  PLATFORM_POLICY_VERSION,
  PLATFORM_PROTECTED_INVARIANTS,
} from './extensionRegistry.ts';
import {
  archiveDropdownMaster,
  collectReferencedMasterIds,
  createDropdownMasterSeries,
  discardDropdownMasterDraft,
  formatMasterDraftEtag,
  publishDropdownMaster,
  resolveCurrentPublishedMasters,
  resolveFieldChoices,
  revertDropdownMaster,
  saveDropdownMasterDraft,
} from './dropdownMasters.ts';
import { buildVerifiedFormLibrary } from './formLibrary.ts';
import {
  generateBlankFormFixturePng,
  getBlankFormImportCapabilities,
  processBlankFormUpload,
  type BlankFormFixtureKind,
  type BlankFormProcessingOptions,
} from './workshopSetupAi.ts';
import {
  buildImmutableIssuedReportSnapshot,
  buildResolvedBrandingResponse,
  buildResolvedTemplateResponse,
  createReportAmendment,
  getDefaultBrandingContent,
  getDefaultReportTemplateContent,
  REPORT_SECTION_CATALOG,
  resolveLogoIntegrity,
  resolveSafeBrandingAssetPath,
  validateAndNormalizeReportTemplateContent,
  validateAndPersistBrandingLogo,
  validateBrandingContent,
  verifyIssuedReportIntegrity,
} from './reportDesigner.ts';
import { buildEffectiveReportRenderModel } from '../shared/reportLayout.ts';

export interface AppContext {
  app: Express;
  config: AppConfig;
  store: PersistentStore;
  sessions: SessionManager;
  knowledge: KnowledgeService;
}

function getParamId(req: Request, paramName = 'id'): string {
  const raw = req.params[paramName];
  return Array.isArray(raw) ? raw[0] ?? '' : raw ?? '';
}

const evidenceUpload = multer({
  storage: multer.memoryStorage(),
  preservePath: true,
  limits: {
    fileSize: 10 * 1024 * 1024, // parsed up to 10 MiB so exact >5 MiB limit returns structured 422 JSON
    files: 1,
  },
});

function runSingleEvidenceUpload(req: Request, res: Response, next: NextFunction): void {
  const ct = req.headers['content-type'] ?? '';
  if (!ct.toLowerCase().includes('multipart/form-data')) {
    next();
    return;
  }
  evidenceUpload.single('file')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        next(new HttpError(422, 'FILE_TOO_LARGE', 'Uploaded file exceeds maximum 5 MiB size limit.'));
        return;
      }
      next(new HttpError(400, 'UPLOAD_ERROR', err.message));
      return;
    }
    if (err) {
      next(err);
      return;
    }
    next();
  });
}

async function collectJobIntegrityBlockers(
  config: AppConfig,
  snap: StoreState,
  job: JobCard,
): Promise<ReleaseBlocker[]> {
  if (job.approval?.decision !== 'APPROVED') return [];
  const activeReqs = snap.jobRequirements.filter(
    (r) =>
      r.jobId === job.id &&
      r.estimateVersion === job.approval!.estimateVersion &&
      r.type !== 'QC_SUPERVISOR',
  );
  const blockers: ReleaseBlocker[] = [];
  for (const reqItem of activeReqs) {
    if (!reqItem.activeEvidenceId) continue;
    const ev = snap.evidence.find((e) => e.id === reqItem.activeEvidenceId);
    if (!ev || !ev.storedFilename || !ev.sha256) continue;
    const integrity = await verifyEvidenceFileIntegrity(config, ev);
    if (!integrity.ok) {
      blockers.push({
        code: integrity.code === 'MISSING' ? 'EVIDENCE_FILE_MISSING' : 'EVIDENCE_INTEGRITY_FAILED',
        message: integrity.message,
        requirementId: reqItem.id,
        taskId: reqItem.taskId,
        requirementType: reqItem.type,
      });
    }
  }
  return blockers;
}

export async function createApiServer(overrides?: {
  dataDir?: string;
  cacheDir?: string;
  port?: number;
  demoMode?: boolean;
  demoUserPassword?: string;
  computeEmbedding?: EmbeddingComputeFn;
  blankFormProcessingOptions?: BlankFormProcessingOptions;
}): Promise<AppContext> {
  const config = resolveAppConfig(overrides);
  assertProductionDemoModeGuard(config);
  const store = new PersistentStore(config);
  const sessions = new SessionManager(config);
  const knowledge = new KnowledgeService(store, config, overrides?.computeEmbedding);

  try {
    await store.init(async (draft) => {
      await applyIdempotentSeed(draft, config, 'SYSTEM', 'SYSTEM');
    });
    if (store.isReady()) {
      const snap = store.getSnapshot();
      const existingUsernames = new Set(snap.users.map((u) => u.username.toLowerCase()));
      const hasMissingDemoUser =
        config.demoMode &&
        DEMO_USER_DEFINITIONS.some((def) => !existingUsernames.has(def.username.toLowerCase()));
      const needsEnrichmentMigration =
        (snap.seedMeta.repairCasesEnrichmentVersion ?? 1) < CURRENT_REPAIR_CASES_ENRICHMENT_VERSION;
      if (hasMissingDemoUser || needsEnrichmentMigration) {
        await store.mutate((draft) => applyIdempotentSeed(draft, config, 'SYSTEM', 'SYSTEM'));
      }
    }
  } catch (err) {
    if (!(err instanceof StoreCorruptedError)) {
      throw err;
    }
    console.error('[Z Auto] Store corruption detected:', err.details);
  }

  await sessions.init();

  const app = express();
  app.set('trust proxy', 1);
  const standardJsonParser = express.json({ limit: '1mb' });
  const backupRestoreJsonParser = express.json({ limit: '50mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/admin/backup/restore') {
      backupRestoreJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });
  app.use(cookieParser());
  app.use('/api', csrfOriginGuard);

  const requireAuth = createRequireAuth(store, sessions);

  const getTenantCtx = (req: AuthenticatedRequest, state: StoreState): TenantSecurityContext =>
    req.tenantContext ?? resolveTenantContext(req.authUser!, state, config);

  const assertOwnedAndBranch = (
    req: AuthenticatedRequest,
    state: StoreState,
    record: { tenantId?: string | null; branchId?: string | null },
    label = 'Record',
  ): TenantSecurityContext => {
    const ctx = getTenantCtx(req, state);
    assertCompanyOwnership(state, ctx, record, label);
    if (record.branchId) {
      assertBranchInCompany(state, ctx, record.branchId);
    }
    return ctx;
  };

  const assertRequestedBranch = (
    req: AuthenticatedRequest,
    state: StoreState,
    branchId: string,
  ): TenantSecurityContext => {
    const ctx = getTenantCtx(req, state);
    assertBranchInCompany(state, ctx, branchId);
    return ctx;
  };

  // Guard API routes when store is corrupted (except /api/health)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') {
      next();
      return;
    }
    if (store.isCorrupted()) {
      res.status(503).json({
        code: 'STORE_CORRUPTED',
        message:
          'Persistent store state.json failed schema validation or JSON parsing. Restore from state.json.bak before continuing.',
        details: { error: store.getCorruptionError() },
      });
      return;
    }
    next();
  });

  // GET /api/health (unauthenticated; no secrets)
  app.get('/api/health', (_req: Request, res: Response) => {
    const cachePresence = checkModelCachePresence(config);
    if (store.isCorrupted() || !store.isReady()) {
      const degraded: HealthResponse = {
        status: 'degraded',
        timestamp: new Date().toISOString(),
        store: {
          ready: false,
          corrupted: store.isCorrupted(),
          error: store.getCorruptionError(),
          schemaVersion: 1,
          revision: 0,
          dataDir: config.dataDir,
          evidenceDirReady: store.evidenceDirExists(),
          backupExists: store.backupExists(),
        },
        counts: {
          branches: 0,
          users: 0,
          repairCases: 0,
          repairCasesEligible: 0,
          evidenceTemplates: 0,
          inventoryItems: 0,
          jobs: 0,
          auditLogs: 0,
        },
        runtime: {
          nodeVersion: process.version,
          ...cachePresence,
          demoMode: config.demoMode,
        },
      };
      res.status(503).json(degraded);
      return;
    }

    const snap = store.getSnapshot();
    const health: HealthResponse = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      store: {
        ready: true,
        corrupted: false,
        error: null,
        schemaVersion: snap.schemaVersion,
        revision: snap.revision,
        dataDir: config.dataDir,
        evidenceDirReady: store.evidenceDirExists(),
        backupExists: store.backupExists(),
      },
      counts: {
        branches: snap.branches.length,
        users: snap.users.length,
        repairCases: snap.repairCases.length,
        repairCasesEligible: snap.repairCases.filter((c) => c.eligibleForRetrieval).length,
        evidenceTemplates: snap.evidenceTemplates.length,
        inventoryItems: snap.inventory.length,
        jobs: snap.jobs.length,
        auditLogs: snap.auditLogs.length,
      },
      runtime: {
        nodeVersion: process.version,
        ...cachePresence,
        demoMode: config.demoMode,
      },
    };
    res.json(health);
  });

  // GET /api/auth/demo-accounts (strictly restricted to demo mode; public metadata only)
  app.get('/api/auth/demo-accounts', (_req: Request, res: Response) => {
    if (!config.demoMode) {
      res.json({ demoMode: false, accounts: [] });
      return;
    }
    const snap = store.getSnapshot();
    const accounts = snap.users
      .filter((u) => u.active && u.demo)
      .map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        allowedBranchIds: [...u.allowedBranchIds],
      }));
    res.json({ demoMode: true, accounts });
  });

  // POST /api/auth/login
  app.post('/api/auth/login', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = LoginRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          code: 'INVALID_LOGIN_INPUT',
          message: 'Username and password are required',
          details: parsed.error.flatten(),
        });
        return;
      }

      const { username, password } = parsed.data;
      const snap = store.getSnapshot();
      const user = snap.users.find(
        (u) => u.username.toLowerCase() === username.toLowerCase() && u.active,
      );

      if (!user || !verifyPassword(password, user.passwordHash, user.salt)) {
        res.status(401).json({
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid username or password',
          details: null,
        });
        return;
      }

      const priorToken = extractSessionToken(req);
      if (priorToken) {
        await sessions.revokeSession(priorToken);
      }

      const loginCtx = resolveTenantContext(toPublicUser(user), snap, config);
      const { token, expiresAt } = await sessions.createSession(user.id, {
        activeCompanyId: loginCtx.companyId,
        membershipId: loginCtx.membershipId,
        membershipVersion: loginCtx.membershipVersion,
      });
      await store.mutate((draft) => {
        draft.auditLogs.push({
          id: crypto.randomUUID(),
          tenantId: loginCtx.companyId,
          actorId: user.id,
          actorRole: user.role,
          branchId: loginCtx.allowedBranchIds[0] ?? null,
          action: 'AUTH_LOGIN',
          jobId: null,
          beforeStage: null,
          afterStage: null,
          reason: `Authenticated session created for ${user.username}`,
          timestamp: new Date().toISOString(),
          requestId: crypto.randomUUID(),
        });
      });

      const cookieOpts = getSessionCookieOptions(req);
      res.cookie(SESSION_COOKIE_NAME, token, {
        ...cookieOpts,
        expires: new Date(expiresAt),
      });

      res.json({
        user: {
          ...toPublicUser(user),
          tenantId: loginCtx.companyId,
          allowedBranchIds: [...loginCtx.allowedBranchIds],
        },
        expiresAt,
        sessionToken: token,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/auth/demo-login (strictly restricted to demo mode; executes real scrypt password verification & session creation)
  app.post('/api/auth/demo-login', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!config.demoMode) {
        res.status(403).json({
          code: 'DEMO_MODE_DISABLED',
          message: 'One-click demo sign-in is disabled outside demo mode.',
          details: null,
        });
        return;
      }

      const parsed = DemoLoginRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          code: 'INVALID_LOGIN_INPUT',
          message: 'Demo username is required',
          details: parsed.error.flatten(),
        });
        return;
      }

      const { username } = parsed.data;
      const snap = store.getSnapshot();
      const user = snap.users.find(
        (u) => u.username.toLowerCase() === username.toLowerCase() && u.active && u.demo,
      );

      if (!user || !verifyPassword(config.demoUserPassword, user.passwordHash, user.salt)) {
        res.status(401).json({
          code: 'INVALID_CREDENTIALS',
          message: 'Demo account unavailable or credential verification failed',
          details: null,
        });
        return;
      }

      const priorToken = extractSessionToken(req);
      if (priorToken) {
        await sessions.revokeSession(priorToken);
      }

      const loginCtx = resolveTenantContext(toPublicUser(user), snap, config);
      const { token, expiresAt } = await sessions.createSession(user.id, {
        activeCompanyId: loginCtx.companyId,
        membershipId: loginCtx.membershipId,
        membershipVersion: loginCtx.membershipVersion,
      });
      await store.mutate((draft) => {
        draft.auditLogs.push({
          id: crypto.randomUUID(),
          tenantId: loginCtx.companyId,
          actorId: user.id,
          actorRole: user.role,
          branchId: loginCtx.allowedBranchIds[0] ?? null,
          action: 'AUTH_LOGIN',
          jobId: null,
          beforeStage: null,
          afterStage: null,
          reason: `Demo mode role authentication for ${user.username} (${user.role})`,
          timestamp: new Date().toISOString(),
          requestId: crypto.randomUUID(),
        });
      });

      const cookieOpts = getSessionCookieOptions(req);
      res.cookie(SESSION_COOKIE_NAME, token, {
        ...cookieOpts,
        expires: new Date(expiresAt),
      });

      res.json({
        user: {
          ...toPublicUser(user),
          tenantId: loginCtx.companyId,
          allowedBranchIds: [...loginCtx.allowedBranchIds],
        },
        expiresAt,
        sessionToken: token,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/auth/logout
  app.post('/api/auth/logout', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const token = extractSessionToken(req);
      if (token) {
        const session = sessions.getSession(token);
        await sessions.revokeSession(token);
        if (session) {
          const snap = store.getSnapshot();
          const user = snap.users.find((u) => u.id === session.userId);
          if (user) {
            await store.mutate((draft) => {
              draft.auditLogs.push({
                id: crypto.randomUUID(),
                actorId: user.id,
                actorRole: user.role,
                branchId: user.allowedBranchIds[0] ?? null,
                action: 'AUTH_LOGOUT',
                jobId: null,
                beforeStage: null,
                afterStage: null,
                reason: `Session logged out for ${user.username}`,
                timestamp: new Date().toISOString(),
                requestId: crypto.randomUUID(),
              });
            });
          }
        }
      }
      const cookieOpts = getSessionCookieOptions(req);
      res.clearCookie(SESSION_COOKIE_NAME, cookieOpts);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/auth/provider-status (truthful auth/email readiness metadata; no secrets)
  app.get('/api/auth/provider-status', (_req: Request, res: Response) => {
    res.json(getAuthProviderStatus(config));
  });

  // POST /api/auth/switch-company (explicit active company switch for multi-company users)
  app.post('/api/auth/switch-company', requireAuth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const authUser = req.authUser!;
      const parsed = SwitchCompanyRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Valid target company ID is required.', parsed.error.flatten());
      }
      const snap = store.getSnapshot();
      const rawUser = snap.users.find((u) => u.id === authUser.id && u.active);
      if (!rawUser) {
        throw new HttpError(401, 'USER_INACTIVE', 'Authenticated user is no longer active.');
      }
      const nextCtx = resolveTenantContext(toPublicUser(rawUser), snap, config, {
        activeCompanyId: parsed.data.targetCompanyId,
      });

      const oldToken = req.sessionToken;
      if (oldToken) {
        await sessions.revokeSession(oldToken);
      }
      const { token, expiresAt } = await sessions.createSession(rawUser.id, {
        activeCompanyId: nextCtx.companyId,
        membershipId: nextCtx.membershipId,
        membershipVersion: nextCtx.membershipVersion,
      });

      const companyRec = (snap.companies ?? []).find((c) => c.id === nextCtx.companyId);
      const nextPublicUser = {
        ...toPublicUser(rawUser),
        role: nextCtx.role,
        roles: [...nextCtx.roles],
        allowedBranchIds: [...nextCtx.allowedBranchIds],
        tenantId: nextCtx.companyId,
        ...(companyRec ? { companyName: companyRec.name } : {}),
        membershipVersion: nextCtx.membershipVersion,
      };

      await store.mutate((draft) => {
        draft.auditLogs.push({
          id: crypto.randomUUID(),
          tenantId: nextCtx.companyId,
          actorId: rawUser.id,
          actorRole: nextCtx.role,
          branchId: nextCtx.allowedBranchIds[0] ?? null,
          action: 'AUTH_COMPANY_SWITCHED',
          jobId: null,
          beforeStage: authUser.tenantId ?? null,
          afterStage: nextCtx.companyId,
          reason: `Switched active company context to ${companyRec?.name ?? nextCtx.companyId}`,
          timestamp: new Date().toISOString(),
          requestId: crypto.randomUUID(),
        });
      });

      const cookieOpts = getSessionCookieOptions(req);
      res.cookie(SESSION_COOKIE_NAME, token, {
        ...cookieOpts,
        expires: new Date(expiresAt),
      });

      res.json({
        user: nextPublicUser,
        branches: snap.branches.filter(
          (b) => b.tenantId === nextCtx.companyId && nextCtx.allowedBranchIds.includes(b.id),
        ),
        memberships: listUserCompanySummaries(toPublicUser(rawUser), snap),
        expiresAt,
        sessionToken: token,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/auth/session (read-only boot probe: 200 { authenticated: false } when logged out; rejects forged tenant context)
  app.get('/api/auth/session', (req: AuthenticatedRequest, res: Response) => {
    const authStatus = getAuthProviderStatus(config);
    const hasForgedTenantInput = Boolean(
      (req.get('x-company-id') ?? '').trim() ||
        (req.get('x-tenant-id') ?? '').trim() ||
        (typeof req.query?.companyId === 'string' && req.query.companyId.trim()) ||
        (typeof req.query?.tenantId === 'string' && req.query.tenantId.trim()),
    );

    const token = extractSessionToken(req);
    if (!token) {
      if (hasForgedTenantInput) {
        res.status(403).json({
          code: 'FORBIDDEN_TENANT_MISMATCH',
          message: 'Client-supplied company context is not permitted without an authenticated session.',
          details: null,
        });
        return;
      }
      res.json({
        authenticated: false,
        user: null,
        branches: [],
        memberships: [],
        authStatus,
      });
      return;
    }

    const session = sessions.getSession(token);
    if (!session) {
      if (hasForgedTenantInput) {
        res.status(403).json({
          code: 'FORBIDDEN_TENANT_MISMATCH',
          message: 'Client-supplied company context does not match any active session.',
          details: null,
        });
        return;
      }
      res.json({
        authenticated: false,
        user: null,
        branches: [],
        memberships: [],
        authStatus,
      });
      return;
    }

    const snap = store.getSnapshot();
    const rawUser = snap.users.find((u) => u.id === session.userId && u.active);
    if (!rawUser) {
      if (hasForgedTenantInput) {
        res.status(403).json({
          code: 'FORBIDDEN_TENANT_MISMATCH',
          message: 'Client-supplied company context does not match any active session.',
          details: null,
        });
        return;
      }
      res.json({
        authenticated: false,
        user: null,
        branches: [],
        memberships: [],
        authStatus,
      });
      return;
    }

    const publicUser = toPublicUser(rawUser);
    try {
      const tenantContext = resolveTenantContext(publicUser, snap, config, {
        activeCompanyId: session.activeCompanyId,
        membershipId: session.membershipId,
        membershipVersion: session.membershipVersion,
        revokedAt: session.revokedAt,
      });
      assertNoForgedTenantContext(req, tenantContext);
      const companyRec = (snap.companies ?? []).find((c) => c.id === tenantContext.companyId);
      const scopedUser: PublicUser = {
        ...publicUser,
        role: tenantContext.role,
        roles: [...tenantContext.roles],
        allowedBranchIds: [...tenantContext.allowedBranchIds],
        tenantId: tenantContext.companyId,
        ...(companyRec ? { companyName: companyRec.name } : {}),
        membershipVersion: tenantContext.membershipVersion,
      };
      const repo = new ScopedWorkshopRepository(snap, tenantContext);
      res.json({
        authenticated: true,
        user: scopedUser,
        branches: repo.getBranches(),
        memberships: listUserCompanySummaries(publicUser, snap),
        authStatus,
      });
    } catch (err) {
      if (err instanceof HttpError && err.code === 'FORBIDDEN_TENANT_MISMATCH') {
        res.status(err.status).json({
          code: err.code,
          message: err.message,
          details: err.details,
        });
        return;
      }
      res.json({
        authenticated: false,
        user: null,
        branches: [],
        memberships: [],
        authStatus,
      });
    }
  });

  // GET /api/auth/me
  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser!;
    const snap = store.getSnapshot();
    const rawUser = snap.users.find((u) => u.id === authUser.id);
    const repo = new ScopedWorkshopRepository(snap, getTenantCtx(req, snap));
    res.json({
      user: authUser,
      branches: repo.getBranches(),
      memberships: rawUser ? listUserCompanySummaries(toPublicUser(rawUser), snap) : [],
      authStatus: getAuthProviderStatus(config),
    });
  });

  // GET /api/branches
  app.get('/api/branches', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const snap = store.getSnapshot();
    const repo = new ScopedWorkshopRepository(snap, getTenantCtx(req, snap));
    res.json({ branches: repo.getBranches() });
  });

  // GET /api/templates
  app.get('/api/templates', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const snap = store.getSnapshot();
    res.json({
      templates: snap.evidenceTemplates,
      conditionalPartRequirements: snap.conditionalPartRequirements,
    });
  });

  // GET /api/dashboard
  app.get('/api/dashboard', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser!;
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    const repo = new ScopedWorkshopRepository(snap, ctx);
    const requestedBranch =
      typeof req.query.branchId === 'string' && req.query.branchId.trim() !== ''
        ? req.query.branchId.trim()
        : 'ALL';

    if (requestedBranch !== 'ALL' && !canUserAccessBranchInCompany(snap, ctx, requestedBranch)) {
      res.status(403).json({
        code: 'FORBIDDEN_BRANCH',
        message: `Access denied for branch ${requestedBranch}`,
        details: { allowedBranchIds: ctx.allowedBranchIds },
      });
      return;
    }

    const accessibleBranches = repo.getBranches();
    const branchFilter = requestedBranch === 'ALL' ? null : requestedBranch;
    const scopedJobs = repo.getJobs(branchFilter);
    const activeJobs = scopedJobs.filter(
      (j) => !['DELIVERED', 'CLOSED', 'CANCELLED'].includes(j.stage),
    ).length;
    const pendingApproval = scopedJobs.filter((j) => j.stage === 'ESTIMATED').length;
    const qcPending = scopedJobs.filter((j) => j.stage === 'QC_PENDING').length;
    const delivered = scopedJobs.filter((j) =>
      ['DELIVERED', 'CLOSED'].includes(j.stage),
    ).length;

    const scopedBookingsOpen = repo
      .getBookings(branchFilter)
      .filter((b) => !['JOB_CREATED', 'CANCELLED'].includes(b.status)).length;
    const scopedCustomers = repo.getCustomers(branchFilter).length;
    const scopedVehicles = repo.getVehicles(branchFilter).length;
    const scopedCases =
      requestedBranch === 'ALL'
        ? snap.repairCases.filter((c) =>
            isCaseVisibleToUser(c, authUser, snap.branches, ctx.companyId),
          )
        : snap.repairCases.filter(
            (c) =>
              isCaseVisibleToUser(c, authUser, snap.branches, ctx.companyId) &&
              c.branchId === requestedBranch,
          );
    const scopedInventory = repo.getInventory(branchFilter);
    const allScopedAudit = repo.getAuditLogs(branchFilter);
    const scopedAudit = allScopedAudit.slice(-20).reverse();

    const payload: DashboardSummaryResponse = {
      phase: 5,
      tenantId: ctx.companyId,
      activeBranchFilter: requestedBranch,
      accessibleBranches,
      counts: {
        activeJobs,
        pendingApproval,
        qcPending,
        delivered,
        bookingsOpen: scopedBookingsOpen,
        customers: scopedCustomers,
        vehicles: scopedVehicles,
        repairCasesTotal: scopedCases.length,
        repairCasesEligible: scopedCases.filter(isCaseEligibleForRetrieval).length,
        repairCasesIndexed: scopedCases.filter(
          (c) => isCaseEligibleForRetrieval(c) && isCaseVectorValid(c),
        ).length,
        evidenceTemplates: snap.evidenceTemplates.length,
        inventorySkus: scopedInventory.length,
        auditEvents: allScopedAudit.length,
      },
      seedMeta: snap.seedMeta,
      recentAudit: scopedAudit,
      storeInfo: {
        revision: snap.revision,
        lastSavedAt: snap.lastSavedAt,
        dataDir: config.dataDir,
        evidenceDirReady: store.evidenceDirExists(),
      },
    };

    res.json(payload);
  });

  // GET /api/branding/effective (single shared tenant/branch-aware branding resolver for all authenticated users)
  app.get('/api/branding/effective', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    const repo = new ScopedWorkshopRepository(snap, ctx);
    const accessibleBranches = repo.getBranches();
    const requestedBranch =
      typeof req.query.branchId === 'string' && req.query.branchId.trim() !== '' && req.query.branchId.trim() !== 'ALL'
        ? req.query.branchId.trim()
        : (accessibleBranches[0]?.id ?? ctx.allowedBranchIds[0] ?? 'chennai');

    if (!canUserAccessBranchInCompany(snap, ctx, requestedBranch)) {
      res.status(403).json({
        code: 'FORBIDDEN_BRANCH',
        message: `Access denied for branch ${requestedBranch}`,
        details: { allowedBranchIds: ctx.allowedBranchIds },
      });
      return;
    }

    const branchName = accessibleBranches.find((b) => b.id === requestedBranch)?.name ?? requestedBranch;
    const resolved = buildResolvedBrandingResponse(
      config,
      snap,
      requestedBranch,
      branchName,
      null,
      ctx.companyId,
    );
    res.json(resolved);
  });

  // --- Customers CRUD ---
  app.get('/api/customers', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    if (branchId && branchId !== 'ALL') {
      assertBranchInCompany(snap, ctx, branchId);
    }
    const repo = new ScopedWorkshopRepository(snap, ctx);
    res.json({ customers: repo.getCustomers(branchId || null) });
  });

  app.post(
    '/api/customers',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateCustomerSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid customer payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const ctx = assertRequestedBranch(req, draft, parsed.data.branchId);
          const now = new Date().toISOString();
          const customer: Customer = {
            id: crypto.randomUUID(),
            tenantId: ctx.companyId,
            name: parsed.data.name,
            contact: parsed.data.contact,
            branchId: parsed.data.branchId,
            demo: true,
            createdAt: now,
            updatedAt: now,
            createdBy: authUser.id,
            updatedBy: authUser.id,
          };
          draft.customers.push(customer);
          addAudit(draft, authUser, {
            branchId: customer.branchId,
            action: 'CUSTOMER_CREATED',
            reason: `Created customer ${customer.name} (${customer.id})`,
          });
          return customer;
        });

        res.status(201).json({ customer: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.patch(
    '/api/customers/:id',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = UpdateCustomerSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid customer update', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const customer = draft.customers.find((c) => c.id === id);
          if (!customer) {
            throw new HttpError(404, 'NOT_FOUND', 'Customer not found');
          }
          assertOwnedAndBranch(req, draft, customer, 'Customer');
          if (parsed.data.name !== undefined) customer.name = parsed.data.name;
          if (parsed.data.contact !== undefined) customer.contact = parsed.data.contact;
          customer.updatedAt = new Date().toISOString();
          customer.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: customer.branchId,
            action: 'CUSTOMER_UPDATED',
            reason: `Updated customer ${customer.name} (${customer.id})`,
          });
          return customer;
        });

        res.json({ customer: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Vehicles CRUD ---
  app.get('/api/vehicles', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    if (branchId && branchId !== 'ALL') {
      assertBranchInCompany(snap, ctx, branchId);
    }
    const repo = new ScopedWorkshopRepository(snap, ctx);
    res.json({ vehicles: repo.getVehicles(branchId || null) });
  });

  app.post(
    '/api/vehicles',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateVehicleSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid vehicle payload', parsed.error.flatten());
        }

        const normalizedReg = normalizeRegistration(parsed.data.registration);
        const { result } = await store.mutate((draft) => {
          const ctx = assertRequestedBranch(req, draft, parsed.data.branchId);
          const customer = draft.customers.find((c) => c.id === parsed.data.customerId);
          if (!customer) {
            throw new HttpError(404, 'CUSTOMER_NOT_FOUND', 'Selected customer not found');
          }
          assertCompanyOwnership(draft, ctx, customer, 'Customer');
          if (customer.branchId !== parsed.data.branchId) {
            throw new HttpError(422, 'BRANCH_MISMATCH', 'Vehicle branch must match customer branch');
          }
          const duplicate = draft.vehicles.find(
            (v) =>
              recordBelongsToCompany(draft, ctx.companyId, v, {
                allowSingleTenantLegacyFallback: ctx.isLegacySingleTenant,
              }) && normalizeRegistration(v.registration) === normalizedReg,
          );
          if (duplicate) {
            throw new HttpError(
              409,
              'DUPLICATE_REGISTRATION',
              `Vehicle registration ${normalizedReg} is already registered.`,
              { existingVehicleId: duplicate.id },
            );
          }

          const now = new Date().toISOString();
          const vehicle: Vehicle = {
            id: crypto.randomUUID(),
            tenantId: ctx.companyId,
            customerId: customer.id,
            branchId: parsed.data.branchId,
            registration: normalizedReg,
            make: parsed.data.make,
            model: parsed.data.model,
            year: parsed.data.year,
            engineVariant: parsed.data.engineVariant,
            fuel: parsed.data.fuel,
            demo: true,
            createdAt: now,
            updatedAt: now,
            createdBy: authUser.id,
            updatedBy: authUser.id,
          };
          draft.vehicles.push(vehicle);
          addAudit(draft, authUser, {
            branchId: vehicle.branchId,
            action: 'VEHICLE_CREATED',
            reason: `Registered ${vehicle.year} ${vehicle.make} ${vehicle.model} (${vehicle.registration})`,
          });
          return vehicle;
        });

        res.status(201).json({ vehicle: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.patch(
    '/api/vehicles/:id',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = UpdateVehicleSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid vehicle update', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const vehicle = draft.vehicles.find((v) => v.id === id);
          if (!vehicle) {
            throw new HttpError(404, 'NOT_FOUND', 'Vehicle not found');
          }
          const ctx = assertOwnedAndBranch(req, draft, vehicle, 'Vehicle');

          if (parsed.data.registration !== undefined) {
            const norm = normalizeRegistration(parsed.data.registration);
            const dup = draft.vehicles.find(
              (v) =>
                v.id !== id &&
                recordBelongsToCompany(draft, ctx.companyId, v, {
                  allowSingleTenantLegacyFallback: ctx.isLegacySingleTenant,
                }) &&
                normalizeRegistration(v.registration) === norm,
            );
            if (dup) {
              throw new HttpError(
                409,
                'DUPLICATE_REGISTRATION',
                `Vehicle registration ${norm} is already registered.`,
              );
            }
            vehicle.registration = norm;
          }
          if (parsed.data.make !== undefined) vehicle.make = parsed.data.make;
          if (parsed.data.model !== undefined) vehicle.model = parsed.data.model;
          if (parsed.data.year !== undefined) vehicle.year = parsed.data.year;
          if (parsed.data.engineVariant !== undefined) vehicle.engineVariant = parsed.data.engineVariant;
          if (parsed.data.fuel !== undefined) vehicle.fuel = parsed.data.fuel;
          vehicle.updatedAt = new Date().toISOString();
          vehicle.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: vehicle.branchId,
            action: 'VEHICLE_UPDATED',
            reason: `Updated vehicle ${vehicle.registration} (${vehicle.id})`,
          });
          return vehicle;
        });

        res.json({ vehicle: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/vehicles/:id/history (Full connected service history for a vehicle; company + branch-isolated)
  app.get(
    '/api/vehicles/:id/history',
    requireAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const id = getParamId(req);
        const snap = store.getSnapshot();
        const vehicle = snap.vehicles.find((v) => v.id === id);
        if (!vehicle) {
          throw new HttpError(404, 'NOT_FOUND', 'Vehicle not found');
        }
        const ctx = assertOwnedAndBranch(req, snap, vehicle, 'Vehicle');
        const customer =
          snap.customers.find(
            (c) =>
              c.id === vehicle.customerId &&
              recordBelongsToCompany(snap, ctx.companyId, c, {
                allowSingleTenantLegacyFallback: ctx.isLegacySingleTenant,
              }),
          ) ?? null;
        const jobs = buildVehicleHistory(snap, vehicle.id);
        res.json({ vehicle, customer, jobs });
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Bookings, Check-in, Inspection, Job Card Creation ---
  app.get('/api/bookings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    if (branchId && branchId !== 'ALL') {
      assertBranchInCompany(snap, ctx, branchId);
    }
    const repo = new ScopedWorkshopRepository(snap, ctx);
    const bookings = repo.getBookings(branchId || null).slice().reverse();
    res.json({ bookings });
  });

  app.post(
    '/api/bookings',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateBookingSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid booking payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const ctx = assertRequestedBranch(req, draft, parsed.data.branchId);
          const customer = draft.customers.find((c) => c.id === parsed.data.customerId);
          const vehicle = draft.vehicles.find((v) => v.id === parsed.data.vehicleId);
          if (!customer || !vehicle) {
            throw new HttpError(404, 'NOT_FOUND', 'Customer or vehicle not found');
          }
          assertCompanyOwnership(draft, ctx, customer, 'Customer');
          assertCompanyOwnership(draft, ctx, vehicle, 'Vehicle');
          if (customer.branchId !== parsed.data.branchId || vehicle.branchId !== parsed.data.branchId) {
            throw new HttpError(422, 'BRANCH_MISMATCH', 'Customer and vehicle must belong to booking branch');
          }
          if (vehicle.customerId !== customer.id) {
            throw new HttpError(422, 'CUSTOMER_VEHICLE_MISMATCH', 'Selected vehicle does not belong to selected customer');
          }

          let repeatOfJobId: string | null = null;
          let linkedPrevDisplayNumber: string | null = null;
          if (parsed.data.repeatOfJobId) {
            const prevJob = draft.jobs.find((j) => j.id === parsed.data.repeatOfJobId);
            if (!prevJob) {
              throw new HttpError(404, 'PREVIOUS_JOB_NOT_FOUND', 'Referenced previous job for follow-up link was not found');
            }
            assertCompanyOwnership(draft, ctx, prevJob, 'Previous job');
            if (!canUserAccessBranchInCompany(draft, ctx, prevJob.branchId)) {
              throw new HttpError(403, 'FORBIDDEN_BRANCH', `Access denied for prior job branch ${prevJob.branchId}`);
            }
            if (
              prevJob.vehicleId !== vehicle.id ||
              prevJob.customerId !== customer.id ||
              prevJob.branchId !== parsed.data.branchId
            ) {
              throw new HttpError(
                422,
                'REPEAT_VEHICLE_MISMATCH',
                'Previous job referenced for follow-up booking must belong to the same customer, vehicle, and branch',
              );
            }
            if (!['DELIVERED', 'CLOSED'].includes(prevJob.stage)) {
              throw new HttpError(
                422,
                'PREVIOUS_JOB_NOT_DELIVERED',
                `Only a delivered or closed job card can be linked as a prior repair (current stage: ${prevJob.stage}).`,
              );
            }
            repeatOfJobId = prevJob.id;
            linkedPrevDisplayNumber = prevJob.displayNumber;
          }

          const now = new Date().toISOString();
          const bookingId = crypto.randomUUID();
          const serviceScope = parsed.data.serviceType ?? ALL_SERVICES_SCOPE;
          const setupTrace = resolveEffectiveSetupWithTrace(
            draft,
            parsed.data.branchId,
            parsed.data.serviceType ?? null,
            { companyId: ctx.companyId },
          );
          const effectiveSetup = setupTrace.effective;
          const bookingManifest = createInitialBookingManifest({
            trace: setupTrace,
            tenantId: ctx.companyId,
            branchId: parsed.data.branchId,
            serviceType: serviceScope,
            bookingId,
            actorId: authUser.id,
            now,
          });
          if (!Array.isArray(draft.configManifests)) {
            draft.configManifests = [];
          }
          draft.configManifests.push(bookingManifest);

          const booking: Booking = {
            id: bookingId,
            customerId: customer.id,
            vehicleId: vehicle.id,
            branchId: parsed.data.branchId,
            ...(parsed.data.serviceType ? { serviceType: parsed.data.serviceType } : {}),
            appointmentAt: parsed.data.appointmentAt || now,
            ...(parsed.data.preferredDeliveryAt !== undefined
              ? { preferredDeliveryAt: parsed.data.preferredDeliveryAt }
              : {}),
            complaint: parsed.data.complaint,
            ...(parsed.data.complaintDetails
              ? { complaintDetails: parsed.data.complaintDetails }
              : {}),
            ...(parsed.data.symptomDuration
              ? { symptomDuration: parsed.data.symptomDuration }
              : {}),
            walkIn: parsed.data.walkIn,
            status: 'BOOKED',
            checkedInAt: null,
            checkedInBy: null,
            inspection: null,
            intakeAttachments: [],
            jobId: null,
            repeatOfJobId,
            setupVersionId: effectiveSetup.setupVersionId,
            setupVersionNumber: effectiveSetup.setupVersionNumber,
            setupSeriesName: effectiveSetup.setupSeriesName,
            setupSnapshot: effectiveSetup.isStandardBaseline ? null : effectiveSetup,
            configManifestId: bookingManifest.manifestId,
            demo: true,
            createdAt: now,
            updatedAt: now,
            createdBy: authUser.id,
            updatedBy: authUser.id,
          };
          draft.bookings.push(booking);
          addAudit(draft, authUser, {
            branchId: booking.branchId,
            action: booking.walkIn ? 'WALKIN_BOOKING_CREATED' : 'BOOKING_CREATED',
            afterStage: 'BOOKED',
            reason: `${booking.walkIn ? 'Walk-in' : 'Scheduled'} booking created for ${vehicle.registration}${linkedPrevDisplayNumber ? ` (linked follow-up of ${linkedPrevDisplayNumber})` : ''}`,
          });
          return booking;
        });

        res.status(201).json({ booking: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.patch(
    '/api/bookings/:id',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = UpdateBookingSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid booking update', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const booking = draft.bookings.find((b) => b.id === id);
          if (!booking) throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
          assertOwnedAndBranch(req, draft, booking, 'Booking');
          if (booking.status === 'JOB_CREATED' || booking.status === 'CANCELLED') {
            throw new HttpError(409, 'INVALID_STAGE', `Cannot edit booking in status ${booking.status}`);
          }
          if (parsed.data.serviceType !== undefined) booking.serviceType = parsed.data.serviceType;
          if (parsed.data.appointmentAt !== undefined) booking.appointmentAt = parsed.data.appointmentAt;
          if (parsed.data.preferredDeliveryAt !== undefined) {
            booking.preferredDeliveryAt = parsed.data.preferredDeliveryAt;
          }
          if (parsed.data.complaint !== undefined) booking.complaint = parsed.data.complaint;
          if (parsed.data.complaintDetails !== undefined) {
            booking.complaintDetails = parsed.data.complaintDetails;
          }
          if (parsed.data.symptomDuration !== undefined) {
            booking.symptomDuration = parsed.data.symptomDuration;
          }
          booking.updatedAt = new Date().toISOString();
          booking.updatedBy = authUser.id;
          addAudit(draft, authUser, {
            branchId: booking.branchId,
            action: 'BOOKING_UPDATED',
            reason: `Updated booking ${booking.id}`,
          });
          return booking;
        });

        res.json({ booking: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/bookings/:id/check-in',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const { result } = await store.mutate((draft) => {
          const booking = draft.bookings.find((b) => b.id === id);
          if (!booking) throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
          assertOwnedAndBranch(req, draft, booking, 'Booking');
          if (booking.status !== 'BOOKED') {
            throw new HttpError(409, 'INVALID_STAGE', `Booking must be BOOKED to check in (current: ${booking.status})`);
          }
          const now = new Date().toISOString();
          booking.status = 'CHECKED_IN';
          booking.checkedInAt = now;
          booking.checkedInBy = authUser.id;
          booking.updatedAt = now;
          booking.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: booking.branchId,
            action: 'VEHICLE_CHECKED_IN',
            beforeStage: 'BOOKED',
            afterStage: 'CHECKED_IN',
            reason: `Checked in vehicle for booking ${booking.id}`,
          });
          return booking;
        });

        res.json({ booking: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/bookings/:id/inspect',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER', 'TECHNICIAN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = InspectBookingSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid inspection payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const booking = draft.bookings.find((b) => b.id === id);
          if (!booking) throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
          assertOwnedAndBranch(req, draft, booking, 'Booking');
          if (booking.status !== 'CHECKED_IN') {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Booking must be CHECKED_IN before initial inspection (current: ${booking.status})`,
            );
          }

          const now = new Date().toISOString();
          const pinnedVersionId = booking.setupVersionId ?? null;
          if (
            parsed.data.expectedSetupVersionId !== undefined &&
            (parsed.data.expectedSetupVersionId ?? null) !== pinnedVersionId
          ) {
            throw new HttpError(
              409,
              'SETUP_VERSION_MISMATCH',
              'This booking is pinned to a different setup version. Reload the intake form and try again.',
              { expected: parsed.data.expectedSetupVersionId, pinned: pinnedVersionId },
            );
          }

          const existingAttachments = booking.intakeAttachments ?? [];
          const pinnedSnapshot = getPinnedSnapshotForRecord(draft, booking);
          const customFieldValues = validateCustomFieldValuesForSection({
            snapshot: pinnedSnapshot,
            section: 'INTAKE',
            inputs: parsed.data.customFieldValues,
            actorId: authUser.id,
            now,
            enforceRequired: true,
            bookingAttachments: existingAttachments,
            state: draft,
            branchId: booking.branchId,
            actorUser: authUser,
          });
          const customChecklistValues = validateCustomChecklistValues({
            snapshot: pinnedSnapshot,
            inputs: parsed.data.customChecklistValues,
            actorId: authUser.id,
            now,
            enforceRequired: true,
          });
          booking.inspection = {
            odometerKm: parsed.data.odometerKm,
            fuelLevel: parsed.data.fuelLevel,
            notes: parsed.data.notes,
            ...(parsed.data.existingCondition
              ? { existingCondition: parsed.data.existingCondition }
              : {}),
            ...(parsed.data.damageNotes ? { damageNotes: parsed.data.damageNotes } : {}),
            ...(parsed.data.checklist && parsed.data.checklist.length > 0
              ? { checklist: parsed.data.checklist }
              : {}),
            ...(existingAttachments.length > 0 ? { attachments: existingAttachments } : {}),
            ...(customFieldValues.length > 0 ? { customFieldValues } : {}),
            ...(customChecklistValues.length > 0 ? { customChecklistValues } : {}),
            inspectedAt: now,
            inspectedBy: authUser.id,
          };
          booking.status = 'INSPECTED';
          booking.updatedAt = now;
          booking.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: booking.branchId,
            action: 'INITIAL_INSPECTION_RECORDED',
            beforeStage: 'CHECKED_IN',
            afterStage: 'INSPECTED',
            reason: `Recorded initial inspection (${parsed.data.odometerKm} km) for booking ${booking.id}`,
          });
          return booking;
        });

        res.json({ booking: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/bookings/:id/attachments (optional intake photo attachments stored in private evidenceDir)
  app.post(
    '/api/bookings/:id/attachments',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER', 'TECHNICIAN'),
    runSingleEvidenceUpload,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      let storedFilenameToCleanup: string | null = null;
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const snap = store.getSnapshot();
        const booking = snap.bookings.find((b) => b.id === id);
        if (!booking) {
          throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
        }
        assertOwnedAndBranch(req, snap, booking, 'Booking');
        if (booking.status === 'CANCELLED') {
          throw new HttpError(409, 'INVALID_STAGE', 'Cannot attach intake media to a cancelled booking');
        }
        if (!req.file) {
          throw new HttpError(400, 'FILE_REQUIRED', 'PNG or JPEG image file is required for intake attachment');
        }

        const prepared = await validateAndDecodeUploadedImage(
          req.file.buffer,
          req.file.originalname,
        );
        const ext = prepared.detectedMime === 'image/png' ? 'png' : 'jpg';
        const storedFilename = `intake-${crypto.randomUUID()}.${ext}`;
        await savePrivateEvidenceFile(config, storedFilename, req.file.buffer);
        storedFilenameToCleanup = storedFilename;

        const caption =
          typeof req.body?.caption === 'string' && req.body.caption.trim()
            ? req.body.caption.trim().slice(0, 300)
            : undefined;

        const { result } = await store.mutate((draft) => {
          const dBooking = draft.bookings.find((b) => b.id === id);
          if (!dBooking) throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
          const now = new Date().toISOString();
          const att: IntakeAttachment = {
            id: crypto.randomUUID(),
            originalFilename: prepared.safeOriginalFilename,
            storedFilename,
            sha256: prepared.sha256,
            detectedMime: prepared.detectedMime,
            byteSize: prepared.byteSize,
            ...(caption ? { caption } : {}),
            uploadedAt: now,
            uploadedBy: authUser.id,
          };
          if (!Array.isArray(dBooking.intakeAttachments)) {
            dBooking.intakeAttachments = [];
          }
          dBooking.intakeAttachments.push(att);
          if (dBooking.inspection) {
            dBooking.inspection.attachments = [...dBooking.intakeAttachments];
          }
          dBooking.updatedAt = now;
          dBooking.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: dBooking.branchId,
            action: 'INTAKE_ATTACHMENT_ADDED',
            jobId: dBooking.jobId,
            reason: `Attached intake photo ${att.originalFilename} to booking ${dBooking.id}`,
          });
          return { booking: dBooking, attachment: att };
        });

        storedFilenameToCleanup = null;
        res.status(201).json(result);
      } catch (err) {
        if (storedFilenameToCleanup) {
          await deletePrivateEvidenceFileQuietly(config, storedFilenameToCleanup);
        }
        next(err);
      }
    },
  );

  // GET /api/bookings/:id/attachments/:attId/file (authenticated + branch isolation + SHA-256 verification)
  app.get(
    '/api/bookings/:id/attachments/:attId/file',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const bookingId = getParamId(req, 'id');
        const attId = getParamId(req, 'attId');
        const snap = store.getSnapshot();
        const booking = snap.bookings.find((b) => b.id === bookingId);
        if (!booking) throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
        assertOwnedAndBranch(req, snap, booking, 'Booking');

        const att =
          booking.intakeAttachments?.find((a) => a.id === attId) ??
          booking.inspection?.attachments?.find((a) => a.id === attId);
        if (!att) {
          throw new HttpError(404, 'NOT_FOUND', 'Intake attachment not found');
        }

        const safePath = resolveSafeEvidencePath(config, att.storedFilename);
        if (!fs.existsSync(safePath)) {
          throw new HttpError(404, 'ATTACHMENT_MISSING', 'Intake attachment binary missing from storage');
        }
        const bytes = await fs.promises.readFile(safePath);
        const actualSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        if (actualSha256 !== att.sha256) {
          throw new HttpError(409, 'INTEGRITY_MISMATCH', 'Intake attachment SHA-256 digest mismatch');
        }

        res.setHeader('Content-Type', att.detectedMime);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', `inline; filename="${att.storedFilename}"`);
        res.send(bytes);
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/bookings/:id/job-card',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const { result } = await store.mutate((draft) => {
          const booking = draft.bookings.find((b) => b.id === id);
          if (!booking) throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
          const ctx = assertOwnedAndBranch(req, draft, booking, 'Booking');
          if (booking.jobId) {
            throw new HttpError(409, 'JOB_ALREADY_EXISTS', 'A job card has already been created for this booking', {
              jobId: booking.jobId,
            });
          }
          if (booking.status !== 'INSPECTED') {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Booking must complete check-in and initial inspection before job card creation (current: ${booking.status})`,
            );
          }

          const now = new Date().toISOString();
          const job: JobCard = {
            id: crypto.randomUUID(),
            tenantId: ctx.companyId,
            displayNumber: nextJobDisplayNumber(draft, ctx.companyId),
            bookingId: booking.id,
            branchId: booking.branchId,
            customerId: booking.customerId,
            vehicleId: booking.vehicleId,
            ...(booking.serviceType ? { serviceType: booking.serviceType } : {}),
            complaint: booking.complaint,
            ...(booking.complaintDetails ? { complaintDetails: booking.complaintDetails } : {}),
            ...(booking.symptomDuration ? { symptomDuration: booking.symptomDuration } : {}),
            preferredAppointmentAt: booking.appointmentAt,
            preferredDeliveryAt: booking.preferredDeliveryAt ?? null,
            intakeOdometerKm: booking.inspection?.odometerKm ?? null,
            intakeFuelLevel: booking.inspection?.fuelLevel ?? null,
            dtc: [],
            diagnosis: '',
            actualCause: '',
            repairSummary: '',
            stage: 'JOB_CREATED',
            estimateVersion: 0,
            estimate: null,
            estimateHistory: [],
            assignedTechnicianId: null,
            bay: null,
            partsMode: 'UNSET',
            taskIds: [],
            approval: null,
            approvalHistory: [],
            qcReviewId: null,
            invoiceId: null,
            deliveredAt: null,
            repeatOfJobId: booking.repeatOfJobId ?? null,
            ...(booking.setupVersionId !== undefined ? { setupVersionId: booking.setupVersionId } : {}),
            ...(booking.setupVersionNumber !== undefined
              ? { setupVersionNumber: booking.setupVersionNumber }
              : {}),
            ...(booking.setupSeriesName !== undefined
              ? { setupSeriesName: booking.setupSeriesName }
              : {}),
            ...(booking.setupSnapshot !== undefined ? { setupSnapshot: booking.setupSnapshot } : {}),
            ...(booking.configManifestId
              ? {
                  configManifestId: booking.configManifestId,
                  manifestHistoryIds: [booking.configManifestId],
                }
              : {}),
            revision: 1,
            demo: true,
            createdAt: now,
            updatedAt: now,
            createdBy: authUser.id,
            updatedBy: authUser.id,
          };

          draft.jobs.push(job);
          booking.status = 'JOB_CREATED';
          booking.jobId = job.id;
          booking.updatedAt = now;
          booking.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'JOB_CARD_CREATED',
            jobId: job.id,
            beforeStage: 'INSPECTED',
            afterStage: 'JOB_CREATED',
            reason: `Created connected job card ${job.displayNumber} from booking ${booking.id}`,
          });

          return { booking, job };
        });

        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Job Cards & Connected Workflow ---
  app.get('/api/jobs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const stage = typeof req.query.stage === 'string' ? req.query.stage.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    if (branchId && branchId !== 'ALL') {
      assertBranchInCompany(snap, ctx, branchId);
    }

    const repo = new ScopedWorkshopRepository(snap, ctx);
    const jobs = repo
      .getJobs(branchId || null)
      .filter((j) => !stage || stage === 'ALL' || j.stage === stage)
      .map((j) => buildJobListItem(snap, j))
      .filter((item) => {
        if (!q) return true;
        return (
          item.displayNumber.toLowerCase().includes(q) ||
          item.customerName.toLowerCase().includes(q) ||
          item.vehicleRegistration.toLowerCase().includes(q) ||
          item.vehicleSummary.toLowerCase().includes(q) ||
          item.complaint.toLowerCase().includes(q)
        );
      })
      .reverse();

    res.json({ jobs });
  });

  app.get('/api/jobs/:id', requireAuth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = getParamId(req);
      const snap = store.getSnapshot();
      const job = snap.jobs.find((j) => j.id === id);
      if (!job) {
        res.status(404).json({ code: 'NOT_FOUND', message: 'Job card not found', details: null });
        return;
      }
      assertOwnedAndBranch(req, snap, job, 'Job card');
      const integrityBlockers = await collectJobIntegrityBlockers(config, snap, job);
      res.json(buildJobDetail(snap, job, integrityBlockers));
    } catch (err) {
      next(err);
    }
  });

  // Phase 7A: GET /api/jobs/:id/passport (read-only Digital Repair Passport; authenticated + branch-isolated + live SHA-256 verification)
  app.get(
    '/api/jobs/:id/passport',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const snap = store.getSnapshot();
        const job = snap.jobs.find((j) => j.id === id);
        if (!job) {
          throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        }
        const ctx = assertOwnedAndBranch(req, snap, job, 'Job card');

        const customer = snap.customers.find((c) => c.id === job.customerId) ?? null;
        const vehicle = snap.vehicles.find((v) => v.id === job.vehicleId) ?? null;
        if (!customer || !vehicle) {
          throw new HttpError(404, 'RELATED_RECORD_MISSING', 'Customer or vehicle record missing for this job.');
        }

        const booking = snap.bookings.find((b) => b.id === job.bookingId) ?? null;
        const branch = snap.branches.find((b) => b.id === job.branchId) ?? null;
        const tasks = snap.tasks.filter((t) => job.taskIds.includes(t.id));
        const requirements = snap.jobRequirements.filter((r) => r.jobId === job.id);
        const allJobEvidence = snap.evidence
          .filter((e) => e.jobId === job.id)
          .slice()
          .sort((a, b) => a.version - b.version || a.uploadedAt.localeCompare(b.uploadedAt));
        const reservations = snap.reservations.filter((r) => r.jobId === job.id);

        const qcReview = job.qcReviewId
          ? snap.qcReviews.find((q) => q.id === job.qcReviewId) ?? null
          : snap.qcReviews
              .filter((q) => q.jobId === job.id)
              .slice()
              .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0] ?? null;

        const invoice = job.invoiceId
          ? snap.invoices.find((i) => i.id === job.invoiceId) ?? null
          : snap.invoices.find((i) => i.jobId === job.id) ?? null;

        const delivery = snap.deliveries.find((d) => d.jobId === job.id) ?? null;
        const fbList = snap.feedback
          .filter((f) => f.jobId === job.id)
          .slice()
          .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
        const latestFeedback = fbList[0] ?? null;
        const publishedCase = snap.repairCases.find((c) => c.sourceJobId === job.id) ?? null;
        const auditLogsCount = snap.auditLogs.filter((a) => a.jobId === job.id).length;

        const userDisplayName = (userId: string | null | undefined): string | null => {
          if (!userId) return null;
          const found = snap.users.find((u) => u.id === userId);
          return found ? found.displayName : null;
        };

        const snapshotEvIds = new Set<string>(
          (qcReview?.evidenceSnapshotHashes ?? []).map((h) => h.evidenceId),
        );
        const reqById = new Map(requirements.map((r) => [r.id, r]));

        const integrityIssues: RepairPassportIntegrityIssue[] = [];
        const evidenceItemsByTask = new Map<string, RepairPassportEvidenceItem[]>();
        let totalAttemptCount = 0;
        let rejectedOrSupersededCount = 0;

        for (const ev of allJobEvidence) {
          totalAttemptCount += 1;
          const reqItem = reqById.get(ev.requirementId) ?? null;
          const isActiveAttempt = reqItem?.activeEvidenceId === ev.id;
          const isAcceptedSnapshot =
            snapshotEvIds.size > 0
              ? snapshotEvIds.has(ev.id)
              : Boolean(isActiveAttempt && ev.validationStatus === 'PASSED');

          if (!isAcceptedSnapshot) {
            rejectedOrSupersededCount += 1;
          }

          let integrityStatus: RepairPassportEvidenceItem['integrity']['status'] = 'NOT_APPLICABLE';
          let integrityMessage = 'Record-based verification (no binary file attached).';
          let fileUrl: string | null = null;
          const hasFile = Boolean(ev.storedFilename && ev.sha256);

          if (hasFile) {
            const check = await verifyEvidenceFileIntegrity(config, ev);
            if (check.ok) {
              integrityStatus = 'VERIFIED';
              integrityMessage = 'File present and SHA-256 checksum matches stored record.';
              fileUrl = `/api/evidence/${encodeURIComponent(ev.id)}/file`;
            } else {
              integrityStatus = check.code === 'MISSING' ? 'MISSING' : 'INTEGRITY_MISMATCH';
              integrityMessage =
                check.code === 'MISSING'
                  ? 'Evidence unavailable: stored file is missing from private storage.'
                  : 'Integrity check failed: stored file SHA-256 checksum does not match the delivery record.';
              if (isAcceptedSnapshot) {
                integrityIssues.push({
                  evidenceId: ev.id,
                  taskId: ev.taskId,
                  requirementType: ev.requirementType,
                  status: integrityStatus,
                  message: integrityMessage,
                });
              }
            }
          }

          const mapped: RepairPassportEvidenceItem = {
            id: ev.id,
            requirementId: ev.requirementId,
            taskId: ev.taskId,
            requirementType: ev.requirementType,
            label: reqItem?.label ?? ev.requirementType,
            version: ev.version,
            estimateVersion: ev.estimateVersion,
            validationStatus: ev.validationStatus,
            isAcceptedSnapshot,
            isActiveAttempt,
            hasFile,
            detectedMime: ev.detectedMime,
            originalFilename: ev.originalFilename,
            byteSize: ev.byteSize,
            metrics: ev.metrics,
            confidence: ev.confidence,
            decodedValue: ev.decodedValue,
            matchedSkus: ev.matchedSkus ?? [],
            reason: ev.reason,
            syntheticFixture: ev.syntheticFixture,
            uploadedAt: ev.uploadedAt,
            uploadedByName: userDisplayName(ev.uploadedBy),
            uploadedByRole: ev.uploadedByRole,
            integrity: {
              status: integrityStatus,
              message: integrityMessage,
            },
            fileUrl,
          };

          const existingList = evidenceItemsByTask.get(ev.taskId) ?? [];
          existingList.push(mapped);
          evidenceItemsByTask.set(ev.taskId, existingList);
        }

        const passportTasks: RepairPassportTaskItem[] = tasks.map((t) => {
          const allForTask = evidenceItemsByTask.get(t.id) ?? [];
          const acceptedEvidence = allForTask.filter((item) => item.isAcceptedSnapshot);
          const attemptHistory = allForTask.filter((item) => !item.isAcceptedSnapshot);
          const issuedParts = reservations
            .filter((r) => r.taskId === t.id && r.state === 'ISSUED')
            .map((r) => ({
              sku: r.sku,
              qty: r.qty,
              issuedAt: r.createdAt ?? null,
            }));

          return {
            id: t.id,
            repairType: t.repairType,
            description: t.description,
            status: t.status,
            actualWork: t.actualWork?.trim() ? t.actualWork : null,
            requiredParts: t.requiredParts ?? [],
            issuedParts,
            partsConsumed: t.partsConsumed ?? [],
            completedAt: t.completedAt ?? null,
            completedByName: userDisplayName(t.completedBy),
            acceptedEvidence,
            attemptHistory,
            ...(t.customTaskValues?.length ? { customTaskValues: t.customTaskValues } : {}),
            ...(t.taskChecklistValues?.length ? { taskChecklistValues: t.taskChecklistValues } : {}),
            ...(t.taskConfigSnapshot?.appliedPackageNames?.length
              ? { appliedPackageNames: t.taskConfigSnapshot.appliedPackageNames }
              : {}),
          };
        });

        const requiredReqs = requirements.filter((r) => r.required);
        const nonQcRequiredReqs = requiredReqs.filter((r) => r.type !== 'QC_SUPERVISOR');
        const qcRequiredReqs = requiredReqs.filter((r) => r.type === 'QC_SUPERVISOR');

        const acceptedTaskProofCount = nonQcRequiredReqs.filter((r) => {
          if (qcReview?.evidenceSnapshotHashes?.length) {
            return qcReview.evidenceSnapshotHashes.some(
              (h) => h.requirementId === r.id && allJobEvidence.some((e) => e.id === h.evidenceId && e.validationStatus === 'PASSED'),
            );
          }
          return r.validationStatus === 'PASSED';
        }).length;

        const qcSignOffPassedCount = qcReview?.decision === 'APPROVED'
          ? qcRequiredReqs.length
          : qcRequiredReqs.filter((r) => r.validationStatus === 'PASSED').length;

        const acceptedMandatoryCount = acceptedTaskProofCount + qcSignOffPassedCount;
        const totalMandatoryCount = nonQcRequiredReqs.length + qcRequiredReqs.length;
        const proofDenominatorLabel = `${acceptedTaskProofCount} / ${nonQcRequiredReqs.length} task proof(s) from ${qcReview ? 'QC snapshot' : 'active record'} + ${qcSignOffPassedCount} / ${qcRequiredReqs.length} QC sign-off(s)`;

        const isDelivered = Boolean(delivery || ['DELIVERED', 'CLOSED'].includes(job.stage));
        const missingDataFields: string[] = [];
        const complaintDetailsVal = job.complaintDetails?.trim() || booking?.complaintDetails?.trim() || null;
        const symptomDurationVal = job.symptomDuration?.trim() || booking?.symptomDuration?.trim() || null;
        const odometerKmVal = booking?.inspection?.odometerKm ?? job.intakeOdometerKm ?? null;
        const fuelLevelVal = booking?.inspection?.fuelLevel ?? job.intakeFuelLevel ?? null;
        const existingConditionVal = booking?.inspection?.existingCondition?.trim() || null;
        const damageNotesVal = booking?.inspection?.damageNotes?.trim() || null;
        const inspectionNotesVal = booking?.inspection?.notes?.trim() || null;
        const dtcList = job.dtc ?? [];
        const symptomsList = job.structuredSymptoms ?? [];
        const beforeAfterVal = job.repairSummary?.trim()
          ? (qcReview?.beforeAfterFindings?.trim() || null)
          : (qcReview?.beforeAfterFindings?.trim() || null);

        if (!complaintDetailsVal) missingDataFields.push('Detailed complaint notes');
        if (!symptomDurationVal) missingDataFields.push('Symptom duration');
        if (odometerKmVal === null) missingDataFields.push('Intake odometer reading');
        if (!fuelLevelVal) missingDataFields.push('Intake fuel level');
        if (dtcList.length === 0) missingDataFields.push('Diagnostic trouble codes (DTCs)');
        if (symptomsList.length === 0) missingDataFields.push('Structured symptoms');
        if (!beforeAfterVal) missingDataFields.push('Before / after comparison summary');

        const snapshotDisclosures: string[] = [];
        if (integrityIssues.length > 0) {
          snapshotDisclosures.push(
            `${integrityIssues.length} accepted evidence file(s) failed live availability or SHA-256 verification. Historical delivery metadata is preserved; report evidence is incomplete.`,
          );
        }
        if (!delivery && ['DELIVERED', 'CLOSED'].includes(job.stage)) {
          snapshotDisclosures.push(
            'Delivery handover snapshot record is missing for this older delivered job.',
          );
        }
        if (isDelivered && !qcReview) {
          snapshotDisclosures.push(
            'Independent QC snapshot record is not attached to this job.',
          );
        }
        if (!isDelivered) {
          snapshotDisclosures.push(
            'This job card has not been delivered yet. Passport displays current persisted progress only.',
          );
        }

        const linkedFollowUpJobs = snap.jobs
          .filter(
            (other) =>
              other.id !== job.id &&
              other.repeatOfJobId === job.id &&
              recordBelongsToCompany(snap, ctx.companyId, other, {
                allowSingleTenantLegacyFallback: ctx.isLegacySingleTenant,
              }) &&
              canUserAccessBranchInCompany(snap, ctx, other.branchId),
          )
          .map((other) => ({
            jobId: other.id,
            displayNumber: other.displayNumber,
            branchId: other.branchId,
            stage: other.stage,
            complaint: other.complaint,
            createdAt: other.createdAt,
            deliveredAt: other.deliveredAt ?? null,
            repeatAssessment: other.repeatAssessment
              ? {
                  outcome: other.repeatAssessment.outcome,
                  reason: other.repeatAssessment.reason,
                  investigationRef: other.repeatAssessment.investigationRef,
                  assessedByName: other.repeatAssessment.assessedByName,
                  assessedAt: other.repeatAssessment.assessedAt,
                  flaggedCaseId: other.repeatAssessment.flaggedCaseId,
                }
              : null,
          }));

        const priorJob = job.repeatOfJobId
          ? snap.jobs.find(
              (other) =>
                other.id === job.repeatOfJobId &&
                recordBelongsToCompany(snap, ctx.companyId, other, {
                  allowSingleTenantLegacyFallback: ctx.isLegacySingleTenant,
                }) &&
                canUserAccessBranchInCompany(snap, ctx, other.branchId),
            ) ?? null
          : null;

        let followUpLabel = 'No follow-up recorded';
        if (publishedCase?.repeatComplaint) {
          followUpLabel = 'Repeat Complaint Flagged (Case Under Review)';
        } else if (linkedFollowUpJobs.some((lj) => lj.repeatAssessment?.outcome === 'DIFFERENT_FAULT')) {
          followUpLabel = 'Follow-up assessed: Different fault';
        } else if (linkedFollowUpJobs.some((lj) => lj.repeatAssessment?.outcome === 'INCONCLUSIVE')) {
          followUpLabel = 'Follow-up assessed: Inconclusive (review pending)';
        } else if (linkedFollowUpJobs.length > 0) {
          followUpLabel = `Linked follow-up visit open (${linkedFollowUpJobs.length})`;
        } else if (latestFeedback?.recurringComplaintStatus === 'CONFIRMED_REPEAT') {
          followUpLabel = 'Repeat complaint reported';
        } else if (latestFeedback?.recurringComplaintStatus === 'MONITORING') {
          followUpLabel = 'Monitoring follow-up';
        } else if (latestFeedback?.recurringComplaintStatus === 'RESOLVED') {
          followUpLabel = 'Follow-up resolved';
        }

        const intakeAttachmentsLookup = [
          ...(booking?.intakeAttachments ?? []),
          ...(booking?.inspection?.attachments ?? []),
        ];
        const intakePhotoItems: import('../shared/types.ts').RepairPassportIntakePhotoItem[] = [];
        for (const fieldVal of booking?.inspection?.customFieldValues ?? []) {
          if (fieldVal.type !== 'PHOTO_ATTACHMENT' || fieldVal.notApplicable) continue;
          const attachmentId =
            typeof fieldVal.attachmentId === 'string' && fieldVal.attachmentId.trim()
              ? fieldVal.attachmentId.trim()
              : typeof fieldVal.value === 'string' && fieldVal.value.trim()
                ? fieldVal.value.trim()
                : '';
          if (!attachmentId) continue;

          const att = intakeAttachmentsLookup.find((a) => a.id === attachmentId);
          if (!att || !booking) {
            intakePhotoItems.push({
              fieldId: fieldVal.fieldId,
              labelSnapshot: fieldVal.labelSnapshot,
              attachmentId,
              originalFilename: 'Unavailable intake photograph',
              detectedMime: 'image/png',
              byteSize: 0,
              caption: null,
              uploadedAt: fieldVal.recordedAt,
              customerDisplayAllowed: Boolean(fieldVal.customerDisplayAllowedSnapshot),
              isRepairProof: false,
              integrityStatus: 'MISSING',
              integrityMessage: 'Linked intake photograph record is missing.',
              fileUrl: null,
            });
            continue;
          }

          let integrityStatus: 'VERIFIED' | 'MISSING' | 'INTEGRITY_MISMATCH' = 'VERIFIED';
          let integrityMessage = 'SHA-256 integrity verified.';
          let fileUrl: string | null = `/api/bookings/${encodeURIComponent(booking.id)}/attachments/${encodeURIComponent(att.id)}/file`;

          try {
            const safePath = resolveSafeEvidencePath(config, att.storedFilename);
            if (!fs.existsSync(safePath)) {
              integrityStatus = 'MISSING';
              integrityMessage = 'Intake photograph file is missing from private storage.';
              fileUrl = null;
            } else {
              const bytes = await fs.promises.readFile(safePath);
              const actualSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
              if (actualSha256 !== att.sha256) {
                integrityStatus = 'INTEGRITY_MISMATCH';
                integrityMessage = 'Intake photograph SHA-256 verification failed.';
                fileUrl = null;
              }
            }
          } catch {
            integrityStatus = 'MISSING';
            integrityMessage = 'Intake photograph could not be read from private storage.';
            fileUrl = null;
          }

          intakePhotoItems.push({
            fieldId: fieldVal.fieldId,
            labelSnapshot: fieldVal.labelSnapshot,
            attachmentId: att.id,
            originalFilename: att.originalFilename,
            detectedMime: att.detectedMime === 'image/jpeg' ? 'image/jpeg' : 'image/png',
            byteSize: att.byteSize,
            caption: att.caption ?? null,
            uploadedAt: att.uploadedAt,
            customerDisplayAllowed: Boolean(fieldVal.customerDisplayAllowedSnapshot),
            isRepairProof: false,
            integrityStatus,
            integrityMessage,
            fileUrl,
          });
        }

        const response: RepairPassportResponse = {
          schemaVersion: 1,
          jobId: job.id,
          displayNumber: job.displayNumber,
          branchId: job.branchId,
          branchName: branch?.name ?? job.branchId,
          stage: job.stage,
          isDelivered,
          syntheticDemo: Boolean(job.demo),
          generatedAt: new Date().toISOString(),
          customer: {
            id: customer.id,
            name: customer.name,
            contact: customer.contact,
          },
          vehicle: {
            id: vehicle.id,
            registration: vehicle.registration,
            make: vehicle.make,
            model: vehicle.model,
            year: vehicle.year,
            engineVariant: vehicle.engineVariant,
            fuel: vehicle.fuel,
          },
          summary: {
            acceptedMandatoryCount,
            totalMandatoryCount,
            acceptedTaskProofCount,
            totalTaskProofRequired: nonQcRequiredReqs.length,
            qcSignOffPassedCount,
            qcSignOffRequiredCount: qcRequiredReqs.length,
            proofDenominatorLabel,
            qcDecisionAtDelivery: qcReview?.decision ?? null,
            qcReviewedAt: qcReview?.reviewedAt ?? null,
            totalPaidPaise: invoice?.paymentStatus === 'PAID' ? (invoice.paidAmountPaise ?? invoice.totalPaise) : null,
            paymentStatus: invoice?.paymentStatus ?? null,
            followUpLabel,
            repeatFlagged: Boolean(publishedCase?.repeatComplaint),
            publishedCaseId: publishedCase?.id ?? null,
            publishedCaseQualityStatus: publishedCase?.qualityStatus ?? null,
            missingOrTamperedFileCount: integrityIssues.length,
            snapshotComplete: Boolean(isDelivered && qcReview && delivery && integrityIssues.length === 0),
            snapshotDisclosures,
          },
          intake: {
            bookingId: booking?.id ?? null,
            serviceType: job.serviceType ?? booking?.serviceType ?? null,
            complaint: job.complaint,
            complaintDetails: complaintDetailsVal,
            symptomDuration: symptomDurationVal,
            preferredAppointmentAt: job.preferredAppointmentAt ?? booking?.appointmentAt ?? null,
            preferredDeliveryAt: job.preferredDeliveryAt ?? booking?.preferredDeliveryAt ?? null,
            odometerKm: odometerKmVal,
            fuelLevel: fuelLevelVal,
            existingCondition: existingConditionVal,
            damageNotes: damageNotesVal,
            inspectionChecklist: booking?.inspection?.checklist ?? [],
            inspectionNotes: inspectionNotesVal,
            checkedInAt: booking?.checkedInAt ?? null,
            inspectedAt: booking?.inspection?.inspectedAt ?? null,
            customFieldValues: booking?.inspection?.customFieldValues ?? [],
            customChecklistValues: booking?.inspection?.customChecklistValues ?? [],
            intakePhotoItems,
          },
          diagnosis: {
            structuredSymptoms: symptomsList,
            affectedSystem: job.affectedSystem?.trim() || null,
            symptomConditions: job.symptomConditions?.trim() || null,
            dtc: dtcList,
            diagnosticTests: job.diagnosticTests ?? [],
            ruledOutCauses: job.ruledOutCauses ?? [],
            diagnosis: job.diagnosis?.trim() || null,
            actualCause: job.actualCause?.trim() || null,
            repairSummary: job.repairSummary?.trim() || null,
            beforeAfterFindings: beforeAfterVal,
            customDiagnosticValues: job.customDiagnosticValues ?? [],
          },
          workshopSetup: (() => {
            const pinnedManifest = job.configManifestId
              ? (snap.configManifests ?? []).find((m) => m.manifestId === job.configManifestId)
              : undefined;
            const pinnedSnap = getPinnedSnapshotForRecord(snap, job);
            const allAppliedPkgIds = Array.from(
              new Set([
                ...(job.estimate?.appliedPackageIds ?? []),
                ...(job.appliedPackageIds ?? []),
                ...tasks.flatMap((t) => t.appliedPackageIds ?? []),
              ]),
            );
            const appliedServicePackages = (pinnedSnap?.servicePackages ?? [])
              .filter((pkg) => allAppliedPkgIds.includes(pkg.id))
              .map((pkg) => ({
                id: pkg.id,
                name: pkg.name,
                ...(pkg.description ? { description: pkg.description } : {}),
                repairTypes: pkg.repairTypes,
                customerReportEligible: Boolean(pkg.customerReportEligible),
              }));

            if (
              !job.setupVersionId &&
              !job.setupSeriesName &&
              !job.configManifestId &&
              appliedServicePackages.length === 0
            ) {
              return null;
            }
            return {
              setupVersionId: job.setupVersionId ?? null,
              setupVersionNumber: job.setupVersionNumber ?? null,
              setupSeriesName: job.setupSeriesName ?? null,
              ...(job.configManifestId ? { configManifestId: job.configManifestId } : {}),
              ...(pinnedManifest ? { manifestRevision: pinnedManifest.manifestRevision } : {}),
              ...(appliedServicePackages.length > 0 ? { appliedServicePackages } : {}),
            };
          })(),
          estimate: job.estimate
            ? {
                version: job.estimate.version,
                approvedAt: job.approval?.decidedAt ?? null,
                approvedByCustomerName: job.approval?.customerName ?? null,
                items: job.estimate.items,
                labourTotalPaise: job.estimate.labourTotalPaise,
                partsTotalPaise: job.estimate.partsTotalPaise,
                totalPaise: job.estimate.totalPaise,
              }
            : null,
          assignedTechnicianName: userDisplayName(job.assignedTechnicianId),
          tasks: passportTasks,
          qc: qcReview
            ? {
                id: qcReview.id,
                decision: qcReview.decision,
                reviewerName: userDisplayName(qcReview.reviewerId),
                reviewerRole: qcReview.reviewerRole,
                reviewedAt: qcReview.reviewedAt,
                estimateVersion: qcReview.estimateVersion,
                physicalInspectionConfirmed: qcReview.physicalInspectionConfirmed,
                notes: qcReview.notes,
                beforeAfterFindings: qcReview.beforeAfterFindings?.trim() || null,
                taskChecks: qcReview.taskChecks ?? [],
              }
            : null,
          billing: invoice
            ? {
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoiceNumber,
                estimateVersion: invoice.estimateVersion,
                items: invoice.items,
                labourTotalPaise: invoice.labourTotalPaise,
                partsTotalPaise: invoice.partsTotalPaise,
                totalPaise: invoice.totalPaise,
                paymentStatus: invoice.paymentStatus,
                paymentMethod: invoice.paymentMethod,
                paidAmountPaise: invoice.paidAmountPaise,
                paidAt: invoice.paidAt,
                issuedAt: invoice.issuedAt,
                syntheticManualPayment: invoice.syntheticManualPayment,
              }
            : null,
          delivery: delivery
            ? {
                id: delivery.id,
                timestamp: delivery.timestamp,
                releaseApprovedRole: delivery.releaseApprovedRole,
                releaseApprovedByName: userDisplayName(delivery.releaseApprovedBy),
                confirmation: delivery.confirmation,
                outcomeSummary: delivery.outcomeSummary?.trim() || null,
                handoverChecklist: delivery.handoverChecklist ?? [],
                serviceRecommendations: delivery.serviceRecommendations ?? [],
                estimateVersion: delivery.estimateVersion,
                publishedCaseId: delivery.publishedCaseId,
              }
            : null,
          followUp: {
            latestFeedback: latestFeedback
              ? {
                  comment: latestFeedback.comment,
                  rating: latestFeedback.rating ?? null,
                  followUpDate: latestFeedback.followUpDate ?? null,
                  recurringComplaintStatus: latestFeedback.recurringComplaintStatus ?? null,
                  repeatComplaint: latestFeedback.repeatComplaint,
                  submittedAt: latestFeedback.submittedAt,
                }
              : null,
            linkedFollowUpJobs,
            priorJobReference: priorJob
              ? {
                  jobId: priorJob.id,
                  displayNumber: priorJob.displayNumber,
                  stage: priorJob.stage,
                  branchId: priorJob.branchId,
                }
              : null,
            repeatCaseStatus: publishedCase
              ? {
                  caseId: publishedCase.id,
                  qualityStatus: publishedCase.qualityStatus,
                  eligibleForRetrieval: publishedCase.eligibleForRetrieval,
                  repeatComplaint: publishedCase.repeatComplaint,
                  indexStatus: publishedCase.indexStatus,
                  repeatFlagReason: publishedCase.followUpStatus?.repeatFlagReason ?? null,
                  flaggedAt: publishedCase.followUpStatus?.flaggedAt ?? null,
                }
              : null,
            currentAssessment: job.repeatAssessment ?? null,
          },
          missingDataFields,
          integrityIssues,
          evidenceNotes: {
            verificationScopeNote:
              'Automated checks verify image usability (resolution, brightness, sharpness), QR/barcode SKU decoding, and synthetic report OCR matching only — they do not independently certify mechanical safety.',
            deliveryEvidenceCaveat:
              'Original repair evidence and QC sign-off document what was recorded and checked at delivery, not a guarantee that the repair cannot subsequently fail.',
          },
          staffOnly: {
            auditLogsCount,
            totalAttemptCount,
            rejectedOrSupersededCount,
            privatePathsExposed: false,
          },
        };

        // --- Phase 7: Frozen Issued Report / Legacy Reconstruction / Branding / Template / Amendments / Addendum ---
        const issuedReport = (snap.issuedReports ?? []).find((r) => r.jobId === job.id) ?? null;
        const jobAmendments = (snap.reportAmendments ?? [])
          .filter((a) => a.jobId === job.id)
          .slice()
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

        let reportMeta: RepairPassportReportMeta;
        if (issuedReport) {
          const snapshotIntegrityStatus = verifyIssuedReportIntegrity(issuedReport);
          reportMeta = {
            issuanceMode: 'FROZEN_ISSUED_SNAPSHOT',
            issuedReportId: issuedReport.id,
            reportNumber: issuedReport.reportNumber,
            reportSchemaVersion: issuedReport.reportSchemaVersion,
            rendererVersion: issuedReport.rendererVersion,
            issuedAt: issuedReport.issuedAt,
            issuedByName: issuedReport.issuedByName,
            issuedByRole: issuedReport.issuedByRole,
            pinnedConfigManifestId: issuedReport.pinnedConfigManifestId,
            pinnedConfigManifestHash: issuedReport.pinnedConfigManifestHash,
            snapshotSha256: issuedReport.snapshotSha256,
            snapshotIntegrityStatus,
            disclosure:
              snapshotIntegrityStatus === 'INTEGRITY_MISMATCH'
                ? 'Warning: Stored issued report snapshot failed SHA-256 verification. Historical integrity cannot be confirmed.'
                : null,
            amendmentCount: jobAmendments.length,
          };

          // Rehydrate historical facts strictly from the immutable issued snapshot (live evidence SHA checks remain active above)
          response.customer = { ...issuedReport.frozenFacts.customer };
          response.vehicle = { ...issuedReport.frozenFacts.vehicle };
          response.intake.serviceType = issuedReport.frozenFacts.serviceType;
          response.intake.complaint = issuedReport.frozenFacts.complaint;
          response.intake.complaintDetails = issuedReport.frozenFacts.complaintDetails;
          response.intake.odometerKm = issuedReport.frozenFacts.odometerKm;
          response.intake.fuelLevel = issuedReport.frozenFacts.fuelLevel;
          response.intake.inspectionChecklist = issuedReport.frozenFacts.inspectionChecklist;
          response.intake.inspectionNotes = issuedReport.frozenFacts.inspectionNotes;
          response.intake.customFieldValues = issuedReport.frozenFacts.customFieldValues;
          response.intake.customChecklistValues = issuedReport.frozenFacts.customChecklistValues;
          response.diagnosis.diagnosis = issuedReport.frozenFacts.diagnosis;
          response.diagnosis.actualCause = issuedReport.frozenFacts.actualCause;
          response.diagnosis.repairSummary = issuedReport.frozenFacts.repairSummary;
          response.diagnosis.beforeAfterFindings = issuedReport.frozenFacts.beforeAfterFindings;
          response.diagnosis.dtc = issuedReport.frozenFacts.dtc;
          response.diagnosis.diagnosticTests = issuedReport.frozenFacts.diagnosticTests;
          response.diagnosis.customDiagnosticValues = issuedReport.frozenFacts.customDiagnosticValues;
          if (issuedReport.frozenFacts.qcReview) {
            response.qc = {
              id: issuedReport.frozenFacts.qcReview.id,
              decision: issuedReport.frozenFacts.qcReview.decision,
              reviewerName: issuedReport.frozenFacts.qcReview.reviewedByName,
              reviewerRole: response.qc?.reviewerRole ?? 'QC',
              reviewedAt: issuedReport.frozenFacts.qcReview.reviewedAt,
              estimateVersion: response.qc?.estimateVersion ?? issuedReport.frozenFacts.invoice?.estimateVersion ?? 1,
              physicalInspectionConfirmed: response.qc?.physicalInspectionConfirmed ?? true,
              notes: issuedReport.frozenFacts.qcReview.notes,
              beforeAfterFindings: issuedReport.frozenFacts.beforeAfterFindings,
              taskChecks: response.qc?.taskChecks ?? [],
            };
          }
          if (issuedReport.frozenFacts.invoice) {
            response.billing = {
              invoiceId: issuedReport.frozenFacts.invoice.id,
              invoiceNumber: issuedReport.frozenFacts.invoice.invoiceNumber,
              estimateVersion: issuedReport.frozenFacts.invoice.estimateVersion,
              items: issuedReport.frozenFacts.invoice.items,
              labourTotalPaise: issuedReport.frozenFacts.invoice.labourTotalPaise,
              partsTotalPaise: issuedReport.frozenFacts.invoice.partsTotalPaise,
              totalPaise: issuedReport.frozenFacts.invoice.totalPaise,
              paymentStatus: issuedReport.frozenFacts.invoice.paymentStatus,
              paymentMethod: issuedReport.frozenFacts.invoice.paymentMethod,
              paidAmountPaise: issuedReport.frozenFacts.invoice.paidAmountPaise,
              paidAt: issuedReport.frozenFacts.invoice.paidAt,
              issuedAt: issuedReport.frozenFacts.invoice.issuedAt,
              syntheticManualPayment: response.billing?.syntheticManualPayment ?? false,
            };
          }
          if (response.delivery) {
            response.delivery.handoverChecklist = issuedReport.frozenFacts.handoverChecklist;
            response.delivery.serviceRecommendations = issuedReport.frozenFacts.serviceRecommendations;
            response.delivery.outcomeSummary = issuedReport.frozenFacts.outcomeSummary;
            response.delivery.timestamp = issuedReport.frozenFacts.deliveredAt;
          }
          response.summary.qcDecisionAtDelivery = issuedReport.frozenFacts.qcReview?.decision ?? null;
          response.summary.qcReviewedAt = issuedReport.frozenFacts.qcReview?.reviewedAt ?? null;
          response.summary.paymentStatus = issuedReport.frozenFacts.invoice?.paymentStatus ?? null;
          response.summary.totalPaidPaise =
            issuedReport.frozenFacts.invoice?.paymentStatus === 'PAID'
              ? (issuedReport.frozenFacts.invoice.paidAmountPaise ?? issuedReport.frozenFacts.invoice.totalPaise)
              : null;

          // Flag any evidence referenced by the frozen snapshot that disappeared or changed since issuance
          for (const ref of issuedReport.frozenFacts.acceptedEvidenceRefs) {
            if (!ref.storedFilename || !ref.recordedSha256) continue;
            const liveEv = allJobEvidence.find((e) => e.id === ref.evidenceId);
            if (!liveEv) {
              const alreadyListed = response.integrityIssues.some((ii) => ii.evidenceId === ref.evidenceId);
              if (!alreadyListed) {
                response.integrityIssues.push({
                  evidenceId: ref.evidenceId,
                  taskId: ref.taskId,
                  requirementType: ref.requirementType as RepairPassportIntegrityIssue['requirementType'],
                  status: 'MISSING',
                  message: `Frozen evidence record "${ref.labelSnapshot}" is missing from current store.`,
                });
              }
            }
          }
        } else if (isDelivered) {
          reportMeta = {
            issuanceMode: 'LEGACY_RECONSTRUCTED',
            issuedReportId: null,
            reportNumber: null,
            reportSchemaVersion: null,
            rendererVersion: null,
            issuedAt: null,
            issuedByName: null,
            issuedByRole: null,
            pinnedConfigManifestId: job.configManifestId ?? booking?.configManifestId ?? null,
            pinnedConfigManifestHash: null,
            snapshotSha256: null,
            snapshotIntegrityStatus: 'NOT_APPLICABLE',
            disclosure:
              'Legacy delivered job reconstructed from persisted records. No immutable report snapshot existed at delivery time; current branding and template defaults apply for display only.',
            amendmentCount: jobAmendments.length,
          };
          if (!response.summary.snapshotDisclosures.includes(reportMeta.disclosure!)) {
            response.summary.snapshotDisclosures.push(reportMeta.disclosure!);
          }
        } else {
          reportMeta = {
            issuanceMode: 'PRE_DELIVERY_PREVIEW',
            issuedReportId: null,
            reportNumber: null,
            reportSchemaVersion: null,
            rendererVersion: null,
            issuedAt: null,
            issuedByName: null,
            issuedByRole: null,
            pinnedConfigManifestId: job.configManifestId ?? booking?.configManifestId ?? null,
            pinnedConfigManifestHash: null,
            snapshotSha256: null,
            snapshotIntegrityStatus: 'NOT_APPLICABLE',
            disclosure:
              'Pre-delivery preview reflecting current persisted job state. An immutable report snapshot will be frozen automatically when the vehicle is released.',
            amendmentCount: jobAmendments.length,
          };
        }

        const resolvedBranding = buildResolvedBrandingResponse(
          config,
          snap,
          job.branchId,
          branch?.name ?? job.branchId,
          issuedReport?.pinnedBranding ?? null,
          ctx.companyId,
        );
        const resolvedTemplate = buildResolvedTemplateResponse(
          snap,
          job.branchId,
          issuedReport?.frozenFacts.serviceType ?? job.serviceType ?? booking?.serviceType ?? null,
          issuedReport?.pinnedReportTemplate ?? null,
          ctx.companyId,
        );

        // Surface branding logo integrity warnings honestly without fabricating success
        if (
          resolvedBranding.logoIntegrityStatus === 'MISSING' ||
          resolvedBranding.logoIntegrityStatus === 'INTEGRITY_MISMATCH'
        ) {
          response.summary.snapshotDisclosures.push(
            resolvedBranding.logoIntegrityMessage ?? 'Workshop branding logo failed integrity verification.',
          );
        }

        if (reportMeta.snapshotIntegrityStatus === 'INTEGRITY_MISMATCH') {
          response.summary.snapshotComplete = false;
          response.summary.snapshotDisclosures.push(reportMeta.disclosure!);
        }
        response.summary.missingOrTamperedFileCount = response.integrityIssues.length;

        const hasPostDeliveryUpdates = Boolean(
          publishedCase?.repeatComplaint ||
            publishedCase?.qualityStatus === 'UNDER_REVIEW' ||
            linkedFollowUpJobs.length > 0 ||
            latestFeedback,
        );

        response.reportMeta = reportMeta;
        response.branding = resolvedBranding;
        response.reportTemplate = resolvedTemplate;
        response.amendments = jobAmendments;
        const availableCustomFields = [
          ...(response.intake.customFieldValues ?? []).map((f) => ({
            fieldId: f.fieldId,
            customerDisplayAllowedSnapshot: f.customerDisplayAllowedSnapshot,
          })),
          ...(response.diagnosis.customDiagnosticValues ?? []).map((f) => ({
            fieldId: f.fieldId,
            customerDisplayAllowedSnapshot: f.customerDisplayAllowedSnapshot,
          })),
          ...response.tasks.flatMap((t) =>
            (t.customTaskValues ?? []).map((f) => ({
              fieldId: f.fieldId,
              customerDisplayAllowedSnapshot: f.customerDisplayAllowedSnapshot,
            })),
          ),
        ];
        const availableIntakePhotos = (response.intake.intakePhotoItems ?? []).map((p) => ({
          fieldId: p.fieldId,
          attachmentId: p.attachmentId,
          customerDisplayAllowed: p.customerDisplayAllowed,
        }));
        const hasMandatoryIntegrityWarning =
          response.integrityIssues.length > 0 ||
          resolvedBranding.logoIntegrityStatus === 'MISSING' ||
          resolvedBranding.logoIntegrityStatus === 'INTEGRITY_MISMATCH' ||
          reportMeta.snapshotIntegrityStatus === 'INTEGRITY_MISMATCH';
        response.effectiveLayout = {
          customer: buildEffectiveReportRenderModel({
            audience: 'CUSTOMER',
            template: resolvedTemplate,
            branding: resolvedBranding,
            availableCustomFields,
            availableIntakePhotos,
            hasMandatoryIntegrityWarning,
          }),
          staff: buildEffectiveReportRenderModel({
            audience: 'STAFF',
            template: resolvedTemplate,
            branding: resolvedBranding,
            availableCustomFields,
            availableIntakePhotos,
            hasMandatoryIntegrityWarning,
          }),
        };
        response.currentAddendum = {
          hasPostDeliveryUpdates,
          repeatFlagged: Boolean(publishedCase?.repeatComplaint),
          publishedCaseQualityStatus: publishedCase?.qualityStatus ?? null,
          underReviewReason: publishedCase?.followUpStatus?.repeatFlagReason ?? null,
          linkedFollowUpCount: linkedFollowUpJobs.length,
          latestFollowUpSummary: hasPostDeliveryUpdates ? followUpLabel : null,
          latestFeedbackAt: latestFeedback?.submittedAt ?? null,
          latestFeedbackOutcome: latestFeedback?.recurringComplaintStatus ?? null,
          note: hasPostDeliveryUpdates
            ? 'Current follow-up status shown separately. Original issued repair facts remain preserved and unaltered.'
            : 'No post-delivery updates recorded.',
        };

        res.setHeader('Cache-Control', 'no-store');
        res.json(response);
      } catch (err) {
        next(err);
      }
    },
  );

  app.patch(
    '/api/jobs/:id',
    requireAuth,
    requireRoles('ADVISOR', 'TECHNICIAN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = PatchJobSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid job update payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (['DELIVERED', 'CLOSED', 'CANCELLED'].includes(job.stage)) {
            throw new HttpError(409, 'INVALID_STAGE', `Job in stage ${job.stage} is read-only`);
          }
          if (authUser.role === 'TECHNICIAN' && job.assignedTechnicianId && job.assignedTechnicianId !== authUser.id) {
            throw new HttpError(403, 'FORBIDDEN_ASSIGNMENT', 'Only the assigned technician may edit this job');
          }

          const now = new Date().toISOString();
          if (parsed.data.serviceType !== undefined) job.serviceType = parsed.data.serviceType;
          if (parsed.data.complaint !== undefined) job.complaint = parsed.data.complaint;
          if (parsed.data.complaintDetails !== undefined) job.complaintDetails = parsed.data.complaintDetails;
          if (parsed.data.symptomDuration !== undefined) job.symptomDuration = parsed.data.symptomDuration;
          if (parsed.data.dtc !== undefined) job.dtc = parsed.data.dtc;
          if (parsed.data.structuredSymptoms !== undefined) {
            job.structuredSymptoms = parsed.data.structuredSymptoms;
          }
          if (parsed.data.affectedSystem !== undefined) job.affectedSystem = parsed.data.affectedSystem;
          if (parsed.data.symptomConditions !== undefined) {
            job.symptomConditions = parsed.data.symptomConditions;
          }
          if (parsed.data.diagnosticTests !== undefined) {
            const normalizedTests: DiagnosticTestRecord[] = parsed.data.diagnosticTests.map((t) => ({
              id: t.id ?? crypto.randomUUID(),
              testName: t.testName,
              observedResult: t.observedResult,
              ...(t.measuredValue ? { measuredValue: t.measuredValue } : {}),
              ...(t.unit ? { unit: t.unit } : {}),
              ...(t.notes ? { notes: t.notes } : {}),
              recordedAt: now,
              recordedBy: authUser.id,
            }));
            job.diagnosticTests = normalizedTests;
          }
          if (parsed.data.ruledOutCauses !== undefined) job.ruledOutCauses = parsed.data.ruledOutCauses;
          if (parsed.data.diagnosis !== undefined) job.diagnosis = parsed.data.diagnosis;
          if (parsed.data.actualCause !== undefined) job.actualCause = parsed.data.actualCause;
          if (parsed.data.repairSummary !== undefined) job.repairSummary = parsed.data.repairSummary;
          if (parsed.data.customDiagnosticValues !== undefined) {
            const pinnedVersionId = job.setupVersionId ?? null;
            if (
              parsed.data.expectedSetupVersionId !== undefined &&
              (parsed.data.expectedSetupVersionId ?? null) !== pinnedVersionId
            ) {
              throw new HttpError(
                409,
                'SETUP_VERSION_MISMATCH',
                'This job is pinned to a different setup version. Reload the job card and try again.',
                { expected: parsed.data.expectedSetupVersionId, pinned: pinnedVersionId },
              );
            }
            const validatedDiagValues = validateCustomFieldValuesForSection({
              snapshot: getPinnedSnapshotForRecord(draft, job),
              section: 'DIAGNOSIS',
              inputs: parsed.data.customDiagnosticValues,
              actorId: authUser.id,
              now,
              enforceRequired: true,
              checkpointFilter: 'PATCH_JOB_DIAGNOSIS',
              state: draft,
              branchId: job.branchId,
              actorUser: authUser,
            });
            job.customDiagnosticValues = validatedDiagValues;
          }
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'JOB_DIAGNOSIS_UPDATED',
            jobId: job.id,
            beforeStage: job.stage,
            afterStage: job.stage,
            reason: `Updated diagnosis details on ${job.displayNumber} (rev ${job.revision})`,
          });

          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/estimate
  app.post(
    '/api/jobs/:id/estimate',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = EstimateRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid estimate payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          const allowedStages = [
            'JOB_CREATED',
            'ESTIMATED',
            'APPROVED',
            'ASSIGNED',
            'PARTS_READY',
            'IN_REPAIR',
            'QC_PENDING',
            'QC_REWORK',
            'QC_PASSED',
          ];
          if (!allowedStages.includes(job.stage)) {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Cannot create or revise estimate in stage ${job.stage}`,
            );
          }

          const beforeStage = job.stage;
          const now = new Date().toISOString();

          // Phase 3 checkpoint enforcement: ensure visible BEFORE_ESTIMATE / PATCH_JOB_DIAGNOSIS required diagnosis fields are complete
          validateDiagnosisCheckpointBeforeEstimate({
            snapshot: getPinnedSnapshotForRecord(draft, job),
            savedValues: job.customDiagnosticValues,
          });

          // If revising after approval/allocation/QC, release prior issued parts and invalidate prior approval/QC
          if (job.approval?.decision === 'APPROVED') {
            releaseIssuedReservationsForJob(draft, job.id, now);
            job.partsMode = 'UNSET';
            if (job.qcReviewId) {
              for (const reqItem of draft.jobRequirements) {
                if (
                  reqItem.jobId === job.id &&
                  reqItem.estimateVersion === job.approval.estimateVersion &&
                  reqItem.type === 'QC_SUPERVISOR'
                ) {
                  reqItem.validationStatus = 'PENDING';
                }
              }
            }
            job.qcReviewId = null;
          }

          if (parsed.data.diagnosis !== undefined) job.diagnosis = parsed.data.diagnosis;
          if (parsed.data.dtc !== undefined) job.dtc = parsed.data.dtc;

          const pinnedSnap = getPinnedSnapshotForRecord(draft, job);
          const requestedPkgIds = Array.from(
            new Set((parsed.data.appliedPackageIds ?? []).map((pid) => pid.trim().toLowerCase()).filter(Boolean)),
          );
          if (requestedPkgIds.length > 0) {
            const vehicle = draft.vehicles.find((v) => v.id === job.vehicleId);
            const booking = draft.bookings.find((b) => b.id === job.bookingId);
            const applicable = resolveApplicableServicePackages(
              pinnedSnap,
              job.branchId,
              job.serviceType ?? booking?.serviceType,
              vehicle,
            );
            const applicableIds = new Set(applicable.map((p) => p.id.toLowerCase()));
            for (const pid of requestedPkgIds) {
              if (!applicableIds.has(pid)) {
                throw new HttpError(
                  422,
                  'INVALID_SERVICE_PACKAGE',
                  `Service package "${pid}" is not active or not applicable for this vehicle and branch setup.`,
                  { packageId: pid },
                );
              }
            }
          }

          const snapshot = createEstimateSnapshot(draft, job, authUser, {
            notes: parsed.data.notes,
            ...(requestedPkgIds.length > 0 ? { appliedPackageIds: requestedPkgIds } : {}),
            items: parsed.data.items,
          });

          job.estimateVersion = snapshot.version;
          job.estimate = snapshot;
          job.estimateHistory.push(snapshot);
          if (requestedPkgIds.length > 0) {
            job.appliedPackageIds = requestedPkgIds;
          } else {
            delete job.appliedPackageIds;
          }
          job.approval = null;
          job.stage = 'ESTIMATED';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: snapshot.version === 1 ? 'ESTIMATE_CREATED' : 'ESTIMATE_REVISED',
            jobId: job.id,
            beforeStage,
            afterStage: 'ESTIMATED',
            reason: `Saved estimate v${snapshot.version} (${snapshot.items.length} tasks, total ${snapshot.totalPaise} paise)`,
          });

          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/approve
  app.post(
    '/api/jobs/:id/approve',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = ApproveJobSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid approval payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (job.stage !== 'ESTIMATED' || !job.estimate) {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Job must be in ESTIMATED stage with an active estimate before recording approval (current: ${job.stage})`,
            );
          }

          const now = new Date().toISOString();
          const record = {
            estimateVersion: job.estimate.version,
            decision: parsed.data.decision,
            customerName: parsed.data.customerName,
            note: parsed.data.note,
            decidedAt: now,
            recordedBy: authUser.id,
          };

          job.approval = record;
          job.approvalHistory.push(record);
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          if (parsed.data.decision === 'DECLINED') {
            addAudit(draft, authUser, {
              branchId: job.branchId,
              action: 'ESTIMATE_DECLINED',
              jobId: job.id,
              beforeStage: 'ESTIMATED',
              afterStage: 'ESTIMATED',
              reason: `Customer declined estimate v${job.estimate.version}: ${parsed.data.note || 'No reason provided'}`,
            });
            return job;
          }

          // Customer APPROVED -> snapshot tasks, evidence requirements, and create new immutable successor manifest
          const approvalManifestId = crypto.randomUUID();
          const pinnedJobSetup = getPinnedSnapshotForRecord(draft, job);
          const { tasks, requirements, taskPolicies } = snapshotTasksAndRequirementsForApproval(
            draft,
            job,
            job.estimate,
            {
              manifestId: approvalManifestId,
              pinnedAt: now,
              snapshot: pinnedJobSetup,
              appliedPackageIds: job.estimate.appliedPackageIds ?? job.appliedPackageIds,
            },
          );
          for (const t of tasks) draft.tasks.push(t);
          for (const r of requirements) draft.jobRequirements.push(r);

          const priorManifest = job.configManifestId
            ? (draft.configManifests ?? []).find((m) => m.manifestId === job.configManifestId) ?? null
            : null;
          const successorManifest = createSuccessorManifestForApproval({
            state: draft,
            priorManifest,
            fallbackSnapshot:
              job.setupSnapshot ??
              buildStandardBaselineSnapshot(job.branchId, job.serviceType ?? ALL_SERVICES_SCOPE),
            jobId: job.id,
            bookingId: job.bookingId ?? null,
            branchId: job.branchId,
            serviceType: job.serviceType ?? ALL_SERVICES_SCOPE,
            estimateVersion: job.estimate.version,
            taskPolicies,
            actorId: authUser.id,
            now,
            manifestId: approvalManifestId,
          });
          if (!Array.isArray(draft.configManifests)) {
            draft.configManifests = [];
          }
          draft.configManifests.push(successorManifest);
          const existingManifestHistory =
            job.manifestHistoryIds && job.manifestHistoryIds.length > 0
              ? job.manifestHistoryIds
              : priorManifest
                ? [priorManifest.manifestId]
                : [];
          job.configManifestId = successorManifest.manifestId;
          job.manifestHistoryIds = [...existingManifestHistory, successorManifest.manifestId];

          job.taskIds = tasks.map((t) => t.id);
          job.partsMode = 'UNSET';
          job.stage = 'APPROVED';

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'ESTIMATE_APPROVED',
            jobId: job.id,
            beforeStage: 'ESTIMATED',
            afterStage: 'APPROVED',
            reason: `Customer ${parsed.data.customerName} approved estimate v${job.estimate.version} (${tasks.length} tasks, ${requirements.length} snapshotted requirements, manifest rev ${successorManifest.manifestRevision})`,
          });

          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/assign
  app.post(
    '/api/jobs/:id/assign',
    requireAuth,
    requireRoles('MANAGER', 'ADVISOR'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = AssignJobSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid technician assignment payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          const ctx = assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (job.stage !== 'APPROVED') {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Job must be APPROVED before assigning technician and bay (current: ${job.stage})`,
            );
          }

          const tech = draft.users.find((u) => u.id === parsed.data.assignedTechnicianId && u.active);
          if (!tech) {
            throw new HttpError(422, 'INVALID_TECHNICIAN', 'Assigned user must be an active TECHNICIAN');
          }
          const techMemberships = resolveUserMemberships(tech, draft);
          const activeCompanyMembership = techMemberships.find(
            (m) => m.companyId === ctx.companyId && m.status === 'ACTIVE',
          );
          if (!activeCompanyMembership) {
            throw new HttpError(
              403,
              'FORBIDDEN_TENANT',
              'Cannot assign a technician belonging to another company or with an inactive membership.',
            );
          }
          const techRoles = getUserRoles({
            role: activeCompanyMembership.role,
            roles: activeCompanyMembership.roles,
          });
          if (!techRoles.includes('TECHNICIAN')) {
            throw new HttpError(422, 'INVALID_TECHNICIAN', 'Assigned user must hold the TECHNICIAN role in this company.');
          }
          if (!activeCompanyMembership.allowedBranchIds.includes(job.branchId)) {
            throw new HttpError(
              403,
              'FORBIDDEN_TECH_BRANCH',
              `Technician ${tech.username} is not authorized for branch ${job.branchId}`,
            );
          }

          const now = new Date().toISOString();
          job.assignedTechnicianId = tech.id;
          job.bay = parsed.data.bay;
          if (!Array.isArray(job.assignmentHistory)) {
            job.assignmentHistory = [];
          }
          job.assignmentHistory.push({
            technicianId: tech.id,
            assignedAt: now,
            assignedBy: authUser.id,
            bay: parsed.data.bay,
          });
          job.stage = 'ASSIGNED';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'TECHNICIAN_ASSIGNED',
            jobId: job.id,
            beforeStage: 'APPROVED',
            afterStage: 'ASSIGNED',
            reason: `Assigned ${tech.displayName} to ${parsed.data.bay}`,
          });
          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/allocate-parts
  app.post(
    '/api/jobs/:id/allocate-parts',
    requireAuth,
    requireRoles('PARTS', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = AllocatePartsSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid parts allocation payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (job.stage !== 'ASSIGNED') {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Parts allocation requires stage ASSIGNED (current: ${job.stage})`,
            );
          }

          const tasks = draft.tasks.filter((t) => job.taskIds.includes(t.id));
          const partRequests = tasks.flatMap((t) =>
            t.requiredParts.map((p) => ({ taskId: t.id, sku: p.sku, qty: p.qty })),
          );

          const now = new Date().toISOString();

          if (partRequests.length === 0) {
            if (!parsed.data.noPartsRequired) {
              throw new HttpError(
                422,
                'NO_PARTS_CONFIRMATION_REQUIRED',
                'This job has no replacement parts in its approved estimate. Confirm noPartsRequired=true to proceed.',
              );
            }
            job.partsMode = 'NO_PARTS';
            job.stage = 'PARTS_READY';
            job.revision += 1;
            job.updatedAt = now;
            job.updatedBy = authUser.id;

            addAudit(draft, authUser, {
              branchId: job.branchId,
              action: 'PARTS_NONE_CONFIRMED',
              jobId: job.id,
              beforeStage: 'ASSIGNED',
              afterStage: 'PARTS_READY',
              reason: `Confirmed no spare parts required for ${job.displayNumber}`,
            });
            appendWorkLog(draft, authUser, {
              jobId: job.id,
              branchId: job.branchId,
              action: 'PARTS_NONE_CONFIRMED',
              beforeState: 'ASSIGNED',
              afterState: 'PARTS_READY',
              note: `Confirmed no spare parts required for ${job.displayNumber}.`,
              timestamp: now,
            });
            return job;
          }

          // Tasks require actual replacement SKUs: enforce strict PARTS role
          if (authUser.role !== 'PARTS') {
            throw new HttpError(
              403,
              'FORBIDDEN_ROLE',
              'Only PARTS role can reserve and issue inventory stock',
            );
          }

          // Aggregate demand by SKU and validate ALL SKUs before mutating any inventory
          const totalsBySku = new Map<string, number>();
          for (const reqItem of partRequests) {
            totalsBySku.set(reqItem.sku, (totalsBySku.get(reqItem.sku) ?? 0) + reqItem.qty);
          }

          for (const [sku, neededQty] of totalsBySku.entries()) {
            const inv = draft.inventory.find(
              (i) => i.branchId === job.branchId && i.sku === sku,
            );
            if (!inv) {
              throw new HttpError(
                409,
                'SKU_NOT_IN_BRANCH_STOCK',
                `SKU ${sku} is not stocked in branch ${job.branchId}`,
                { sku, branchId: job.branchId },
              );
            }
            if (inv.availableQty < neededQty) {
              throw new HttpError(
                409,
                'INSUFFICIENT_STOCK',
                `Insufficient stock for ${sku} in ${job.branchId}: needed ${neededQty}, available ${inv.availableQty}`,
                { sku, branchId: job.branchId, neededQty, availableQty: inv.availableQty },
              );
            }
          }

          // Atomic stock decrement + reservation issuance
          for (const [sku, neededQty] of totalsBySku.entries()) {
            const inv = draft.inventory.find(
              (i) => i.branchId === job.branchId && i.sku === sku,
            )!;
            inv.availableQty -= neededQty;
            inv.reservedQty += neededQty;
          }

          const reservations: InventoryReservation[] = partRequests.map((reqItem) => ({
            id: crypto.randomUUID(),
            jobId: job.id,
            taskId: reqItem.taskId,
            branchId: job.branchId,
            sku: reqItem.sku,
            qty: reqItem.qty,
            state: 'ISSUED',
            createdAt: now,
            createdBy: authUser.id,
            releasedAt: null,
          }));
          for (const resItem of reservations) {
            draft.reservations.push(resItem);
          }

          job.partsMode = 'ALLOCATED';
          job.stage = 'PARTS_READY';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          // Automatically evaluate MATERIAL_ISSUE evidence requirements against persisted ISSUED reservations
          for (const task of tasks) {
            const matReqs = draft.jobRequirements.filter(
              (r) =>
                r.jobId === job.id &&
                r.taskId === task.id &&
                r.estimateVersion === task.approvedEstimateVersion &&
                r.type === 'MATERIAL_ISSUE',
            );
            for (const reqItem of matReqs) {
              evaluateMaterialIssueRequirement(draft, job, task, reqItem, authUser, now);
            }
          }

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'PARTS_ALLOCATED',
            jobId: job.id,
            beforeStage: 'ASSIGNED',
            afterStage: 'PARTS_READY',
            reason: `Issued ${reservations.length} part line(s) for ${job.displayNumber}`,
          });
          appendWorkLog(draft, authUser, {
            jobId: job.id,
            branchId: job.branchId,
            action: 'PARTS_ISSUED',
            beforeState: 'ASSIGNED',
            afterState: 'PARTS_READY',
            note: `Issued ${reservations.map((r) => `${r.sku} x${r.qty}`).join(', ')} to job.`,
            timestamp: now,
          });
          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/start
  app.post(
    '/api/jobs/:id/start',
    requireAuth,
    requireRoles('TECHNICIAN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = StartJobSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid start repair payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (job.stage !== 'PARTS_READY') {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Job must be PARTS_READY before starting repair (current: ${job.stage})`,
            );
          }
          if (authUser.role === 'TECHNICIAN' && job.assignedTechnicianId !== authUser.id) {
            throw new HttpError(403, 'FORBIDDEN_ASSIGNMENT', 'Only the assigned technician may start repair');
          }

          const now = new Date().toISOString();
          job.stage = 'IN_REPAIR';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          const jobTasks = draft.tasks.filter((t) => job.taskIds.includes(t.id));
          for (const t of jobTasks) {
            if (!t.startedAt) {
              t.startedAt = now;
              t.startedBy = authUser.id;
            }
          }

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'REPAIR_STARTED',
            jobId: job.id,
            beforeStage: 'PARTS_READY',
            afterStage: 'IN_REPAIR',
            reason: `Started repair work on ${job.displayNumber} in ${job.bay ?? 'assigned bay'}`,
          });
          appendWorkLog(draft, authUser, {
            jobId: job.id,
            branchId: job.branchId,
            action: 'REPAIR_STARTED',
            beforeState: 'PARTS_READY',
            afterState: 'IN_REPAIR',
            note: `Repair started in ${job.bay ?? 'assigned bay'} across ${jobTasks.length} approved task(s).`,
            timestamp: now,
          });
          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/work-logs (append-only task/repair execution work log)
  app.post(
    '/api/jobs/:id/work-logs',
    requireAuth,
    requireRoles('TECHNICIAN', 'PARTS', 'QC', 'ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = CreateWorkLogSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid work log payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          if (parsed.data.expectedRevision !== undefined) {
            assertJobRevision(job, parsed.data.expectedRevision);
          }

          if (['DELIVERED', 'CLOSED', 'CANCELLED'].includes(job.stage)) {
            throw new HttpError(409, 'INVALID_STAGE', `Cannot append work logs in read-only stage ${job.stage}`);
          }
          if (
            authUser.role === 'TECHNICIAN' &&
            job.assignedTechnicianId &&
            job.assignedTechnicianId !== authUser.id
          ) {
            throw new HttpError(403, 'FORBIDDEN_ASSIGNMENT', 'Only the assigned technician may log task work on this job');
          }

          let taskRepairType: string | null = null;
          let taskBeforeState: string | null = null;
          if (parsed.data.taskId) {
            const task = draft.tasks.find((t) => t.id === parsed.data.taskId && job.taskIds.includes(t.id));
            if (!task) {
              throw new HttpError(404, 'TASK_NOT_FOUND', 'Referenced task does not belong to this job');
            }
            taskRepairType = task.repairType;
            taskBeforeState = task.status;
            if (parsed.data.partsConsumed && parsed.data.partsConsumed.length > 0) {
              task.partsConsumed = parsed.data.partsConsumed;
            }
            if (parsed.data.linkedEvidenceIds && parsed.data.linkedEvidenceIds.length > 0) {
              task.linkedEvidenceIds = Array.from(
                new Set([...(task.linkedEvidenceIds ?? []), ...parsed.data.linkedEvidenceIds]),
              );
            }
          }

          const now = new Date().toISOString();
          const entry = appendWorkLog(draft, authUser, {
            jobId: job.id,
            branchId: job.branchId,
            taskId: parsed.data.taskId ?? null,
            repairType: taskRepairType,
            action: parsed.data.action,
            beforeState: taskBeforeState ?? job.stage,
            afterState: taskBeforeState ?? job.stage,
            note: parsed.data.note,
            partsConsumed: parsed.data.partsConsumed,
            linkedEvidenceIds: parsed.data.linkedEvidenceIds,
            timestamp: now,
          });

          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'WORK_LOG_APPENDED',
            jobId: job.id,
            beforeStage: job.stage,
            afterStage: job.stage,
            reason: `${parsed.data.action}${taskRepairType ? ` [${taskRepairType}]` : ''}: ${parsed.data.note}`,
          });

          return { job, workLogEntry: entry };
        });

        const integrityBlockers = await collectJobIntegrityBlockers(config, state, result.job);
        res.status(201).json({
          ...buildJobDetail(state, result.job, integrityBlockers),
          workLogEntry: result.workLogEntry,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/complete-task
  app.post(
    '/api/jobs/:id/complete-task',
    requireAuth,
    requireRoles('TECHNICIAN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = CompleteTaskSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid task completion payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (!['IN_REPAIR', 'QC_REWORK'].includes(job.stage)) {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Tasks can only be completed while job is IN_REPAIR or QC_REWORK (current: ${job.stage})`,
            );
          }
          if (authUser.role === 'TECHNICIAN' && job.assignedTechnicianId !== authUser.id) {
            throw new HttpError(403, 'FORBIDDEN_ASSIGNMENT', 'Only the assigned technician may complete repair tasks');
          }
          if (!job.taskIds.includes(parsed.data.taskId)) {
            throw new HttpError(404, 'TASK_NOT_FOUND', 'Task does not belong to active approved estimate of this job');
          }

          const task = draft.tasks.find((t) => t.id === parsed.data.taskId);
          if (!task) {
            throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found');
          }

          const beforeStatus = task.status;
          const now = new Date().toISOString();

          const taskConfigSnap = task.taskConfigSnapshot ?? null;
          if (
            parsed.data.customTaskValues !== undefined ||
            (taskConfigSnap?.taskFields.length ?? 0) > 0
          ) {
            const pinnedJobSetup = getPinnedSnapshotForRecord(draft, job);
            const taskValidationSnap: WorkshopSetupRuntimeSnapshot | null = taskConfigSnap
              ? {
                  ...(pinnedJobSetup ??
                    buildStandardBaselineSnapshot(
                      job.branchId,
                      job.serviceType ?? ALL_SERVICES_SCOPE,
                    )),
                  fields: taskConfigSnap.taskFields,
                  checklistItems: taskConfigSnap.taskChecklistItems,
                  pinnedDropdownMasters: taskConfigSnap.pinnedDropdownMasters,
                }
              : pinnedJobSetup;
            const effectiveFieldInputs =
              parsed.data.customTaskValues ??
              (task.customTaskValues?.length
                ? task.customTaskValues.map((v) => ({
                    fieldId: v.fieldId,
                    value: v.value,
                    ...(v.attachmentId ? { attachmentId: v.attachmentId } : {}),
                    ...(v.notApplicable ? { notApplicable: true } : {}),
                    ...(v.naReason ? { naReason: v.naReason } : {}),
                  }))
                : undefined);
            const validatedTaskValues = validateCustomFieldValuesForSection({
              snapshot: taskValidationSnap,
              defsOverride: taskConfigSnap?.taskFields,
              section: 'TASK',
              inputs: effectiveFieldInputs,
              actorId: authUser.id,
              now,
              enforceRequired: true,
              checkpointFilter: 'BEFORE_TASK_COMPLETE',
              existingValues: task.customTaskValues,
              state: draft,
              branchId: job.branchId,
              actorUser: authUser,
            });
            task.customTaskValues = validatedTaskValues;
          }

          if (
            parsed.data.taskChecklistValues !== undefined ||
            (taskConfigSnap?.taskChecklistItems.length ?? 0) > 0
          ) {
            const pinnedJobSetup = getPinnedSnapshotForRecord(draft, job);
            const effectiveChecklistInputs =
              parsed.data.taskChecklistValues ??
              (task.taskChecklistValues?.length
                ? task.taskChecklistValues.map((v) => ({
                    itemId: v.itemId,
                    status: v.status,
                    ...(v.note ? { note: v.note } : {}),
                    ...(v.naReason ? { naReason: v.naReason } : {}),
                  }))
                : undefined);
            const validatedTaskChecklist = validateCustomChecklistValues({
              snapshot: pinnedJobSetup,
              sectionFilter: 'TASK',
              defsOverride: taskConfigSnap?.taskChecklistItems,
              inputs: effectiveChecklistInputs,
              actorId: authUser.id,
              now,
              enforceRequired: true,
            });
            task.taskChecklistValues = validatedTaskChecklist;
          }

          if (!task.startedAt) {
            task.startedAt = now;
            task.startedBy = authUser.id;
          }
          task.status = 'COMPLETED';
          task.actualWork = parsed.data.actualWork;
          task.completedAt = now;
          task.completedBy = authUser.id;

          const issuedForTask = draft.reservations.filter(
            (r) => r.jobId === job.id && r.taskId === task.id && r.state === 'ISSUED',
          );
          const resolvedPartsConsumed =
            parsed.data.partsConsumed !== undefined
              ? parsed.data.partsConsumed
              : issuedForTask.length > 0
                ? issuedForTask.map((r) => ({ sku: r.sku, qty: r.qty }))
                : undefined;
          if (resolvedPartsConsumed && resolvedPartsConsumed.length > 0) {
            task.partsConsumed = resolvedPartsConsumed;
          }
          if (parsed.data.linkedEvidenceIds && parsed.data.linkedEvidenceIds.length > 0) {
            task.linkedEvidenceIds = Array.from(
              new Set([...(task.linkedEvidenceIds ?? []), ...parsed.data.linkedEvidenceIds]),
            );
          }

          if (parsed.data.actualCause !== undefined) job.actualCause = parsed.data.actualCause;
          if (parsed.data.repairSummary !== undefined) job.repairSummary = parsed.data.repairSummary;
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          // Only the authenticated assigned TECHNICIAN satisfies TECHNICIAN_CONFIRMATION
          if (authUser.role === 'TECHNICIAN' && job.assignedTechnicianId === authUser.id) {
            const techEvs = recordTechnicianConfirmationForTask(draft, job, task, authUser, now);
            if (techEvs.length > 0) {
              task.linkedEvidenceIds = Array.from(
                new Set([...(task.linkedEvidenceIds ?? []), ...techEvs.map((e) => e.id)]),
              );
            }
          }

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'REPAIR_TASK_COMPLETED',
            jobId: job.id,
            beforeStage: job.stage,
            afterStage: job.stage,
            reason: `Completed task ${task.repairType} (${task.id})`,
          });
          appendWorkLog(draft, authUser, {
            jobId: job.id,
            branchId: job.branchId,
            taskId: task.id,
            repairType: task.repairType,
            action: 'TASK_COMPLETED',
            beforeState: beforeStatus,
            afterState: 'COMPLETED',
            note: parsed.data.actualWork,
            partsConsumed: task.partsConsumed,
            linkedEvidenceIds: task.linkedEvidenceIds,
            timestamp: now,
          });
          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/cancel
  app.post(
    '/api/jobs/:id/cancel',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = CancelJobSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid cancel payload', parsed.error.flatten());
        }

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (['PAID', 'DELIVERED', 'CLOSED', 'CANCELLED'].includes(job.stage)) {
            throw new HttpError(409, 'INVALID_STAGE', `Cannot cancel job in stage ${job.stage}`);
          }

          const beforeStage = job.stage;
          const now = new Date().toISOString();
          const released = releaseIssuedReservationsForJob(draft, job.id, now);
          job.stage = 'CANCELLED';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'JOB_CANCELLED',
            jobId: job.id,
            beforeStage,
            afterStage: 'CANCELLED',
            reason: `Cancelled ${job.displayNumber} (released ${released} stock reservations): ${parsed.data.reason}`,
          });
          return job;
        });

        res.json(buildJobDetail(state, result));
      } catch (err) {
        next(err);
      }
    },
  );

  // Phase 3: Collective Repair Intelligence — Find Similar Repair Cases
  app.post(
    '/api/jobs/:id/similar-cases',
    requireAuth,
    requireRoles('ADVISOR', 'TECHNICIAN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = SimilarCasesRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(
            400,
            'VALIDATION_ERROR',
            'Invalid similar-cases search parameters',
            parsed.error.flatten(),
          );
        }

        const snap = store.getSnapshot();
        const job = snap.jobs.find((j) => j.id === id);
        if (!job) {
          throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        }
        const ctx = assertOwnedAndBranch(req, snap, job, 'Job card');
        if (parsed.data.expectedRevision !== undefined) {
          assertJobRevision(job, parsed.data.expectedRevision);
        }

        const vehicle = snap.vehicles.find((v) => v.id === job.vehicleId);
        if (!vehicle) {
          throw new HttpError(404, 'NOT_FOUND', 'Connected vehicle not found for job card');
        }
        assertCompanyOwnership(snap, ctx, vehicle, 'Vehicle');

        const result = await knowledge.searchSimilarCasesForJob(authUser, job, vehicle, {
          threshold: parsed.data.threshold,
          maxResults: parsed.data.maxResults,
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // =========================================================================
  // Phase 4: Digital Repair Proof & Intelligent Quality Verification
  // =========================================================================

  // GET /api/jobs/:id/requirements
  app.get(
    '/api/jobs/:id/requirements',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const snap = store.getSnapshot();
        const job = snap.jobs.find((j) => j.id === id);
        if (!job) {
          throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        }
        assertOwnedAndBranch(req, snap, job, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, snap, job);
        const detail = buildJobDetail(snap, job, integrityBlockers);
        res.json({
          jobId: job.id,
          displayNumber: job.displayNumber,
          stage: job.stage,
          estimateVersion: job.approval?.estimateVersion ?? job.estimateVersion,
          requirements: detail.requirements,
          evidence: detail.evidence,
          qcReviews: detail.qcReviews,
          evidenceProgress: detail.evidenceProgress,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/requirements/:rid/evidence
  app.post(
    '/api/jobs/:id/requirements/:rid/evidence',
    requireAuth,
    runSingleEvidenceUpload,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      let storedFilenameToCleanup: string | null = null;
      try {
        const authUser = req.authUser!;
        const jobId = getParamId(req, 'id');
        const requirementId = getParamId(req, 'rid');

        const snap = store.getSnapshot();
        const job = snap.jobs.find((j) => j.id === jobId);
        if (!job) {
          throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        }
        assertOwnedAndBranch(req, snap, job, 'Job card');

        if (['BILLED', 'PAID', 'DELIVERED', 'CLOSED', 'CANCELLED'].includes(job.stage)) {
          throw new HttpError(
            409,
            'INVALID_STAGE',
            `Evidence cannot be attached or replaced once a job reaches stage ${job.stage}.`,
          );
        }

        if (job.approval?.decision !== 'APPROVED') {
          throw new HttpError(
            409,
            'NO_APPROVED_ESTIMATE',
            'Evidence can only be attached after an estimate has been approved.',
          );
        }

        const requirement = snap.jobRequirements.find((r) => r.id === requirementId);
        if (!requirement || requirement.jobId !== job.id) {
          throw new HttpError(
            404,
            'REQUIREMENT_NOT_FOUND',
            'Evidence requirement does not belong to this job card.',
          );
        }
        if (requirement.estimateVersion !== job.approval.estimateVersion) {
          throw new HttpError(
            409,
            'STALE_REQUIREMENT',
            `Requirement belongs to old estimate v${requirement.estimateVersion}, not active approved v${job.approval.estimateVersion}.`,
          );
        }
        if (requirement.type === 'QC_SUPERVISOR') {
          throw new HttpError(
            403,
            'FORBIDDEN_DIRECT_QC',
            'QC_SUPERVISOR approval can only be recorded via independent /api/jobs/:id/qc-review.',
          );
        }
        if (!requirement.allowedRoles.includes(authUser.role)) {
          throw new HttpError(
            403,
            'FORBIDDEN_ROLE',
            `Role ${authUser.role} is not permitted to submit ${requirement.type} evidence (allowed: ${requirement.allowedRoles.join(', ')}).`,
          );
        }
        if (
          authUser.role === 'TECHNICIAN' &&
          job.assignedTechnicianId &&
          job.assignedTechnicianId !== authUser.id
        ) {
          throw new HttpError(
            403,
            'FORBIDDEN_ASSIGNMENT',
            'Only the assigned technician may submit technician evidence for this job.',
          );
        }

        const task = snap.tasks.find((t) => t.id === requirement.taskId);
        if (!task || !job.taskIds.includes(task.id)) {
          throw new HttpError(404, 'TASK_NOT_FOUND', 'Parent repair task not found on active job.');
        }

        const rawExpectedRev = req.body?.expectedRevision;
        let expectedRevision: number | undefined;
        if (rawExpectedRev !== undefined && rawExpectedRev !== '') {
          const parsedRev = Number(rawExpectedRev);
          if (!Number.isInteger(parsedRev) || parsedRev <= 0) {
            throw new HttpError(400, 'VALIDATION_ERROR', 'expectedRevision must be a positive integer');
          }
          assertJobRevision(job, parsedRev);
          expectedRevision = parsedRev;
        }

        const syntheticFlag =
          req.body?.syntheticFixture === true || req.body?.syntheticFixture === 'true';

        // Non-file requirement types: MATERIAL_ISSUE and TECHNICIAN_CONFIRMATION
        if (requirement.type === 'MATERIAL_ISSUE' || requirement.type === 'TECHNICIAN_CONFIRMATION') {
          const parsedAction = VerifyRequirementActionSchema.safeParse({
            expectedRevision,
            syntheticFixture: syntheticFlag,
            note: typeof req.body?.note === 'string' ? req.body.note : undefined,
          });
          if (!parsedAction.success) {
            throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid verification request', parsedAction.error.flatten());
          }

          const { state, result } = await store.mutate((draft) => {
            const dJob = draft.jobs.find((j) => j.id === jobId);
            if (!dJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
            if (expectedRevision !== undefined) assertJobRevision(dJob, expectedRevision);
            if (['BILLED', 'PAID', 'DELIVERED', 'CLOSED', 'CANCELLED'].includes(dJob.stage)) {
              throw new HttpError(409, 'INVALID_STAGE', `Cannot modify evidence in stage ${dJob.stage}`);
            }
            const dReq = draft.jobRequirements.find((r) => r.id === requirementId && r.jobId === dJob.id);
            if (!dReq) throw new HttpError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');
            const dTask = draft.tasks.find((t) => t.id === dReq.taskId);
            if (!dTask) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found');

            const now = new Date().toISOString();
            const beforeStage = dJob.stage;
            if (dJob.stage === 'QC_PASSED' || dJob.stage === 'QC_PENDING') {
              dJob.qcReviewId = null;
              for (const r of draft.jobRequirements) {
                if (
                  r.jobId === dJob.id &&
                  r.estimateVersion === dReq.estimateVersion &&
                  r.type === 'QC_SUPERVISOR'
                ) {
                  r.validationStatus = 'PENDING';
                }
              }
              dJob.stage = 'IN_REPAIR';
              addAudit(draft, authUser, {
                branchId: dJob.branchId,
                action: 'QC_INVALIDATED_EVIDENCE_CHANGED',
                jobId: dJob.id,
                beforeStage,
                afterStage: 'IN_REPAIR',
                reason: `Revoked prior QC status because ${dReq.type} was re-verified`,
              });
            }

            let createdEv: EvidenceRecord;
            if (dReq.type === 'MATERIAL_ISSUE') {
              createdEv = evaluateMaterialIssueRequirement(draft, dJob, dTask, dReq, authUser, now);
            } else {
              if (authUser.role !== 'TECHNICIAN' || dJob.assignedTechnicianId !== authUser.id) {
                throw new HttpError(
                  403,
                  'FORBIDDEN_ASSIGNMENT',
                  'Only the authenticated assigned TECHNICIAN can confirm completed repair work.',
                );
              }
              if (dTask.status !== 'COMPLETED' || !dTask.actualWork.trim()) {
                throw new HttpError(
                  409,
                  'TASK_INCOMPLETE',
                  `Task ${dTask.repairType} must be marked COMPLETED with actual work notes before confirmation.`,
                );
              }
              const createdList = recordTechnicianConfirmationForTask(
                draft,
                dJob,
                dTask,
                authUser,
                now,
              );
              if (!createdList.length) {
                throw new HttpError(
                  409,
                  'TECH_CONFIRMATION_UNAVAILABLE',
                  `No active TECHNICIAN_CONFIRMATION requirement matched task ${dTask.repairType} on approved estimate v${dTask.approvedEstimateVersion}.`,
                );
              }
              createdEv = createdList[0];
            }

            dTask.linkedEvidenceIds = Array.from(
              new Set([...(dTask.linkedEvidenceIds ?? []), createdEv.id]),
            );
            dJob.revision += 1;
            dJob.updatedAt = now;
            dJob.updatedBy = authUser.id;
            addAudit(draft, authUser, {
              branchId: dJob.branchId,
              action: 'EVIDENCE_VERIFIED',
              jobId: dJob.id,
              beforeStage: dJob.stage,
              afterStage: dJob.stage,
              reason: `${dReq.type} (${createdEv.validationStatus}): ${createdEv.reason}`,
            });
            appendWorkLog(draft, authUser, {
              jobId: dJob.id,
              branchId: dJob.branchId,
              taskId: dTask.id,
              repairType: dTask.repairType,
              action: 'EVIDENCE_SUBMITTED',
              afterState: createdEv.validationStatus,
              note: `${dReq.type}: ${createdEv.reason}`,
              linkedEvidenceIds: [createdEv.id],
              timestamp: now,
            });

            return { ev: createdEv, req: dReq, job: dJob };
          });

          const integrityBlockers = await collectJobIntegrityBlockers(config, state, result.job);
          res.status(201).json({
            evidence: result.ev,
            requirement: result.req,
            jobDetail: buildJobDetail(state, result.job, integrityBlockers),
          });
          return;
        }

        // File-backed requirements: IMAGE_QUALITY, PART_CODE, REPORT_OCR
        if (!req.file) {
          throw new HttpError(
            400,
            'FILE_REQUIRED',
            `An uploaded PNG or JPEG image file is required for ${requirement.type}.`,
          );
        }

        const tpl = snap.evidenceTemplates.find(
          (t) => t.repairType === task.repairType && t.version === requirement.templateVersion,
        );
        const tplReq =
          tpl?.requirements.find((r) => r.requirementKey === requirement.requirementKey) ??
          snap.conditionalPartRequirements.find(
            (r) => r.requirementKey === requirement.requirementKey,
          );

        const prepared = await validateAndDecodeUploadedImage(
          req.file.buffer,
          req.file.originalname,
          tplReq,
        );

        // Enforce no duplicate binary file reuse across DIFFERENT jobs
        const duplicateCrossJob = snap.evidence.find(
          (ev) => ev.sha256 === prepared.sha256 && ev.jobId !== job.id,
        );
        if (duplicateCrossJob) {
          throw new HttpError(
            409,
            'DUPLICATE_EVIDENCE_HASH',
            `This exact file (SHA-256 ${prepared.sha256.slice(0, 12)}) was already uploaded on another job and cannot be reused across jobs.`,
            { sha256: prepared.sha256, existingJobId: duplicateCrossJob.jobId },
          );
        }

        let validationStatus: EvidenceRecord['validationStatus'] = 'FAILED';
        let reason = '';
        let metrics: EvidenceRecord['metrics'] = null;
        let decodedValue: string | null = null;
        let matchedSkus: string[] = [];
        let extractedText: string | null = null;
        let confidence: number | null = null;

        if (requirement.type === 'IMAGE_QUALITY') {
          const imgEval = evaluateImageQuality(prepared, tplReq);
          metrics = imgEval.metrics;
          validationStatus = imgEval.validationStatus;
          reason = imgEval.reason;
        } else if (requirement.type === 'PART_CODE') {
          const issuedSkus = snap.reservations
            .filter((r) => r.jobId === job.id && r.taskId === task.id && r.state === 'ISSUED')
            .map((r) => r.sku);
          const partEval = evaluatePartCode(prepared, {
            requiredSkus: task.requiredPartSku,
            issuedSkus,
          });
          decodedValue = partEval.decodedValue;
          matchedSkus = partEval.matchedSkus;
          validationStatus = partEval.validationStatus;
          reason = partEval.reason;
        } else if (requirement.type === 'REPORT_OCR') {
          const ocrEval = await evaluateReportOcr(req.file.buffer, {
            jobDisplayNumber: job.displayNumber,
            taskRepairType: task.repairType,
            tesseractCacheDir: config.tesseractCacheDir,
            tplReq,
          });
          extractedText = ocrEval.extractedText;
          confidence = ocrEval.confidence;
          validationStatus = ocrEval.validationStatus;
          reason = ocrEval.reason;
        } else {
          throw new HttpError(422, 'UNSUPPORTED_REQUIREMENT_TYPE', `Unsupported requirement type: ${requirement.type}`);
        }

        const ext = prepared.detectedMime === 'image/png' ? 'png' : 'jpg';
        const storedFilename = `${crypto.randomUUID()}.${ext}`;
        await savePrivateEvidenceFile(config, storedFilename, req.file.buffer);
        storedFilenameToCleanup = storedFilename;

        const { state, result } = await store.mutate((draft) => {
          const dJob = draft.jobs.find((j) => j.id === jobId);
          if (!dJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          if (expectedRevision !== undefined) assertJobRevision(dJob, expectedRevision);
          if (['BILLED', 'PAID', 'DELIVERED', 'CLOSED', 'CANCELLED'].includes(dJob.stage)) {
            throw new HttpError(409, 'INVALID_STAGE', `Cannot attach evidence in stage ${dJob.stage}`);
          }
          const dReq = draft.jobRequirements.find((r) => r.id === requirementId && r.jobId === dJob.id);
          if (!dReq) throw new HttpError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');

          const dupRace = draft.evidence.find(
            (ev) => ev.sha256 === prepared.sha256 && ev.jobId !== dJob.id,
          );
          if (dupRace) {
            throw new HttpError(
              409,
              'DUPLICATE_EVIDENCE_HASH',
              'This exact file SHA-256 already exists on another job.',
            );
          }

          const now = new Date().toISOString();
          const beforeStage = dJob.stage;
          if (dJob.stage === 'QC_PASSED' || dJob.stage === 'QC_PENDING') {
            dJob.qcReviewId = null;
            for (const r of draft.jobRequirements) {
              if (
                r.jobId === dJob.id &&
                r.estimateVersion === dReq.estimateVersion &&
                r.type === 'QC_SUPERVISOR'
              ) {
                r.validationStatus = 'PENDING';
              }
            }
            dJob.stage = 'IN_REPAIR';
            addAudit(draft, authUser, {
              branchId: dJob.branchId,
              action: 'QC_INVALIDATED_EVIDENCE_CHANGED',
              jobId: dJob.id,
              beforeStage,
              afterStage: 'IN_REPAIR',
              reason: `Replaced ${dReq.type} evidence; revoked previous QC review and returned to IN_REPAIR`,
            });
          }

          const priorCount = draft.evidence.filter((e) => e.requirementId === dReq.id).length;
          const ev: EvidenceRecord = {
            id: crypto.randomUUID(),
            requirementId: dReq.id,
            jobId: dJob.id,
            taskId: dReq.taskId,
            estimateVersion: dReq.estimateVersion,
            requirementType: dReq.type,
            version: priorCount + 1,
            storedFilename,
            originalFilename: prepared.safeOriginalFilename,
            sha256: prepared.sha256,
            detectedMime: prepared.detectedMime,
            byteSize: prepared.byteSize,
            extractedText,
            confidence,
            decodedValue,
            matchedSkus,
            metrics,
            validationStatus,
            reason,
            uploadedBy: authUser.id,
            uploadedByRole: authUser.role,
            uploadedAt: now,
            syntheticFixture: syntheticFlag,
          };

          draft.evidence.push(ev);
          dReq.validationStatus = validationStatus;
          dReq.activeEvidenceId = ev.id;
          const parentTask = draft.tasks.find((t) => t.id === dReq.taskId);
          if (parentTask) {
            parentTask.linkedEvidenceIds = Array.from(
              new Set([...(parentTask.linkedEvidenceIds ?? []), ev.id]),
            );
          }
          dJob.revision += 1;
          dJob.updatedAt = now;
          dJob.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: dJob.branchId,
            action: `EVIDENCE_${validationStatus}`,
            jobId: dJob.id,
            beforeStage: dJob.stage,
            afterStage: dJob.stage,
            reason: `Uploaded ${dReq.type} v${ev.version} (${validationStatus}): ${reason}`,
          });
          appendWorkLog(draft, authUser, {
            jobId: dJob.id,
            branchId: dJob.branchId,
            taskId: dReq.taskId,
            repairType: parentTask?.repairType ?? null,
            action: 'EVIDENCE_SUBMITTED',
            afterState: validationStatus,
            note: `${dReq.type} v${ev.version} (${validationStatus}): ${reason}`,
            linkedEvidenceIds: [ev.id],
            timestamp: now,
          });

          return { ev, req: dReq, job: dJob };
        });

        // Persisted cleanly — do not unlink
        storedFilenameToCleanup = null;

        const integrityBlockers = await collectJobIntegrityBlockers(config, state, result.job);
        res.status(201).json({
          evidence: result.ev,
          requirement: result.req,
          jobDetail: buildJobDetail(state, result.job, integrityBlockers),
        });
      } catch (err) {
        if (storedFilenameToCleanup) {
          await deletePrivateEvidenceFileQuietly(config, storedFilenameToCleanup);
        }
        next(err);
      }
    },
  );

  // GET /api/evidence/:id/file (authenticated + branch isolation + live SHA-256 verification)
  app.get(
    '/api/evidence/:id/file',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const evidenceId = getParamId(req);
        const snap = store.getSnapshot();
        const ev = snap.evidence.find((e) => e.id === evidenceId);
        if (!ev) {
          throw new HttpError(404, 'NOT_FOUND', 'Evidence record not found');
        }
        const job = snap.jobs.find((j) => j.id === ev.jobId);
        if (!job) {
          throw new HttpError(404, 'NOT_FOUND', 'Connected job card not found');
        }
        assertOwnedAndBranch(req, snap, job, 'Job card');

        if (!ev.storedFilename || !ev.sha256) {
          throw new HttpError(404, 'NO_FILE_ATTACHED', 'This evidence record does not have a binary file');
        }

        const integrity = await verifyEvidenceFileIntegrity(config, ev);
        if (!integrity.ok) {
          const status = integrity.code === 'MISSING' ? 404 : 409;
          throw new HttpError(status, integrity.code === 'MISSING' ? 'EVIDENCE_FILE_MISSING' : 'INTEGRITY_MISMATCH', integrity.message, {
            evidenceId: ev.id,
            expectedSha256: ev.sha256,
            actualSha256: integrity.actualSha256 ?? null,
          });
        }

        const safePath = resolveSafeEvidencePath(config, ev.storedFilename);
        res.setHeader('Content-Type', ev.detectedMime ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', `inline; filename="${ev.storedFilename}"`);
        fs.createReadStream(safePath).pipe(res);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/submit-qc
  app.post(
    '/api/jobs/:id/submit-qc',
    requireAuth,
    requireRoles('TECHNICIAN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = SubmitQcSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid submit-qc payload', parsed.error.flatten());
        }

        const preSnap = store.getSnapshot();
        const preJob = preSnap.jobs.find((j) => j.id === id);
        if (!preJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, preSnap, preJob, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, preSnap, preJob);

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          if (!['IN_REPAIR', 'QC_REWORK'].includes(job.stage)) {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Job must be IN_REPAIR or QC_REWORK before submitting for QC (current: ${job.stage}).`,
            );
          }
          if (authUser.role === 'TECHNICIAN' && job.assignedTechnicianId !== authUser.id) {
            throw new HttpError(
              403,
              'FORBIDDEN_ASSIGNMENT',
              'Only the assigned technician or branch manager can submit this job for QC.',
            );
          }

          const tasks = draft.tasks.filter((t) => job.taskIds.includes(t.id));
          const requirements = draft.jobRequirements.filter(
            (r) =>
              r.jobId === job.id &&
              (job.approval?.decision === 'APPROVED'
                ? r.estimateVersion === job.approval.estimateVersion
                : false),
          );
          const reservations = draft.reservations.filter((r) => r.jobId === job.id);
          const evidence = draft.evidence.filter((e) => e.jobId === job.id);
          const progress = computeEvidenceProgress(
            job,
            tasks,
            requirements,
            evidence,
            reservations,
            integrityBlockers,
          );

          if (!progress.readyForQcSubmission) {
            throw new HttpError(
              409,
              'QC_SUBMISSION_BLOCKED',
              `Cannot submit ${job.displayNumber} for QC: ${progress.blockers[0]?.message ?? 'mandatory evidence incomplete.'}`,
              { blockers: progress.blockers },
            );
          }

          validateTaskCheckpointBeforeQc(tasks);

          const beforeStage = job.stage;
          const now = new Date().toISOString();
          // Clear any old REJECTED state on QC_SUPERVISOR requirement when resubmitting from QC_REWORK
          for (const reqItem of requirements) {
            if (reqItem.type === 'QC_SUPERVISOR' && reqItem.validationStatus === 'FAILED') {
              reqItem.validationStatus = 'PENDING';
            }
          }
          job.stage = 'QC_PENDING';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'SUBMITTED_FOR_QC',
            jobId: job.id,
            beforeStage,
            afterStage: 'QC_PENDING',
            reason: `Submitted ${job.displayNumber} for independent QC (${progress.passedNonQc}/${progress.totalNonQcRequired} non-QC requirements verified)`,
          });
          return job;
        });

        res.json(buildJobDetail(state, result, integrityBlockers));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/qc-review (QC role only; prohibits technician self-approval)
  app.post(
    '/api/jobs/:id/qc-review',
    requireAuth,
    requireRoles('QC'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = QcReviewRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid QC review payload', parsed.error.flatten());
        }

        const preSnap = store.getSnapshot();
        const preJob = preSnap.jobs.find((j) => j.id === id);
        if (!preJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, preSnap, preJob, 'Job card');
        assertQcIndependence(preSnap, preJob, authUser.id);
        const integrityBlockers = await collectJobIntegrityBlockers(config, preSnap, preJob);

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);
          assertQcIndependence(draft, job, authUser.id);

          if (job.stage !== 'QC_PENDING') {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Job must be in QC_PENDING for QC review (current: ${job.stage}).`,
            );
          }

          if (job.approval?.decision !== 'APPROVED') {
            throw new HttpError(409, 'NO_APPROVED_ESTIMATE', 'Job has no active customer approval.');
          }

          const tasks = draft.tasks.filter((t) => job.taskIds.includes(t.id));
          const requirements = draft.jobRequirements.filter(
            (r) => r.jobId === job.id && r.estimateVersion === job.approval!.estimateVersion,
          );
          const reservations = draft.reservations.filter((r) => r.jobId === job.id);
          const evidence = draft.evidence.filter((e) => e.jobId === job.id);
          const progress = computeEvidenceProgress(
            job,
            tasks,
            requirements,
            evidence,
            reservations,
            integrityBlockers,
          );

          const evidenceSnapshotHashes = requirements
            .filter((r) => r.type !== 'QC_SUPERVISOR' && r.activeEvidenceId)
            .map((r) => {
              const ev = evidence.find((e) => e.id === r.activeEvidenceId);
              return {
                requirementId: r.id,
                evidenceId: r.activeEvidenceId!,
                sha256: ev?.sha256 ?? null,
                requirementType: r.type,
              };
            });

          const now = new Date().toISOString();
          const qcReqs = requirements.filter((r) => r.type === 'QC_SUPERVISOR');

          const evidenceResults: QcEvidenceResultSummary[] = requirements
            .filter((r) => r.type !== 'QC_SUPERVISOR')
            .map((r) => {
              const activeEv = r.activeEvidenceId
                ? evidence.find((e) => e.id === r.activeEvidenceId)
                : null;
              return {
                requirementId: r.id,
                taskId: r.taskId,
                requirementType: r.type,
                validationStatus: r.validationStatus,
                evidenceId: r.activeEvidenceId ?? null,
                reason: activeEv?.reason ?? `Requirement status: ${r.validationStatus}`,
              };
            });

          const taskChecks =
            parsed.data.taskChecks && parsed.data.taskChecks.length > 0
              ? parsed.data.taskChecks
              : tasks.map((t) => ({
                  taskId: t.id,
                  repairType: t.repairType,
                  passed: parsed.data.decision === 'APPROVED',
                  notes: parsed.data.notes,
                }));

          if (parsed.data.decision === 'APPROVED') {
            if (!progress.readyForQcApproval) {
              throw new HttpError(
                409,
                'QC_APPROVAL_BLOCKED',
                `Cannot approve QC: ${progress.blockers[0]?.message ?? 'mandatory evidence missing or integrity check failed.'}`,
                { blockers: progress.blockers },
              );
            }
            if (!parsed.data.physicalInspectionConfirmed) {
              throw new HttpError(
                422,
                'PHYSICAL_INSPECTION_REQUIRED',
                'QC approval requires confirming physical inspection attestation (physicalInspectionConfirmed: true).',
              );
            }

            const review: QcReview = {
              id: crypto.randomUUID(),
              jobId: job.id,
              estimateVersion: job.approval.estimateVersion,
              evidenceSnapshotHashes,
              decision: 'APPROVED',
              physicalInspectionConfirmed: true,
              notes: parsed.data.notes,
              taskChecks,
              ...(parsed.data.beforeAfterFindings
                ? { beforeAfterFindings: parsed.data.beforeAfterFindings }
                : {}),
              evidenceResults,
              reviewerId: authUser.id,
              reviewerRole: authUser.role,
              reviewedAt: now,
            };
            draft.qcReviews.push(review);

            for (const qReq of qcReqs) {
              qReq.validationStatus = 'PASSED';
            }
            job.qcReviewId = review.id;
            job.stage = 'QC_PASSED';
            job.revision += 1;
            job.updatedAt = now;
            job.updatedBy = authUser.id;

            addAudit(draft, authUser, {
              branchId: job.branchId,
              action: 'QC_APPROVED',
              jobId: job.id,
              beforeStage: 'QC_PENDING',
              afterStage: 'QC_PASSED',
              reason: `QC approved estimate v${job.approval.estimateVersion} (${evidenceSnapshotHashes.length} evidence snapshot hashes recorded): ${parsed.data.notes}`,
            });
            appendWorkLog(draft, authUser, {
              jobId: job.id,
              branchId: job.branchId,
              action: 'QC_APPROVED',
              beforeState: 'QC_PENDING',
              afterState: 'QC_PASSED',
              note: parsed.data.notes,
              timestamp: now,
            });
            return job;
          }

          // REJECTED -> QC_REWORK
          const review: QcReview = {
            id: crypto.randomUUID(),
            jobId: job.id,
            estimateVersion: job.approval.estimateVersion,
            evidenceSnapshotHashes,
            decision: 'REJECTED',
            physicalInspectionConfirmed: parsed.data.physicalInspectionConfirmed,
            notes: parsed.data.notes,
            taskChecks,
            ...(parsed.data.beforeAfterFindings
              ? { beforeAfterFindings: parsed.data.beforeAfterFindings }
              : {}),
            evidenceResults,
            reviewerId: authUser.id,
            reviewerRole: authUser.role,
            reviewedAt: now,
          };
          draft.qcReviews.push(review);

          for (const qReq of qcReqs) {
            qReq.validationStatus = 'FAILED';
          }
          job.qcReviewId = null;
          job.stage = 'QC_REWORK';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'QC_REJECTED',
            jobId: job.id,
            beforeStage: 'QC_PENDING',
            afterStage: 'QC_REWORK',
            reason: `QC rejected & returned to rework: ${parsed.data.notes}`,
          });
          appendWorkLog(draft, authUser, {
            jobId: job.id,
            branchId: job.branchId,
            action: 'QC_REJECTED',
            beforeState: 'QC_PENDING',
            afterState: 'QC_REWORK',
            note: parsed.data.notes,
            timestamp: now,
          });
          return job;
        });

        res.json(buildJobDetail(state, result, integrityBlockers));
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/demo/fixtures/:jobId/:requirementId (Demo mode only; generates labeled test PNG fixtures)
  app.get(
    '/api/demo/fixtures/:jobId/:requirementId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!config.demoMode) {
          throw new HttpError(403, 'DEMO_MODE_DISABLED', 'Synthetic fixture generation is only enabled in demo mode');
        }
        const authUser = req.authUser!;
        const jobId = getParamId(req, 'jobId');
        const requirementId = getParamId(req, 'requirementId');
        const variantRaw =
          typeof req.query.variant === 'string' && req.query.variant.trim()
            ? req.query.variant.trim()
            : 'valid';
        const allowedVariants: SyntheticFixtureVariant[] = [
          'valid',
          'blurry',
          'dark',
          'undersized',
          'wrong-sku',
          'unreadable',
          'wrong-job',
          'wrong-task',
          'fail-result',
          'low-contrast',
        ];
        if (!allowedVariants.includes(variantRaw as SyntheticFixtureVariant)) {
          throw new HttpError(400, 'INVALID_VARIANT', `Unsupported synthetic fixture variant: ${variantRaw}`);
        }

        const snap = store.getSnapshot();
        const job = snap.jobs.find((j) => j.id === jobId);
        if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, snap, job, 'Job card');

        const reqItem = snap.jobRequirements.find((r) => r.id === requirementId && r.jobId === job.id);
        if (!reqItem) throw new HttpError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found on job');
        const task = snap.tasks.find((t) => t.id === reqItem.taskId);
        if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Task not found');

        const issuedSkus = Array.from(
          new Set(
            snap.reservations
              .filter((r) => r.jobId === job.id && r.taskId === task.id && r.state === 'ISSUED')
              .map((r) => r.sku),
          ),
        );
        const expectedSkus = issuedSkus.length > 0 ? issuedSkus : task.requiredPartSku;

        const { buffer, filename } = await generateSyntheticFixturePng({
          requirementType: reqItem.type,
          variant: variantRaw as SyntheticFixtureVariant,
          jobDisplayNumber: job.displayNumber,
          taskRepairType: task.repairType,
          expectedSku: expectedSkus[0] ?? null,
          expectedSkus,
        });

        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(buffer);
      } catch (err) {
        next(err);
      }
    },
  );

  // ===========================================================================
  // Phase 5: Billing, Manual Demo Payment, Backend Release Gate, Knowledge Publication & Feedback
  // ===========================================================================

  // POST /api/jobs/:id/invoice
  app.post(
    '/api/jobs/:id/invoice',
    requireAuth,
    requireRoles('BILLING', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = CreateInvoiceSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid invoice creation payload', parsed.error.flatten());
        }

        const preSnap = store.getSnapshot();
        const preJob = preSnap.jobs.find((j) => j.id === id);
        if (!preJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, preSnap, preJob, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, preSnap, preJob);

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          const existingInv = draft.invoices.find((i) => i.jobId === job.id);
          if (job.invoiceId || existingInv) {
            throw new HttpError(
              409,
              'DUPLICATE_INVOICE',
              `Invoice ${existingInv?.invoiceNumber ?? job.invoiceId} has already been generated for ${job.displayNumber}.`,
              { invoiceId: existingInv?.id ?? job.invoiceId },
            );
          }

          if (job.stage !== 'QC_PASSED') {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Invoice can only be generated after QC approval (QC_PASSED). Current stage: ${job.stage}.`,
            );
          }

          const gate = computeReleaseGateStatus(draft, job, integrityBlockers);
          if (
            !gate.checks.approvedEstimateValid ||
            !gate.checks.allTasksCompleted ||
            !gate.checks.mandatoryEvidencePassed ||
            !gate.checks.evidenceIntegrityValid ||
            !gate.checks.qcApprovalValid ||
            !gate.checks.noOutstandingRework
          ) {
            const billingBlockers = gate.blockers.filter(
              (b) => !['MISSING_INVOICE', 'PAYMENT_REQUIRED', 'STAGE_NOT_PAID'].includes(b.code),
            );
            throw new HttpError(
              409,
              'INVOICE_BLOCKED',
              `Cannot generate invoice for ${job.displayNumber}: ${billingBlockers[0]?.message ?? 'QC or evidence verification failed.'}`,
              { blockers: billingBlockers },
            );
          }

          const approvedEstimate = job.estimate!;
          if (
            parsed.data.estimateVersion !== undefined &&
            parsed.data.estimateVersion !== approvedEstimate.version
          ) {
            throw new HttpError(
              409,
              'STALE_ESTIMATE_VERSION',
              `Requested estimate v${parsed.data.estimateVersion} does not match approved estimate v${approvedEstimate.version}.`,
              { requestedVersion: parsed.data.estimateVersion, approvedVersion: approvedEstimate.version },
            );
          }

          // Recompute integer paise totals directly from approved estimate items
          const invoiceItems = approvedEstimate.items.map((item) => {
            const partsTotalPaise = item.parts.reduce((acc, p) => acc + p.qty * p.unitPricePaise, 0);
            const lineTotalPaise = item.labourPaise + partsTotalPaise;
            return {
              repairType: item.repairType,
              description: item.description,
              labourPaise: item.labourPaise,
              partsTotalPaise,
              lineTotalPaise,
            };
          });
          const labourTotalPaise = invoiceItems.reduce((acc, i) => acc + i.labourPaise, 0);
          const partsTotalPaise = invoiceItems.reduce((acc, i) => acc + i.partsTotalPaise, 0);
          const totalPaise = labourTotalPaise + partsTotalPaise;

          const now = new Date().toISOString();
          const invoice: Invoice = {
            id: crypto.randomUUID(),
            tenantId: getTenantCtx(req, draft).companyId,
            invoiceNumber: nextInvoiceNumber(draft, getTenantCtx(req, draft).companyId),
            jobId: job.id,
            branchId: job.branchId,
            estimateVersion: approvedEstimate.version,
            items: invoiceItems,
            labourTotalPaise,
            partsTotalPaise,
            totalPaise,
            paymentStatus: 'UNPAID',
            paymentMethod: null,
            paymentReference: null,
            paidAmountPaise: null,
            paidAt: null,
            paidBy: null,
            syntheticManualPayment: true,
            issuedAt: now,
            issuedBy: authUser.id,
          };

          draft.invoices.push(invoice);
          job.invoiceId = invoice.id;
          job.stage = 'BILLED';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'INVOICE_GENERATED',
            jobId: job.id,
            beforeStage: 'QC_PASSED',
            afterStage: 'BILLED',
            reason: `Generated ${invoice.invoiceNumber} from approved estimate v${invoice.estimateVersion} (${invoice.totalPaise} paise)`,
          });

          return job;
        });

        res.status(201).json(buildJobDetail(state, result, integrityBlockers));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/payment (manual demo settlement — no external payment gateway)
  app.post(
    '/api/jobs/:id/payment',
    requireAuth,
    requireRoles('BILLING', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = RecordPaymentSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid manual payment payload', parsed.error.flatten());
        }

        const preSnap = store.getSnapshot();
        const preJob = preSnap.jobs.find((j) => j.id === id);
        if (!preJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, preSnap, preJob, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, preSnap, preJob);

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          const invoice = job.invoiceId
            ? draft.invoices.find((i) => i.id === job.invoiceId && i.jobId === job.id)
            : draft.invoices.find((i) => i.jobId === job.id);

          if (
            invoice?.paymentStatus === 'PAID' ||
            ['PAID', 'DELIVERED', 'CLOSED'].includes(job.stage)
          ) {
            throw new HttpError(
              409,
              'DUPLICATE_PAYMENT',
              `Invoice ${invoice?.invoiceNumber ?? ''} has already been paid for ${job.displayNumber}.`,
              { invoiceId: invoice?.id ?? null },
            );
          }

          if (job.stage !== 'BILLED' || !invoice) {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Job must have a generated invoice in BILLED stage before recording payment (current: ${job.stage}).`,
            );
          }

          if (parsed.data.invoiceId && parsed.data.invoiceId !== invoice.id) {
            throw new HttpError(
              422,
              'INVOICE_MISMATCH',
              'Submitted invoiceId does not match the active invoice on this job card.',
            );
          }

          if (
            parsed.data.estimateVersion !== undefined &&
            parsed.data.estimateVersion !== invoice.estimateVersion
          ) {
            throw new HttpError(
              409,
              'STALE_ESTIMATE_VERSION',
              `Payment estimate v${parsed.data.estimateVersion} does not match invoiced estimate v${invoice.estimateVersion}.`,
            );
          }

          if (parsed.data.amountPaise !== invoice.totalPaise) {
            throw new HttpError(
              422,
              'INVALID_PAYMENT_AMOUNT',
              `Payment amount (${parsed.data.amountPaise} paise) must match exact invoice total (${invoice.totalPaise} paise).`,
              { submittedPaise: parsed.data.amountPaise, expectedPaise: invoice.totalPaise },
            );
          }

          const gate = computeReleaseGateStatus(draft, job, integrityBlockers);
          if (
            !gate.checks.approvedEstimateValid ||
            !gate.checks.allTasksCompleted ||
            !gate.checks.mandatoryEvidencePassed ||
            !gate.checks.evidenceIntegrityValid ||
            !gate.checks.qcApprovalValid ||
            !gate.checks.noOutstandingRework
          ) {
            const paymentBlockers = gate.blockers.filter(
              (b) => !['PAYMENT_REQUIRED', 'STAGE_NOT_PAID'].includes(b.code),
            );
            throw new HttpError(
              409,
              'PAYMENT_BLOCKED',
              `Payment blocked for ${job.displayNumber}: ${paymentBlockers[0]?.message ?? 'QC or evidence integrity check failed.'}`,
              { blockers: paymentBlockers },
            );
          }

          const now = new Date().toISOString();
          invoice.paymentStatus = 'PAID';
          invoice.paymentMethod = parsed.data.paymentMethod;
          invoice.paymentReference = parsed.data.paymentReference;
          invoice.paidAmountPaise = invoice.totalPaise;
          invoice.paidAt = now;
          invoice.paidBy = authUser.id;
          invoice.syntheticManualPayment = true;

          job.stage = 'PAID';
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'DEMO_PAYMENT_RECORDED',
            jobId: job.id,
            beforeStage: 'BILLED',
            afterStage: 'PAID',
            reason: `Recorded synthetic manual payment ${invoice.paymentMethod} (${invoice.paymentReference}) of ${invoice.paidAmountPaise} paise for ${invoice.invoiceNumber}`,
          });

          return job;
        });

        res.json(buildJobDetail(state, result, integrityBlockers));
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/jobs/:id/release-status (always runs live SHA-256 + backend release checks)
  app.get(
    '/api/jobs/:id/release-status',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const snap = store.getSnapshot();
        const job = snap.jobs.find((j) => j.id === id);
        if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, snap, job, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, snap, job);
        res.json({ releaseStatus: computeReleaseGateStatus(snap, job, integrityBlockers) });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/release (atomic vehicle release + idempotent verified case creation + BGE indexing)
  app.post(
    '/api/jobs/:id/release',
    requireAuth,
    requireRoles('ADVISOR', 'BILLING', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = ReleaseVehicleSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid release payload', parsed.error.flatten());
        }

        const preSnap = store.getSnapshot();
        const preJob = preSnap.jobs.find((j) => j.id === id);
        if (!preJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, preSnap, preJob, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, preSnap, preJob);

        const mutationRes = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');

          const existingDelivery = draft.deliveries.find((d) => d.jobId === job.id);
          // Idempotent retry path: already delivered -> ensure single RepairCase exists, never duplicate delivery/invoice/case
          if ((job.stage === 'DELIVERED' || job.stage === 'CLOSED') && existingDelivery) {
            if (
              parsed.data.expectedRevision !== undefined &&
              parsed.data.expectedRevision !== job.revision &&
              parsed.data.expectedRevision !== job.revision - 1
            ) {
              assertJobRevision(job, parsed.data.expectedRevision);
            }
            const vehicle = draft.vehicles.find((v) => v.id === job.vehicleId)!;
            const branch = draft.branches.find((b) => b.id === job.branchId)!;
            const { repairCase } = publishVerifiedRepairCaseForDeliveredJob(draft, {
              job,
              vehicle,
              branch,
              completedAt: existingDelivery.timestamp,
            });
            if (!existingDelivery.publishedCaseId) {
              existingDelivery.publishedCaseId = repairCase.id;
            }
            const existingIssued = (draft.issuedReports ?? []).find((r) => r.jobId === job.id) ?? null;
            return {
              job,
              delivery: existingDelivery,
              publishedCase: repairCase,
              issuedReport: existingIssued,
              idempotentReplay: true,
            };
          }

          if (parsed.data.expectedRevision !== undefined) {
            assertJobRevision(job, parsed.data.expectedRevision);
          }

          const gate = computeReleaseGateStatus(draft, job, integrityBlockers);
          if (!gate.eligibleForRelease) {
            throw new HttpError(
              409,
              'RELEASE_BLOCKED',
              `Vehicle release blocked for ${job.displayNumber}: ${gate.blockers[0]?.message ?? 'preconditions not satisfied.'}`,
              { blockers: gate.blockers, checks: gate.checks },
            );
          }

          const now = new Date().toISOString();
          const vehicle = draft.vehicles.find((v) => v.id === job.vehicleId);
          const branch = draft.branches.find((b) => b.id === job.branchId);
          const customer = draft.customers.find((c) => c.id === job.customerId);
          const booking = draft.bookings.find((b) => b.id === job.bookingId) ?? null;
          if (!vehicle || !branch || !customer) {
            throw new HttpError(500, 'INTEGRITY_ERROR', 'Customer, vehicle, or branch missing for job release');
          }

          const qcReview = draft.qcReviews.find((q) => q.id === job.qcReviewId)!;
          const invoice = draft.invoices.find((i) => i.id === job.invoiceId)!;

          // Collect sanitized non-PII verification summary for knowledge case testsPerformed
          const passedEvidence = draft.evidence.filter(
            (e) =>
              e.jobId === job.id &&
              e.estimateVersion === job.approval!.estimateVersion &&
              e.validationStatus === 'PASSED',
          );
          const testsPerformed = [
            'Intake inspection and approved estimate verification',
            ...passedEvidence.map((e) => `${e.requirementType}: ${e.reason}`).slice(0, 6),
            `Independent QC physical review: ${qcReview.notes}`,
          ];

          job.stage = 'DELIVERED';
          job.deliveredAt = now;
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          const { repairCase, created: caseCreated } = publishVerifiedRepairCaseForDeliveredJob(
            draft,
            {
              job,
              vehicle,
              branch,
              testsPerformed,
              completedAt: now,
            },
          );

          const delivery: DeliveryRecord = {
            id: crypto.randomUUID(),
            jobId: job.id,
            branchId: job.branchId,
            invoiceId: invoice.id,
            qcReviewId: qcReview.id,
            estimateVersion: job.approval!.estimateVersion,
            releaseApprovedBy: authUser.id,
            releaseApprovedRole: authUser.role,
            confirmation:
              parsed.data.confirmation ??
              `Released ${vehicle.registration} after independent QC (${qcReview.id}) and payment (${invoice.invoiceNumber}).`,
            ...(parsed.data.outcomeSummary ? { outcomeSummary: parsed.data.outcomeSummary } : {}),
            ...(parsed.data.handoverChecklist && parsed.data.handoverChecklist.length > 0
              ? { handoverChecklist: parsed.data.handoverChecklist }
              : {}),
            ...(parsed.data.serviceRecommendations &&
            parsed.data.serviceRecommendations.length > 0
              ? { serviceRecommendations: parsed.data.serviceRecommendations }
              : {}),
            publishedCaseId: repairCase.id,
            timestamp: now,
          };
          draft.deliveries.push(delivery);

          // Atomically freeze the immutable IssuedReportRecord inside the same delivery mutation.
          // If snapshot creation fails, store.mutate throws and rolls back delivery completely.
          const issuedReport: IssuedReportRecord = buildImmutableIssuedReportSnapshot(draft, {
            job,
            booking,
            branch,
            customer,
            vehicle,
            qcReview,
            invoice,
            delivery,
            issuer: {
              id: authUser.id,
              displayName: authUser.displayName,
              role: authUser.role,
            },
            issuedAt: now,
          });
          draft.issuedReports = draft.issuedReports ?? [];
          if (!draft.issuedReports.some((r) => r.jobId === job.id)) {
            draft.issuedReports.push(issuedReport);
          }

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'VEHICLE_DELIVERED',
            jobId: job.id,
            beforeStage: 'PAID',
            afterStage: 'DELIVERED',
            reason: `Delivered vehicle ${vehicle.registration} (${delivery.id}); issued immutable report ${issuedReport.reportNumber}; published verified case ${repairCase.id}`,
          });
          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'REPORT_ISSUED_IMMUTABLE',
            jobId: job.id,
            beforeStage: 'PAID',
            afterStage: 'DELIVERED',
            reason: `Issued frozen report ${issuedReport.reportNumber} (template=${issuedReport.pinnedReportTemplate.versionId}, branding=${issuedReport.pinnedBranding.versionId}, sha256=${issuedReport.snapshotSha256.slice(0, 12)})`,
          });
          appendWorkLog(draft, authUser, {
            jobId: job.id,
            branchId: job.branchId,
            action: 'VEHICLE_DELIVERED',
            beforeState: 'PAID',
            afterState: 'DELIVERED',
            note: delivery.outcomeSummary ?? delivery.confirmation,
            timestamp: now,
          });

          if (caseCreated) {
            addAudit(draft, authUser, {
              branchId: job.branchId,
              action: 'REPAIR_CASE_PUBLISHED',
              jobId: job.id,
              beforeStage: 'DELIVERED',
              afterStage: 'DELIVERED',
              reason: `Published anonymized verified repair case ${repairCase.id} (indexStatus=PENDING)`,
            });
          }

          return {
            job,
            delivery,
            publishedCase: repairCase,
            issuedReport,
            idempotentReplay: false,
          };
        });

        // Compute BGE-small embedding after durable delivery commit; failure preserves delivery & leaves indexStatus=PENDING
        let indexingResult: { indexed: boolean; error?: string } = { indexed: true };
        if (mutationRes.result.publishedCase) {
          indexingResult = await knowledge.indexPublishedCaseById(mutationRes.result.publishedCase.id);
        }

        const latestSnap = store.getSnapshot();
        const latestJob = latestSnap.jobs.find((j) => j.id === id)!;
        const detail = buildJobDetail(latestSnap, latestJob, integrityBlockers);

        res.json({
          ...detail,
          idempotentReplay: mutationRes.result.idempotentReplay,
          indexingResult,
          issuedReport: mutationRes.result.issuedReport
            ? {
                id: mutationRes.result.issuedReport.id,
                reportNumber: mutationRes.result.issuedReport.reportNumber,
                issuedAt: mutationRes.result.issuedReport.issuedAt,
                snapshotSha256: mutationRes.result.issuedReport.snapshotSha256,
                pinnedReportTemplateVersionId:
                  mutationRes.result.issuedReport.pinnedReportTemplate.versionId,
                pinnedBrandingVersionId:
                  mutationRes.result.issuedReport.pinnedBranding.versionId,
              }
            : null,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/retry-index (retry BGE embedding for a delivered job whose case is still PENDING)
  app.post(
    '/api/jobs/:id/retry-index',
    requireAuth,
    requireRoles('ADVISOR', 'BILLING', 'MANAGER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const snap = store.getSnapshot();
        const job = snap.jobs.find((j) => j.id === id);
        if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, snap, job, 'Job card');

        const rc = snap.repairCases.find((c) => c.sourceJobId === job.id);
        if (!rc) {
          throw new HttpError(
            404,
            'PUBLISHED_CASE_NOT_FOUND',
            `No published repair case exists yet for job ${job.displayNumber}.`,
          );
        }

        const indexingResult = await knowledge.indexPublishedCaseById(rc.id);
        if (!indexingResult.indexed) {
          throw new HttpError(
            503,
            'MODEL_UNAVAILABLE',
            `Embedding indexing retry failed for ${rc.id}: ${indexingResult.error ?? 'Model unavailable'}. Delivery remains intact.`,
            { caseId: rc.id, indexStatus: rc.indexStatus },
          );
        }

        const { state } = await store.mutate((draft) => {
          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'REPAIR_CASE_INDEX_RETRIED',
            jobId: job.id,
            beforeStage: job.stage,
            afterStage: job.stage,
            reason: `Successfully indexed newly published repair case ${rc.id} via retry`,
          });
          return true;
        });

        const latestJob = state.jobs.find((j) => j.id === id)!;
        const integrityBlockers = await collectJobIntegrityBlockers(config, state, latestJob);
        res.json({
          ...buildJobDetail(state, latestJob, integrityBlockers),
          indexingResult,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/confirm-repeat (MANAGER only; records documented repeat assessment and flags prior RepairCase UNDER_REVIEW only on CONFIRMED_REPEAT)
  app.post(
    '/api/jobs/:id/confirm-repeat',
    requireAuth,
    requireRoles('MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = ConfirmRepeatComplaintSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid repeat assessment payload', parsed.error.flatten());
        }

        const preSnap = store.getSnapshot();
        const preJob = preSnap.jobs.find((j) => j.id === id);
        if (!preJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, preSnap, preJob, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, preSnap, preJob);

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          const ctx = assertOwnedAndBranch(req, draft, job, 'Job card');
          assertJobRevision(job, parsed.data.expectedRevision);

          const prevJob = draft.jobs.find((j) => j.id === parsed.data.previousJobId);
          if (!prevJob) {
            throw new HttpError(404, 'PREVIOUS_JOB_NOT_FOUND', 'Previous job card not found');
          }
          assertCompanyOwnership(draft, ctx, prevJob, 'Previous job');
          if (!canUserAccessBranchInCompany(draft, ctx, prevJob.branchId)) {
            throw new HttpError(403, 'FORBIDDEN_BRANCH', `Access denied for prior job branch ${prevJob.branchId}`);
          }
          if (
            prevJob.id === job.id ||
            prevJob.vehicleId !== job.vehicleId ||
            prevJob.customerId !== job.customerId
          ) {
            throw new HttpError(
              422,
              'REPEAT_VEHICLE_MISMATCH',
              'Previous job must be a different job card for the same customer and vehicle.',
            );
          }
          if (!['DELIVERED', 'CLOSED'].includes(prevJob.stage)) {
            throw new HttpError(
              422,
              'PREVIOUS_JOB_NOT_DELIVERED',
              `Prior job must be delivered or closed before recording a repeat assessment (current stage: ${prevJob.stage}).`,
            );
          }

          const outcome = parsed.data.outcome ?? 'CONFIRMED_REPEAT';
          const effectiveInvRef =
            parsed.data.investigationRef?.trim() ||
            (job.diagnosis.trim() ? `Diagnosis recorded (${job.diagnosis.trim().slice(0, 120)})` : 'Manager review reference');

          const prevCase = draft.repairCases.find((c) => c.sourceJobId === prevJob.id) ?? null;
          const previousCaseStatusAtDecision = prevCase
            ? `${prevCase.qualityStatus} / ${prevCase.indexStatus}${prevCase.repeatComplaint ? ' (REPEAT_FLAGGED)' : ''}`
            : null;

          // Idempotent replay protection when the exact same assessment is already active
          const existing = job.repeatAssessment ?? null;
          if (
            existing &&
            existing.previousJobId === prevJob.id &&
            existing.outcome === outcome &&
            existing.reason === parsed.data.reason &&
            existing.investigationRef === effectiveInvRef &&
            (outcome !== 'CONFIRMED_REPEAT' || !prevCase || prevCase.repeatComplaint)
          ) {
            return {
              job,
              flaggedCase: prevCase && prevCase.repeatComplaint ? prevCase : null,
              assessment: existing,
              alreadyUnderReview: Boolean(prevCase?.repeatComplaint),
              reinstatementRequired: Boolean(existing.reinstatementRequired),
              idempotentReplay: true,
            };
          }

          const now = new Date().toISOString();
          let flaggedCase: RepairCase | null = null;
          let alreadyUnderReview = false;
          let reinstatementRequired = false;

          if (outcome === 'CONFIRMED_REPEAT') {
            if (prevCase) {
              if (
                prevCase.repeatComplaint &&
                prevCase.qualityStatus === 'UNDER_REVIEW' &&
                !prevCase.eligibleForRetrieval
              ) {
                flaggedCase = prevCase;
                alreadyUnderReview = true;
              } else {
                flaggedCase = flagRepairCaseAsRepeat(
                  draft,
                  authUser,
                  prevCase.id,
                  parsed.data.reason,
                  job.id,
                );
              }
            }
          } else {
            // DIFFERENT_FAULT or INCONCLUSIVE never flags a case and NEVER silently unflags an already-flagged case
            if (prevCase?.repeatComplaint || existing?.outcome === 'CONFIRMED_REPEAT') {
              reinstatementRequired = true;
              flaggedCase = prevCase && prevCase.repeatComplaint ? prevCase : null;
            }
          }

          const assessment: RepeatAssessmentRecord = {
            id: crypto.randomUUID(),
            previousJobId: prevJob.id,
            previousJobDisplayNumber: prevJob.displayNumber,
            currentJobId: job.id,
            outcome,
            reason: parsed.data.reason,
            investigationRef: effectiveInvRef,
            assessedBy: authUser.id,
            assessedByName: authUser.displayName,
            assessedByRole: authUser.role,
            assessedAt: now,
            flaggedCaseId: outcome === 'CONFIRMED_REPEAT' ? (flaggedCase?.id ?? null) : (flaggedCase?.id ?? null),
            previousCaseStatusAtDecision,
            ...(reinstatementRequired ? { reinstatementRequired: true } : {}),
          };

          job.repeatOfJobId = prevJob.id;
          job.repeatAssessment = assessment;
          if (!job.repeatAssessmentHistory) job.repeatAssessmentHistory = [];
          job.repeatAssessmentHistory.push(assessment);
          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          const auditAction =
            outcome === 'CONFIRMED_REPEAT'
              ? 'REPEAT_COMPLAINT_CONFIRMED'
              : reinstatementRequired
                ? 'REPEAT_ASSESSMENT_REVISED_FLAG_PRESERVED'
                : outcome === 'DIFFERENT_FAULT'
                  ? 'REPEAT_ASSESSMENT_DIFFERENT_FAULT'
                  : 'REPEAT_ASSESSMENT_INCONCLUSIVE';

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: auditAction,
            jobId: job.id,
            beforeStage: job.stage,
            afterStage: job.stage,
            reason:
              outcome === 'CONFIRMED_REPEAT'
                ? `Manager confirmed repeat complaint linked to prior job ${prevJob.displayNumber}${alreadyUnderReview ? ' (case already UNDER_REVIEW)' : flaggedCase ? ` (excluded ${flaggedCase.id})` : ' (no published case)'}: ${parsed.data.reason}`
                : reinstatementRequired
                  ? `Manager revised assessment to ${outcome} for prior job ${prevJob.displayNumber}; prior case flag preserved pending authorized re-verification: ${parsed.data.reason}`
                  : `Manager recorded ${outcome} assessment linked to prior job ${prevJob.displayNumber} (prior case eligibility unchanged): ${parsed.data.reason}`,
          });

          return {
            job,
            flaggedCase,
            assessment,
            alreadyUnderReview,
            reinstatementRequired,
            idempotentReplay: false,
          };
        });

        res.json({
          ...buildJobDetail(state, result.job, integrityBlockers),
          flaggedCase: result.flaggedCase
            ? sanitizeRepairCaseForClient(result.flaggedCase, state.tenantId)
            : null,
          assessment: result.assessment,
          alreadyUnderReview: result.alreadyUnderReview,
          reinstatementRequired: result.reinstatementRequired,
          idempotentReplay: result.idempotentReplay,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/feedback (Customer follow-up feedback on DELIVERED/CLOSED jobs; MANAGER repeat flag excludes case)
  app.post(
    '/api/jobs/:id/feedback',
    requireAuth,
    requireRoles('ADVISOR', 'MANAGER', 'BILLING'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = SubmitFeedbackSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid feedback payload', parsed.error.flatten());
        }

        const preSnap = store.getSnapshot();
        const preJob = preSnap.jobs.find((j) => j.id === id);
        if (!preJob) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
        assertOwnedAndBranch(req, preSnap, preJob, 'Job card');
        const integrityBlockers = await collectJobIntegrityBlockers(config, preSnap, preJob);

        const { state, result } = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, draft, job, 'Job card');
          if (parsed.data.expectedRevision !== undefined) {
            assertJobRevision(job, parsed.data.expectedRevision);
          }

          if (!['DELIVERED', 'CLOSED'].includes(job.stage)) {
            throw new HttpError(
              409,
              'INVALID_STAGE',
              `Follow-up feedback can only be recorded after vehicle delivery (current: ${job.stage}).`,
            );
          }

          const isRepeatConfirmed =
            parsed.data.repeatComplaint ||
            parsed.data.recurringComplaintStatus === 'CONFIRMED_REPEAT';
          if (isRepeatConfirmed && authUser.role !== 'MANAGER') {
            throw new HttpError(
              403,
              'FORBIDDEN_ROLE',
              'Only an authorized branch MANAGER can confirm a repeat complaint and exclude the prior repair case.',
            );
          }

          let flaggedCaseId: string | null = null;
          if (isRepeatConfirmed) {
            const targetJobId = parsed.data.previousJobId ?? job.repeatOfJobId ?? job.id;
            const targetCase = draft.repairCases.find((c) => c.sourceJobId === targetJobId);
            if (targetCase) {
              const flagged = flagRepairCaseAsRepeat(
                draft,
                authUser,
                targetCase.id,
                parsed.data.comment,
                job.id,
              );
              flaggedCaseId = flagged.id;
            }
          }

          const now = new Date().toISOString();
          const recurringStatus =
            parsed.data.recurringComplaintStatus ??
            (isRepeatConfirmed ? 'CONFIRMED_REPEAT' : 'NONE');
          const fb: FeedbackRecord = {
            id: crypto.randomUUID(),
            jobId: job.id,
            branchId: job.branchId,
            vehicleId: job.vehicleId,
            comment: parsed.data.comment,
            rating: parsed.data.rating ?? null,
            followUpDate: parsed.data.followUpDate ?? null,
            recurringComplaintStatus: recurringStatus,
            repeatComplaint: isRepeatConfirmed,
            previousJobId: parsed.data.previousJobId ?? job.repeatOfJobId ?? null,
            flaggedCaseId,
            submittedBy: authUser.id,
            submittedByRole: authUser.role,
            submittedAt: now,
          };
          draft.feedback.push(fb);

          // Keep published RepairCase followUpStatus synced without storing customer PII
          syncFollowUpStatusOnPublishedCase(draft, job.id, {
            status: recurringStatus,
            followUpDate: fb.followUpDate ?? fb.submittedAt.slice(0, 10),
            repeatComplaint: fb.repeatComplaint,
            recordedAt: now,
            actorRole: authUser.role,
          });

          job.revision += 1;
          job.updatedAt = now;
          job.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'JOB_FEEDBACK_RECORDED',
            jobId: job.id,
            beforeStage: job.stage,
            afterStage: job.stage,
            reason: parsed.data.repeatComplaint
              ? `Recorded repeat-complaint follow-up feedback (${flaggedCaseId ? `excluded ${flaggedCaseId}` : 'logged'}): ${parsed.data.comment}`
              : `Recorded customer follow-up feedback: ${parsed.data.comment}`,
          });

          return { job, feedbackRecord: fb };
        });

        res.status(201).json({
          ...buildJobDetail(state, result.job, integrityBlockers),
          feedbackRecord: result.feedbackRecord,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/audit
  app.get('/api/audit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    const requestedBranch =
      typeof req.query.branchId === 'string' && req.query.branchId.trim() !== ''
        ? req.query.branchId.trim()
        : null;

    if (requestedBranch && requestedBranch !== 'ALL' && !canUserAccessBranchInCompany(snap, ctx, requestedBranch)) {
      res.status(403).json({
        code: 'FORBIDDEN_BRANCH',
        message: `Access denied for branch ${requestedBranch}`,
        details: { allowedBranchIds: ctx.allowedBranchIds },
      });
      return;
    }

    const repo = new ScopedWorkshopRepository(snap, ctx);
    const logs = repo.getAuditLogs(requestedBranch).slice(-100).reverse();

    res.json({ logs });
  });

  // GET /api/inventory
  app.get('/api/inventory', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    if (branchId && branchId !== 'ALL') {
      assertBranchInCompany(snap, ctx, branchId);
    }
    const repo = new ScopedWorkshopRepository(snap, ctx);
    const items = repo.getInventory(branchId || null);
    const reservations = repo.getReservations(branchId || null).slice(-50).reverse();
    res.json({ items, reservations });
  });

  // Phase 3: GET /api/repair-cases (company-authorized collective repair history, anonymized)
  app.get('/api/repair-cases', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser!;
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    const branchFilter =
      typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    if (branchFilter && branchFilter !== 'ALL') {
      assertBranchInCompany(snap, ctx, branchFilter);
    }
    const tenantCases = snap.repairCases.filter((c) =>
      isCaseVisibleToUser(c, authUser, snap.branches, ctx.companyId),
    );

    const eligibleOnly = req.query.eligibleOnly === 'true';
    const excludedOnly = req.query.excludedOnly === 'true';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const filtered = tenantCases.filter((c) => {
      if (branchFilter && branchFilter !== 'ALL' && c.branchId !== branchFilter) {
        return false;
      }
      if (eligibleOnly && !isCaseEligibleForRetrieval(c)) return false;
      if (excludedOnly && isCaseEligibleForRetrieval(c)) return false;
      if (q) {
        const partsHay = (c.partsConsumed ?? []).map((p) => `${p.sku ?? ''} ${p.description}`).join(' ');
        const hay = `${c.id} ${c.vehicle.make} ${c.vehicle.model} ${c.vehicle.engineVariant} ${c.affectedSystem ?? ''} ${c.complaintCategory ?? ''} ${c.complaint} ${c.rootCause} ${c.repairSummary} ${c.dtc.join(' ')} ${c.testsPerformed.join(' ')} ${partsHay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const status = knowledge.getIndexStatus(tenantCases);
    res.json({
      total: status.total,
      eligible: status.eligible,
      indexed: status.indexed,
      status,
      cases: filtered.map((c) => sanitizeRepairCaseForClient(c, ctx.companyId)),
    });
  });

  // Phase 3: GET /api/repair-cases/:id (single case details; tenant isolation enforced, no customer PII)
  app.get('/api/repair-cases/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser!;
    const id = getParamId(req);
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    const rc = snap.repairCases.find((c) => c.id === id);
    if (!rc) {
      res.status(404).json({ code: 'NOT_FOUND', message: 'Repair case not found', details: null });
      return;
    }
    if (!isCaseVisibleToUser(rc, authUser, snap.branches, ctx.companyId)) {
      res.status(403).json({
        code: 'FORBIDDEN_TENANT',
        message: 'Access denied: repair case belongs to an unauthorized tenant',
        details: null,
      });
      return;
    }
    res.json({ repairCase: sanitizeRepairCaseForClient(rc, ctx.companyId) });
  });

  // Phase 3: POST /api/repair-cases/index-pending (ADMIN or MANAGER; computes real BGE-small embeddings)
  app.post(
    '/api/repair-cases/index-pending',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = IndexPendingCasesSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(
            400,
            'VALIDATION_ERROR',
            'Invalid indexing options',
            parsed.error.flatten(),
          );
        }
        const summary = await knowledge.indexPendingCases(authUser, parsed.data);
        res.json(summary);
      } catch (err) {
        next(err);
      }
    },
  );

  // Phase 3: POST /api/repair-cases/:id/flag-repeat (MANAGER only; excludes repeat-flagged case immediately)
  app.post(
    '/api/repair-cases/:id/flag-repeat',
    requireAuth,
    requireRoles('MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = FlagRepeatCaseSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(
            400,
            'VALIDATION_ERROR',
            'Invalid repeat-complaint flag payload',
            parsed.error.flatten(),
          );
        }

        const { state, result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const existing = draft.repairCases.find((c) => c.id === id);
          if (!existing) {
            throw new HttpError(404, 'NOT_FOUND', 'Repair case not found');
          }
          if (!isCaseVisibleToUser(existing, authUser, draft.branches, ctx.companyId)) {
            throw new HttpError(
              403,
              'FORBIDDEN_TENANT',
              'Cannot flag repair case outside authorized tenant',
            );
          }
          return flagRepairCaseAsRepeat(
            draft,
            authUser,
            id,
            parsed.data.reason,
            parsed.data.linkedJobId,
          );
        });

        const ctxAfter = getTenantCtx(req, state);
        const companyCases = state.repairCases.filter((c) =>
          isCaseVisibleToUser(c, authUser, state.branches, ctxAfter.companyId),
        );
        res.json({
          repairCase: sanitizeRepairCaseForClient(result, ctxAfter.companyId),
          status: knowledge.getIndexStatus(companyCases),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/admin/seed-import (PLATFORM_ADMIN only; tests idempotent seed loading T03 & RBAC T04)
  app.post(
    '/api/admin/seed-import',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        assertPlatformAdmin(authUser, config);
        const expectedRevision =
          typeof req.body?.expectedRevision === 'number'
            ? req.body.expectedRevision
            : undefined;
        const { state, result } = await store.mutate(
          (draft) => applyIdempotentSeed(draft, config, authUser.id, authUser.role),
          expectedRevision,
        );
        res.json({
          summary: result,
          revision: state.revision,
          seedMeta: state.seedMeta,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/admin/backup/status (PLATFORM_ADMIN only; global deployment counts and disk stats)
  app.get(
    '/api/admin/backup/status',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        assertPlatformAdmin(req.authUser!, config);
        const snap = store.getSnapshot();
        let evidenceFileCount = 0;
        let evidenceTotalBytes = 0;
        if (fs.existsSync(config.evidenceDir)) {
          const entries = await fs.promises.readdir(config.evidenceDir, { withFileTypes: true });
          for (const ent of entries) {
            if (!ent.isFile()) continue;
            const st = await fs.promises.stat(path.join(config.evidenceDir, ent.name));
            evidenceFileCount++;
            evidenceTotalBytes += st.size;
          }
        }
        const status: BackupStatusSummary = {
          dataDir: config.dataDir,
          schemaVersion: snap.schemaVersion,
          revision: snap.revision,
          lastSavedAt: snap.lastSavedAt,
          backupExists: store.backupExists(),
          evidenceDirReady: store.evidenceDirExists(),
          evidenceFileCount,
          evidenceTotalBytes,
          counts: {
            customers: snap.customers.length,
            vehicles: snap.vehicles.length,
            bookings: snap.bookings.length,
            jobs: snap.jobs.length,
            tasks: snap.tasks.length,
            evidenceRecords: snap.evidence.length,
            qcReviews: snap.qcReviews.length,
            invoices: snap.invoices.length,
            deliveries: snap.deliveries.length,
            feedback: snap.feedback.length,
            repairCases: snap.repairCases.length,
            workLogs: snap.workLogs.length,
            auditLogs: snap.auditLogs.length,
          },
        };
        res.json(status);
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/admin/backup/export (PLATFORM_ADMIN only; exports full global state + all media files w/ SHA-256, excludes sessions.json)
  app.get(
    '/api/admin/backup/export',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        assertPlatformAdmin(authUser, config);
        const snap = store.getSnapshot();
        const files: BackupBundleFile[] = [];

        const mimeByFile = new Map<string, string>();
        for (const ev of snap.evidence) {
          if (ev.storedFilename && ev.detectedMime) {
            mimeByFile.set(ev.storedFilename, ev.detectedMime);
          }
        }
        for (const b of snap.bookings) {
          for (const att of b.intakeAttachments ?? []) {
            mimeByFile.set(att.storedFilename, att.detectedMime);
          }
          for (const att of b.inspection?.attachments ?? []) {
            mimeByFile.set(att.storedFilename, att.detectedMime);
          }
        }

        let evidenceFilesCount = 0;
        if (fs.existsSync(config.evidenceDir)) {
          const entries = await fs.promises.readdir(config.evidenceDir, { withFileTypes: true });
          for (const ent of entries) {
            if (!ent.isFile()) continue;
            const safePath = resolveSafeEvidencePath(config, ent.name);
            const buf = await fs.promises.readFile(safePath);
            const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
            const ext = path.extname(ent.name).toLowerCase();
            const detectedMime =
              mimeByFile.get(ent.name) ??
              (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png');
            files.push({
              storedFilename: ent.name,
              assetKind: 'EVIDENCE',
              sha256,
              byteSize: buf.length,
              detectedMime,
              contentBase64: buf.toString('base64'),
            });
            evidenceFilesCount += 1;
          }
        }

        let brandingAssetsCount = 0;
        if (fs.existsSync(config.brandingDir)) {
          const brandingEntries = await fs.promises.readdir(config.brandingDir, { withFileTypes: true });
          const brandingMimeByFile = new Map<string, string>();
          for (const ba of snap.brandingAssets ?? []) {
            brandingMimeByFile.set(ba.storedFilename, ba.detectedMime);
          }
          for (const ent of brandingEntries) {
            if (!ent.isFile()) continue;
            const safePath = resolveSafeBrandingAssetPath(config, ent.name);
            const buf = await fs.promises.readFile(safePath);
            const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
            const ext = path.extname(ent.name).toLowerCase();
            const detectedMime =
              brandingMimeByFile.get(ent.name) ??
              (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png');
            files.push({
              storedFilename: ent.name,
              assetKind: 'BRANDING_LOGO',
              sha256,
              byteSize: buf.length,
              detectedMime,
              contentBase64: buf.toString('base64'),
            });
            brandingAssetsCount += 1;
          }
        }

        const stateObj = snap as unknown as Record<string, unknown>;
        const digestHash = crypto.createHash('sha256');
        digestHash.update(JSON.stringify(stateObj));
        for (const f of files
          .slice()
          .sort((a, b) => `${a.assetKind ?? 'EVIDENCE'}:${a.storedFilename}`.localeCompare(`${b.assetKind ?? 'EVIDENCE'}:${b.storedFilename}`))) {
          digestHash.update(`|${f.storedFilename}:${f.sha256}:${f.byteSize}`);
        }
        const bundleSha256 = digestHash.digest('hex');

        const exportedAt = new Date().toISOString();
        const bundle: BackupBundle = {
          format: 'zauto-backup-v1',
          exportedAt,
          appSchemaVersion: snap.schemaVersion,
          sourceRevision: snap.revision,
          tenantId: snap.tenantId,
          bundleSha256,
          counts: {
            customers: snap.customers.length,
            vehicles: snap.vehicles.length,
            bookings: snap.bookings.length,
            jobs: snap.jobs.length,
            tasks: snap.tasks.length,
            evidenceRecords: snap.evidence.length,
            evidenceFiles: evidenceFilesCount,
            qcReviews: snap.qcReviews.length,
            invoices: snap.invoices.length,
            deliveries: snap.deliveries.length,
            feedback: snap.feedback.length,
            repairCases: snap.repairCases.length,
            auditLogs: snap.auditLogs.length,
            brandingAssets: brandingAssetsCount,
            brandingVersions: (snap.brandingVersions ?? []).length,
            reportTemplateVersions: (snap.reportTemplateVersions ?? []).length,
            issuedReports: (snap.issuedReports ?? []).length,
            reportAmendments: (snap.reportAmendments ?? []).length,
          },
          state: stateObj,
          files,
        };

        await store
          .mutate((draft) => {
            addAudit(draft, authUser, {
              branchId: null,
              action: 'BACKUP_EXPORTED',
              reason: `Exported backup bundle (rev ${snap.revision}, ${snap.customers.length} customers, ${snap.jobs.length} jobs, ${evidenceFilesCount} evidence files, ${brandingAssetsCount} branding logos, ${(snap.issuedReports ?? []).length} issued reports)`,
            });
          })
          .catch(() => undefined);

        const ts = exportedAt.replace(/[:.]/g, '-');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="zauto-backup-${ts}.json"`,
        );
        res.send(JSON.stringify(bundle));
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/admin/backup/restore (PLATFORM_ADMIN only; validates schema & SHA-256 of every file, saves pre-restore snapshot first)
  app.post(
    '/api/admin/backup/restore',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        assertPlatformAdmin(authUser, config);
        const body = req.body as Partial<BackupBundle> | null;
        if (!body || body.format !== 'zauto-backup-v1' || !body.state || typeof body.state !== 'object') {
          throw new HttpError(
            400,
            'INVALID_BACKUP_FORMAT',
            'Invalid backup bundle. Expected a zauto-backup-v1 JSON archive exported from Z Auto.',
          );
        }

        const rawFiles = Array.isArray(body.files) ? body.files : [];
        const decodedFiles: Array<{
          storedFilename: string;
          assetKind: 'EVIDENCE' | 'BRANDING_LOGO';
          sha256: string;
          byteSize: number;
          buffer: Buffer;
        }> = [];
        const decodedByName = new Map<string, { sha256: string; byteSize: number }>();
        const decodedBrandingByName = new Map<string, { sha256: string; byteSize: number }>();

        for (const f of rawFiles) {
          if (
            !f ||
            typeof f.storedFilename !== 'string' ||
            typeof f.sha256 !== 'string' ||
            typeof f.contentBase64 !== 'string'
          ) {
            throw new HttpError(
              400,
              'INVALID_BACKUP_FILE_ENTRY',
              'Backup bundle contains a malformed file entry.',
            );
          }
          const assetKind: 'EVIDENCE' | 'BRANDING_LOGO' =
            f.assetKind === 'BRANDING_LOGO' ? 'BRANDING_LOGO' : 'EVIDENCE';
          // Enforce path confinement before touching disk
          if (assetKind === 'BRANDING_LOGO') {
            resolveSafeBrandingAssetPath(config, f.storedFilename);
          } else {
            resolveSafeEvidencePath(config, f.storedFilename);
          }
          const buffer = Buffer.from(f.contentBase64, 'base64');
          const actualSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
          if (actualSha256 !== f.sha256) {
            throw new HttpError(
              422,
              'BACKUP_FILE_SHA_MISMATCH',
              `Bundled ${assetKind === 'BRANDING_LOGO' ? 'branding logo' : 'evidence'} file "${f.storedFilename}" failed SHA-256 verification (expected ${f.sha256.slice(0, 12)}, got ${actualSha256.slice(0, 12)}). Restore aborted; existing data untouched.`,
            );
          }
          decodedFiles.push({
            storedFilename: f.storedFilename,
            assetKind,
            sha256: actualSha256,
            byteSize: buffer.length,
            buffer,
          });
          if (assetKind === 'BRANDING_LOGO') {
            decodedBrandingByName.set(f.storedFilename, { sha256: actualSha256, byteSize: buffer.length });
          } else {
            decodedByName.set(f.storedFilename, { sha256: actualSha256, byteSize: buffer.length });
          }
        }

        // Verify bundle-level checksum when present
        if (typeof body.bundleSha256 === 'string' && body.bundleSha256.trim() !== '') {
          const checkHash = crypto.createHash('sha256');
          checkHash.update(JSON.stringify(body.state));
          for (const df of decodedFiles
            .slice()
            .sort((a, b) => `${a.assetKind}:${a.storedFilename}`.localeCompare(`${b.assetKind}:${b.storedFilename}`))) {
            checkHash.update(`|${df.storedFilename}:${df.sha256}:${df.byteSize}`);
          }
          const computed = checkHash.digest('hex');
          if (computed !== body.bundleSha256) {
            throw new HttpError(
              422,
              'BACKUP_CHECKSUM_MISMATCH',
              'Backup bundle checksum does not match file contents. Restore aborted; existing data untouched.',
            );
          }
        }

        // Save pre-restore safety snapshot before overwriting anything
        const preTs = new Date().toISOString().replace(/[:.]/g, '-');
        const preRestoreBackupDir = path.join(config.dataDir, 'pre-restore-backups', preTs);
        await fs.promises.mkdir(path.join(preRestoreBackupDir, 'evidence'), { recursive: true });
        if (fs.existsSync(config.stateFile)) {
          await fs.promises.copyFile(config.stateFile, path.join(preRestoreBackupDir, 'state.json'));
        }
        if (fs.existsSync(config.backupFile)) {
          await fs.promises.copyFile(
            config.backupFile,
            path.join(preRestoreBackupDir, 'state.json.bak'),
          );
        }
        if (fs.existsSync(config.evidenceDir)) {
          const existingEntries = await fs.promises.readdir(config.evidenceDir, {
            withFileTypes: true,
          });
          for (const ent of existingEntries) {
            if (!ent.isFile()) continue;
            await fs.promises.copyFile(
              path.join(config.evidenceDir, ent.name),
              path.join(preRestoreBackupDir, 'evidence', ent.name),
            );
          }
        }
        if (fs.existsSync(config.brandingDir)) {
          await fs.promises.mkdir(path.join(preRestoreBackupDir, 'branding'), { recursive: true });
          const existingBranding = await fs.promises.readdir(config.brandingDir, {
            withFileTypes: true,
          });
          for (const ent of existingBranding) {
            if (!ent.isFile()) continue;
            await fs.promises.copyFile(
              path.join(config.brandingDir, ent.name),
              path.join(preRestoreBackupDir, 'branding', ent.name),
            );
          }
        }

        // Validate state schema & cross-check evidence + branding SHA-256 digests before applying
        const restoredState = await store.replaceState(body.state, async (validated) => {
          for (const ev of validated.evidence) {
            if (ev.storedFilename && ev.sha256) {
              const bundled = decodedByName.get(ev.storedFilename);
              if (bundled && bundled.sha256 !== ev.sha256) {
                throw new HttpError(
                  422,
                  'BACKUP_EVIDENCE_DIGEST_MISMATCH',
                  `Bundled evidence file "${ev.storedFilename}" does not match recorded SHA-256 for evidence ${ev.id}.`,
                );
              }
            }
          }
          for (const ba of validated.brandingAssets ?? []) {
            const bundled = decodedBrandingByName.get(ba.storedFilename);
            if (bundled && bundled.sha256 !== ba.sha256) {
              throw new HttpError(
                422,
                'BACKUP_BRANDING_DIGEST_MISMATCH',
                `Bundled branding logo "${ba.storedFilename}" does not match recorded SHA-256 for asset ${ba.id}.`,
              );
            }
          }
          for (const df of decodedFiles) {
            if (df.assetKind === 'BRANDING_LOGO') {
              await fs.promises.mkdir(config.brandingDir, { recursive: true });
              const targetPath = resolveSafeBrandingAssetPath(config, df.storedFilename);
              const tmpPath = `${targetPath}.${crypto.randomUUID()}.tmp`;
              await fs.promises.writeFile(tmpPath, df.buffer, { mode: 0o600 });
              await fs.promises.rename(tmpPath, targetPath);
            } else {
              await savePrivateEvidenceFile(config, df.storedFilename, df.buffer);
            }
          }
          addAudit(validated, authUser, {
            branchId: null,
            action: 'BACKUP_RESTORED',
            reason: `Restored backup bundle (${validated.customers.length} customers, ${validated.jobs.length} jobs, ${decodedFiles.length} SHA-256 verified files). Safety snapshot saved at ${preRestoreBackupDir}.`,
          });
        });

        const summary: BackupRestoreSummary = {
          restoredAt: new Date().toISOString(),
          preRestoreBackupDir,
          revision: restoredState.revision,
          restoredFiles: decodedFiles.length,
          verifiedSha256Files: decodedFiles.length,
          counts: {
            customers: restoredState.customers.length,
            vehicles: restoredState.vehicles.length,
            bookings: restoredState.bookings.length,
            jobs: restoredState.jobs.length,
            tasks: restoredState.tasks.length,
            evidenceRecords: restoredState.evidence.length,
            qcReviews: restoredState.qcReviews.length,
            invoices: restoredState.invoices.length,
            deliveries: restoredState.deliveries.length,
            feedback: restoredState.feedback.length,
            repairCases: restoredState.repairCases.length,
            workLogs: restoredState.workLogs.length,
            auditLogs: restoredState.auditLogs.length,
          },
        };

        res.json(summary);
      } catch (err) {
        next(err);
      }
    },
  );

  // --- AI-Assisted Workshop Setup (S1 No-Code Config + S2 Blank-Form OCR & BGE) ---
  const assertCanManageSetupScope = (
    authUser: NonNullable<AuthenticatedRequest['authUser']>,
    scopeType: 'TENANT' | 'BRANCH',
    branchId: string | null,
  ): void => {
    const roles = getUserRoles(authUser);
    if (!roles.includes('ADMIN') && !roles.includes('MANAGER')) {
      throw new HttpError(
        403,
        'FORBIDDEN_ROLE',
        'Only workshop managers or administrators can modify Workshop Settings.',
      );
    }
    if (scopeType === 'TENANT') {
      if (!roles.includes('ADMIN')) {
        throw new HttpError(
          403,
          'FORBIDDEN_SCOPE',
          'Only an administrator can create or edit tenant-wide workshop setups.',
        );
      }
      return;
    }
    if (!branchId || !userCanAccessBranch(authUser, branchId)) {
      throw new HttpError(
        403,
        'FORBIDDEN_BRANCH',
        `You are not authorized to manage workshop setups for branch "${branchId ?? ''}".`,
      );
    }
  };

  const formatDraftEtag = (series: WorkshopSetupSeries): string =>
    `"draft-${series.id}-r${series.draftRevision}"`;

  const assertIfMatchEtag = (req: AuthenticatedRequest, series: WorkshopSetupSeries): void => {
    const rawIfMatch = req.headers['if-match'];
    if (typeof rawIfMatch !== 'string' || !rawIfMatch.trim()) return;
    const expected = formatDraftEtag(series);
    if (rawIfMatch.trim() !== expected) {
      throw new HttpError(
        412,
        'DRAFT_REVISION_CONFLICT',
        `ETag mismatch (If-Match ${rawIfMatch.trim()} does not match current ${expected}). Reload the setup draft before saving or publishing.`,
        { expectedEtag: rawIfMatch.trim(), currentEtag: expected, actualDraftRevision: series.draftRevision },
      );
    }
  };

  const simulateVersionPublishConflicts = (
    draft: StoreState,
    candidateVersion: WorkshopSetupVersion,
  ): void => {
    const conflictsToReport = [];
    if (candidateVersion.scopeType === 'BRANCH' && candidateVersion.branchId) {
      const trace = resolveEffectiveSetupWithTrace(
        draft,
        candidateVersion.branchId,
        candidateVersion.serviceType,
        { overrideVersion: candidateVersion },
      );
      conflictsToReport.push(...trace.conflicts.filter((c) => c.severity === 'ERROR'));
    } else {
      for (const br of draft.branches) {
        const servicesToCheck = new Set<string>([candidateVersion.serviceType]);
        if (candidateVersion.serviceType === ALL_SERVICES_SCOPE) {
          for (const s of draft.workshopSetupSeries ?? []) {
            if (s.status === 'ACTIVE' && s.activePublishedVersionId && s.branchId === br.id) {
              servicesToCheck.add(s.serviceType);
            }
          }
        }
        for (const svc of servicesToCheck) {
          const trace = resolveEffectiveSetupWithTrace(draft, br.id, svc, {
            overrideVersion: candidateVersion,
          });
          conflictsToReport.push(...trace.conflicts.filter((c) => c.severity === 'ERROR'));
        }
      }
    }

    if (conflictsToReport.length > 0) {
      const onlyPrivacy = conflictsToReport.every((c) => c.code === 'PRIVACY_LOCK_CONFLICT');
      throw new HttpError(
        422,
        onlyPrivacy ? 'PRIVACY_LOCK_CONFLICT' : 'POLICY_CONFLICT',
        conflictsToReport[0].message,
        { conflicts: conflictsToReport },
      );
    }
  };

  // GET /api/workshop-setup/extension-points (backend-controlled extension registry catalogue)
  app.get(
    '/api/workshop-setup/extension-points',
    requireAuth,
    (_req: AuthenticatedRequest, res: Response) => {
      res.json({
        platformPolicyVersion: PLATFORM_POLICY_VERSION,
        protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
        extensionPoints: listExtensionPoints(),
      });
    },
  );

  // GET /api/workshop-setup/effective?branchId=&serviceType= (any authorized employee can read their branch's effective setup)
  app.get(
    '/api/workshop-setup/effective',
    requireAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
        const serviceType =
          typeof req.query.serviceType === 'string' ? req.query.serviceType.trim() : ALL_SERVICES_SCOPE;
        if (!branchId) {
          throw new HttpError(400, 'BRANCH_REQUIRED', 'branchId query parameter is required.');
        }
        const snap = store.getSnapshot();
        const ctx = assertRequestedBranch(req, snap, branchId);
        const trace = resolveEffectiveSetupWithTrace(snap, branchId, serviceType, {
          companyId: ctx.companyId,
        });
        res.json(trace);
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/workshop-setup/forms (Phase 3 dynamic verified Form Library)
  app.get(
    '/api/workshop-setup/forms',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const snap = store.getSnapshot();
        const ctx = getTenantCtx(req, snap);
        const visibleSeries = (snap.workshopSetupSeries ?? []).filter((s) => {
          if (s.tenantId !== ctx.companyId) return false;
          if (s.scopeType === 'TENANT') return true;
          return Boolean(s.branchId && canUserAccessBranchInCompany(snap, ctx, s.branchId));
        });
        const visibleSeriesIds = new Set(visibleSeries.map((s) => s.id));
        const visibleVersions = (snap.workshopSetupVersions ?? [])
          .filter((v) => visibleSeriesIds.has(v.seriesId))
          .slice()
          .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

        const forms = buildVerifiedFormLibrary({
          state: snap,
          visibleSeries,
          visibleVersions,
          actorRole: authUser.role,
        });
        res.json({
          forms,
          totalCount: forms.length,
          configurableCount: forms.filter((f) => f.customizability !== 'PROTECTED').length,
          protectedCount: forms.filter((f) => f.customizability === 'PROTECTED').length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/workshop-setup (ADMIN & MANAGER management workspace listing)
  app.get(
    '/api/workshop-setup',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const snap = store.getSnapshot();
        const ctx = getTenantCtx(req, snap);
        const canManageTenant = getUserRoles(authUser).includes('ADMIN');
        const manageableBranchIds = ctx.allowedBranchIds;

        const visibleSeries = (snap.workshopSetupSeries ?? []).filter((s) => {
          if (s.tenantId !== ctx.companyId) return false;
          if (s.scopeType === 'TENANT') return true; // Managers may view tenant defaults read-only
          return Boolean(s.branchId && canUserAccessBranchInCompany(snap, ctx, s.branchId));
        });
        const visibleSeriesIds = new Set(visibleSeries.map((s) => s.id));
        const visibleVersions = (snap.workshopSetupVersions ?? [])
          .filter((v) => visibleSeriesIds.has(v.seriesId))
          .slice()
          .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

        const defaultBranch =
          ctx.allowedBranchIds[0] ??
          snap.branches.find((b) => b.tenantId === ctx.companyId)?.id ??
          null;
        const defaultDeps = computeScopeDependencies(snap, defaultBranch, ALL_SERVICES_SCOPE, {
          companyId: ctx.companyId,
        });
        const formLibrary = buildVerifiedFormLibrary({
          state: snap,
          visibleSeries,
          visibleVersions,
          actorRole: authUser.role,
        });

        const visibleMasterSeries = (snap.dropdownMasterSeries ?? []).filter((m) => {
          if (m.tenantId !== ctx.companyId) return false;
          if (m.scopeType === 'TENANT') return true;
          return Boolean(m.branchId && canUserAccessBranchInCompany(snap, ctx, m.branchId));
        });
        const visibleMasterIds = new Set(visibleMasterSeries.map((m) => m.id));
        const visibleMasterVersions = (snap.dropdownMasterVersions ?? [])
          .filter((v) => visibleMasterIds.has(v.masterId))
          .slice()
          .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

        const response: WorkshopSetupListResponse = {
          tenantId: ctx.companyId,
          canManageTenant,
          manageableBranchIds,
          accessibleBranchIds: authUser.allowedBranchIds,
          serviceTypes: WORKSHOP_SERVICE_TYPES,
          repairTemplates: snap.evidenceTemplates.map((t) => ({
            repairType: t.repairType,
            name: t.name,
            defaultDemoSku: t.defaultDemoSku,
          })),
          canonicalFields: CANONICAL_FIELD_CATALOG,
          extensionPoints: listExtensionPoints(),
          formLibrary,
          protectedInvariants: [...PLATFORM_PROTECTED_INVARIANTS],
          series: visibleSeries.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
          versions: visibleVersions,
          dropdownMasterSeries: visibleMasterSeries
            .slice()
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
          dropdownMasterVersions: visibleMasterVersions,
          standardBaseline: buildStandardBaselineSnapshot(defaultBranch, ALL_SERVICES_SCOPE),
          dependencyDigest: defaultDeps.dependencyDigest,
          dependencies: defaultDeps.dependencies,
        };
        res.json(response);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/series (create new draft series; never affects live bookings until published)
  app.post(
    '/api/workshop-setup/series',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateWorkshopSetupSeriesSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid setup creation payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const { normalizedBranchId, normalizedServiceType } = validateScopeAndService(
            draft,
            parsed.data.scopeType,
            parsed.data.branchId ?? null,
            parsed.data.serviceType,
            ctx.companyId,
          );
          assertCanManageSetupScope(authUser, parsed.data.scopeType, normalizedBranchId);

          if (parsed.data.targetExtensionPointId) {
            const epContract = getExtensionPointContract(parsed.data.targetExtensionPointId);
            if (!epContract) {
              throw new HttpError(
                422,
                'UNKNOWN_EXTENSION_POINT',
                `Extension point "${parsed.data.targetExtensionPointId}" is not registered.`,
              );
            }
            if (epContract.availabilityStatus !== 'OPERATIONAL') {
              throw new HttpError(
                422,
                'RESERVED_EXTENSION_POINT',
                `Extension point "${epContract.extensionPointId}" (${epContract.displayName}) is reserved for future implementation and cannot create custom forms yet.`,
              );
            }
            const protectedEps = new Set([
              'task.evidence_policy',
              'qc.review_checklist',
              'delivery.handover_checklist',
              'report.passport_template',
            ]);
            if (protectedEps.has(epContract.extensionPointId)) {
              throw new HttpError(
                422,
                'PROTECTED_EXTENSION_POINT',
                `Extension point "${epContract.extensionPointId}" (${epContract.displayName}) is platform-governed and cannot be created as a standalone editable form.`,
              );
            }
          }

          let initialFields = parsed.data.fields ?? [];
          let initialChecklist = parsed.data.checklistItems ?? [];
          let initialPresets = parsed.data.servicePresets ?? [];
          let initialPackages = parsed.data.servicePackages ?? [];
          let initialAdditionalRules = parsed.data.additionalEvidenceRules ?? [];
          let inheritedMergeMode: WorkshopSetupMergeMode | undefined = parsed.data.mergeMode;

          if (
            !parsed.data.fields &&
            !parsed.data.checklistItems &&
            !parsed.data.servicePresets &&
            !parsed.data.servicePackages &&
            !parsed.data.additionalEvidenceRules &&
            parsed.data.cloneFromSeriesId
          ) {
            const sourceSeries = (draft.workshopSetupSeries ?? []).find(
              (s) => s.id === parsed.data.cloneFromSeriesId && s.tenantId === ctx.companyId,
            );
            if (!sourceSeries) {
              throw new HttpError(404, 'SOURCE_SERIES_NOT_FOUND', 'Source setup to copy was not found.');
            }
            if (sourceSeries.scopeType === 'BRANCH' && sourceSeries.branchId) {
              assertBranchInCompany(draft, ctx, sourceSeries.branchId);
            }
            const sourceVersion = sourceSeries.activePublishedVersionId
              ? (draft.workshopSetupVersions ?? []).find(
                  (v) => v.id === sourceSeries.activePublishedVersionId,
                )
              : null;
            const sourceContent = sourceSeries.draft ?? sourceVersion;
            if (sourceContent) {
              initialFields = structuredClone(sourceContent.fields);
              initialChecklist = structuredClone(sourceContent.checklistItems);
              initialPresets = structuredClone(sourceContent.servicePresets);
              initialPackages = structuredClone(sourceContent.servicePackages ?? []);
              initialAdditionalRules = structuredClone(sourceContent.additionalEvidenceRules ?? []);
              if (!inheritedMergeMode && sourceContent.mergeMode) {
                inheritedMergeMode = sourceContent.mergeMode;
              }
            }
          } else if (
            !parsed.data.fields &&
            !parsed.data.checklistItems &&
            !parsed.data.servicePresets &&
            !parsed.data.servicePackages &&
            !parsed.data.additionalEvidenceRules &&
            parsed.data.cloneFromEffective
          ) {
            const effBranch = normalizedBranchId ?? authUser.allowedBranchIds[0] ?? draft.branches[0]?.id ?? '';
            const effective = resolveEffectiveSetupWithTrace(
              draft,
              effBranch,
              normalizedServiceType,
            ).effective;
            if (!effective.isStandardBaseline) {
              initialFields = structuredClone(effective.fields);
              initialChecklist = structuredClone(effective.checklistItems);
              initialPresets = structuredClone(effective.servicePresets);
              initialPackages = structuredClone(effective.servicePackages ?? []);
              initialAdditionalRules = structuredClone(effective.additionalEvidenceRules ?? []);
            }
          }

          if (
            parsed.data.targetExtensionPointId &&
            initialFields.length === 0 &&
            initialChecklist.length === 0 &&
            initialPresets.length === 0 &&
            initialPackages.length === 0 &&
            initialAdditionalRules.length === 0
          ) {
            if (parsed.data.targetExtensionPointId === 'booking.intake_form') {
              initialFields = [
                {
                  id: 'intake_custom_note',
                  label: 'Service Intake Note',
                  section: 'INTAKE',
                  type: 'SHORT_TEXT',
                  requiredAtIntake: false,
                  allowNotApplicable: true,
                  customerDisplayAllowed: false,
                  order: 0,
                  active: true,
                  extensionPointId: 'booking.intake_form',
                },
              ];
            } else if (parsed.data.targetExtensionPointId === 'booking.intake_media') {
              initialFields = [
                {
                  id: 'arrival_vehicle_photo',
                  label: 'Arrival Condition Photo',
                  section: 'INTAKE',
                  type: 'PHOTO_ATTACHMENT',
                  requiredAtIntake: false,
                  allowNotApplicable: true,
                  customerDisplayAllowed: false,
                  order: 0,
                  active: true,
                  extensionPointId: 'booking.intake_media',
                },
              ];
            } else if (parsed.data.targetExtensionPointId === 'booking.intake_checklist') {
              initialChecklist = [
                {
                  id: 'arrival_check_1',
                  label: 'Customer belongings removed / verified',
                  requiredAtIntake: false,
                  allowNotApplicable: true,
                  customerDisplayAllowed: false,
                  order: 0,
                  active: true,
                },
              ];
            } else if (parsed.data.targetExtensionPointId === 'job.diagnosis_form') {
              initialFields = [
                {
                  id: 'diag_measurement',
                  label: 'Diagnostic Measurement',
                  section: 'DIAGNOSIS',
                  type: 'SHORT_TEXT',
                  requiredAtIntake: false,
                  required: false,
                  validationCheckpoint: 'PATCH_JOB_DIAGNOSIS',
                  allowNotApplicable: true,
                  customerDisplayAllowed: false,
                  order: 0,
                  active: true,
                  extensionPointId: 'job.diagnosis_form',
                },
              ];
            } else if (parsed.data.targetExtensionPointId === 'task.diagnostic_fields') {
              initialFields = [
                {
                  id: 'task_measurement',
                  label: 'Task Technical Reading',
                  section: 'TASK',
                  type: 'SHORT_TEXT',
                  requiredAtIntake: false,
                  required: false,
                  validationCheckpoint: 'BEFORE_TASK_COMPLETE',
                  allowNotApplicable: true,
                  customerDisplayAllowed: false,
                  order: 0,
                  active: true,
                  extensionPointId: 'task.diagnostic_fields',
                },
              ];
            } else if (parsed.data.targetExtensionPointId === 'task.repair_checklist') {
              initialChecklist = [
                {
                  id: 'task_check_1',
                  section: 'TASK',
                  label: 'Torqued & verified repaired assembly',
                  requiredAtIntake: false,
                  allowNotApplicable: true,
                  customerDisplayAllowed: false,
                  order: 0,
                  active: true,
                },
              ];
            } else if (parsed.data.targetExtensionPointId === 'job.estimate_presets') {
              const firstTpl = draft.evidenceTemplates[0];
              if (firstTpl) {
                initialPresets = [
                  {
                    id: 'starter_preset',
                    name: `${normalizedServiceType === 'ALL' ? 'Standard' : normalizedServiceType} Estimate Preset`,
                    serviceType:
                      normalizedServiceType === 'ALL' ? 'GENERAL_INSPECTION' : normalizedServiceType,
                    items: [
                      {
                        repairType: firstTpl.repairType,
                        description: firstTpl.name,
                        defaultLabourPaise: null,
                        estimatedDurationMinutes: 45,
                        noPartsRequired: false,
                      },
                    ],
                    active: true,
                  },
                ];
              }
            }
          }

          const validatedContent = validateSetupContent(
            draft,
            parsed.data.name,
            {
              fields: initialFields,
              checklistItems: initialChecklist,
              servicePresets: initialPresets,
              servicePackages: initialPackages,
              additionalEvidenceRules: initialAdditionalRules,
            },
            {
              companyId: ctx.companyId,
              scopeType: parsed.data.scopeType,
              branchId: normalizedBranchId,
              enforceTypeImmutability: false,
            },
          );

          const now = new Date().toISOString();
          const series: WorkshopSetupSeries = {
            id: crypto.randomUUID(),
            tenantId: ctx.companyId,
            scopeType: parsed.data.scopeType,
            branchId: normalizedBranchId,
            serviceType: normalizedServiceType,
            name: parsed.data.name.trim(),
            activePublishedVersionId: null,
            draftRevision: 1,
            draft: {
              name: parsed.data.name.trim(),
              scopeType: parsed.data.scopeType,
              branchId: normalizedBranchId,
              serviceType: normalizedServiceType,
              ...(inheritedMergeMode ? { mergeMode: inheritedMergeMode } : {}),
              ...validatedContent,
              importProvenance: parsed.data.importProvenance ?? null,
              updatedAt: now,
              updatedBy: authUser.id,
            },
            status: 'ACTIVE',
            createdAt: now,
            createdBy: authUser.id,
            updatedAt: now,
            updatedBy: authUser.id,
          };

          if (!Array.isArray(draft.workshopSetupSeries)) {
            draft.workshopSetupSeries = [];
          }
          draft.workshopSetupSeries.push(series);

          addAudit(draft, authUser, {
            branchId: normalizedBranchId,
            action: 'WORKSHOP_SETUP_DRAFT_CREATED',
            reason: `Created workshop setup draft "${series.name}" (${series.scopeType}${series.branchId ? `:${series.branchId}` : ''} · ${series.serviceType})`,
          });
          return series;
        });

        res.setHeader('ETag', formatDraftEtag(result));
        res.status(201).json({ series: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // PATCH /api/workshop-setup/series/:id/draft (optimistic concurrency autosave; no live impact)
  app.patch(
    '/api/workshop-setup/series/:id/draft',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = SaveWorkshopSetupDraftSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid draft payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.workshopSetupSeries ?? []).find((s) => s.id === id);
          if (!series || series.tenantId !== ctx.companyId) {
            throw new HttpError(404, 'NOT_FOUND', 'Workshop setup not found.');
          }
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          if (series.status !== 'ACTIVE') {
            throw new HttpError(409, 'SETUP_ARCHIVED', 'Archived setups cannot be edited. Duplicate it to start a new draft.');
          }
          assertIfMatchEtag(req, series);
          if (series.draftRevision !== parsed.data.expectedDraftRevision) {
            throw new HttpError(
              409,
              'DRAFT_REVISION_CONFLICT',
              `This draft was updated elsewhere (expected rev ${parsed.data.expectedDraftRevision}, current rev ${series.draftRevision}). Reload before saving.`,
              { expected: parsed.data.expectedDraftRevision, actual: series.draftRevision },
            );
          }

          const { normalizedBranchId, normalizedServiceType } = validateScopeAndService(
            draft,
            parsed.data.scopeType,
            parsed.data.branchId ?? null,
            parsed.data.serviceType,
            ctx.companyId,
          );
          assertCanManageSetupScope(authUser, parsed.data.scopeType, normalizedBranchId);

          // Lock scope once a version has already been published for this series
          if (
            series.activePublishedVersionId &&
            (parsed.data.scopeType !== series.scopeType ||
              normalizedBranchId !== series.branchId ||
              normalizedServiceType !== series.serviceType)
          ) {
            throw new HttpError(
              422,
              'SCOPE_LOCKED_AFTER_PUBLISH',
              'Scope and service type cannot be changed after publishing. Duplicate this setup to configure a different branch or service.',
            );
          }

          const activeVer = series.activePublishedVersionId
            ? (draft.workshopSetupVersions ?? []).find((v) => v.id === series.activePublishedVersionId) ?? null
            : null;
          const publishedFieldIds = collectPublishedFieldIdsForSeries(draft, series.id);
          const validatedContent = validateSetupContent(
            draft,
            parsed.data.name,
            {
              fields: parsed.data.fields,
              checklistItems: parsed.data.checklistItems,
              servicePresets: parsed.data.servicePresets,
              servicePackages: parsed.data.servicePackages ?? [],
              additionalEvidenceRules: parsed.data.additionalEvidenceRules ?? [],
            },
            {
              scopeType: parsed.data.scopeType,
              branchId: normalizedBranchId,
              existingFields: [...(activeVer?.fields ?? []), ...(series.draft?.fields ?? [])],
              publishedFieldIds,
              existingChecklist: [...(activeVer?.checklistItems ?? []), ...(series.draft?.checklistItems ?? [])],
              existingPresets: [...(activeVer?.servicePresets ?? []), ...(series.draft?.servicePresets ?? [])],
              existingPackages: [...(activeVer?.servicePackages ?? []), ...(series.draft?.servicePackages ?? [])],
              existingEvidenceRules: [
                ...(activeVer?.additionalEvidenceRules ?? []),
                ...(series.draft?.additionalEvidenceRules ?? []),
              ],
              enforceTypeImmutability: true,
            },
          );

          const nextMergeMode = parsed.data.mergeMode ?? series.draft?.mergeMode ?? activeVer?.mergeMode;
          const now = new Date().toISOString();
          series.name = parsed.data.name.trim();
          series.scopeType = parsed.data.scopeType;
          series.branchId = normalizedBranchId;
          series.serviceType = normalizedServiceType;
          series.draftRevision += 1;
          series.draft = {
            name: parsed.data.name.trim(),
            scopeType: parsed.data.scopeType,
            branchId: normalizedBranchId,
            serviceType: normalizedServiceType,
            ...(nextMergeMode ? { mergeMode: nextMergeMode } : {}),
            ...validatedContent,
            ...(parsed.data.changeSummary !== undefined
              ? { changeSummary: parsed.data.changeSummary }
              : {}),
            importProvenance:
              parsed.data.importProvenance !== undefined
                ? parsed.data.importProvenance
                : (series.draft?.importProvenance ?? null),
            updatedAt: now,
            updatedBy: authUser.id,
          };
          series.updatedAt = now;
          series.updatedBy = authUser.id;

          return series;
        });

        res.setHeader('ETag', formatDraftEtag(result));
        res.json({ series: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // DELETE /api/workshop-setup/series/:id/draft (discard draft without deleting published history)
  app.delete(
    '/api/workshop-setup/series/:id/draft',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const { result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const idx = (draft.workshopSetupSeries ?? []).findIndex((s) => s.id === id);
          if (idx === -1 || draft.workshopSetupSeries[idx].tenantId !== ctx.companyId) {
            throw new HttpError(404, 'NOT_FOUND', 'Workshop setup not found.');
          }
          const series = draft.workshopSetupSeries[idx];
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);

          if (!series.activePublishedVersionId) {
            // Never-published draft series can be removed cleanly
            draft.workshopSetupSeries.splice(idx, 1);
            addAudit(draft, authUser, {
              branchId: series.branchId,
              action: 'WORKSHOP_SETUP_DRAFT_DISCARDED',
              reason: `Discarded unpublished workshop setup draft "${series.name}"`,
            });
            return { deletedSeries: true, series: null };
          }

          series.draft = null;
          series.draftRevision += 1;
          series.updatedAt = new Date().toISOString();
          series.updatedBy = authUser.id;
          addAudit(draft, authUser, {
            branchId: series.branchId,
            action: 'WORKSHOP_SETUP_DRAFT_DISCARDED',
            reason: `Discarded draft changes on "${series.name}"`,
          });
          return { deletedSeries: false, series };
        });

        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/series/:id/publish (atomic immutable version creation with dependency & policy checks)
  app.post(
    '/api/workshop-setup/series/:id/publish',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = PublishWorkshopSetupSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid publish confirmation payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.workshopSetupSeries ?? []).find((s) => s.id === id);
          if (!series || series.tenantId !== ctx.companyId) {
            throw new HttpError(404, 'NOT_FOUND', 'Workshop setup not found.');
          }
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          if (series.status !== 'ACTIVE') {
            throw new HttpError(409, 'SETUP_ARCHIVED', 'Cannot publish an archived setup.');
          }
          if (!series.draft) {
            throw new HttpError(409, 'NO_DRAFT', 'No unpublished draft changes to publish.');
          }
          assertIfMatchEtag(req, series);
          if (series.draftRevision !== parsed.data.expectedDraftRevision) {
            throw new HttpError(
              409,
              'DRAFT_REVISION_CONFLICT',
              `Draft changed before publishing (expected rev ${parsed.data.expectedDraftRevision}, current rev ${series.draftRevision}). Reload and review before publishing.`,
              { expected: parsed.data.expectedDraftRevision, actual: series.draftRevision },
            );
          }

          assertCanManageSetupScope(authUser, series.draft.scopeType, series.draft.branchId);

          // Check post-preview dependency digest before committing pointers
          const currentDeps = computeScopeDependencies(
            draft,
            series.draft.branchId,
            series.draft.serviceType,
            { companyId: ctx.companyId },
          );
          if (
            parsed.data.expectedDependencyDigest !== undefined &&
            parsed.data.expectedDependencyDigest !== currentDeps.dependencyDigest
          ) {
            throw new HttpError(
              409,
              'DEPENDENCY_CONFLICT',
              'Parent, sibling, or repair template dependencies changed after your preview. Reload the effective preview before publishing.',
              {
                expectedDependencyDigest: parsed.data.expectedDependencyDigest,
                actualDependencyDigest: currentDeps.dependencyDigest,
                dependencies: currentDeps.dependencies,
              },
            );
          }

          // Prevent duplicate active published setup for identical scope + serviceType
          const conflictingSeries = (draft.workshopSetupSeries ?? []).find(
            (other) =>
              other.id !== series.id &&
              other.tenantId === ctx.companyId &&
              other.status === 'ACTIVE' &&
              other.activePublishedVersionId !== null &&
              other.scopeType === series.draft!.scopeType &&
              (other.branchId ?? null) === (series.draft!.branchId ?? null) &&
              other.serviceType === series.draft!.serviceType,
          );
          if (conflictingSeries) {
            throw new HttpError(
              409,
              'DUPLICATE_ACTIVE_SCOPE',
              `Another active setup ("${conflictingSeries.name}") is already published for this exact scope and service. Edit or archive it first.`,
              { conflictingSeriesId: conflictingSeries.id },
            );
          }

          const existingVersions = (draft.workshopSetupVersions ?? []).filter(
            (v) => v.seriesId === series.id,
          );
          const prevVersion = series.activePublishedVersionId
            ? existingVersions.find((v) => v.id === series.activePublishedVersionId) ?? null
            : null;
          const publishedFieldIds = collectPublishedFieldIdsForSeries(draft, series.id);

          const validatedContent = validateSetupContent(
            draft,
            series.draft.name,
            {
              fields: series.draft.fields,
              checklistItems: series.draft.checklistItems,
              servicePresets: series.draft.servicePresets,
              servicePackages: series.draft.servicePackages ?? [],
              additionalEvidenceRules: series.draft.additionalEvidenceRules ?? [],
            },
            {
              companyId: ctx.companyId,
              scopeType: series.draft.scopeType,
              branchId: series.draft.branchId,
              enforcePublishRequirements: true,
              existingFields: [...(prevVersion?.fields ?? []), ...series.draft.fields],
              publishedFieldIds,
              existingChecklist: [...(prevVersion?.checklistItems ?? []), ...series.draft.checklistItems],
              existingPresets: [...(prevVersion?.servicePresets ?? []), ...series.draft.servicePresets],
              existingPackages: [...(prevVersion?.servicePackages ?? []), ...(series.draft.servicePackages ?? [])],
              existingEvidenceRules: [
                ...(prevVersion?.additionalEvidenceRules ?? []),
                ...(series.draft.additionalEvidenceRules ?? []),
              ],
              enforceTypeImmutability: true,
            },
          );

          const nextVersionNumber =
            existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;
          const diffSummary = computeSetupChangeSummary(prevVersion, validatedContent);
          const summaryText =
            parsed.data.changeSummary?.trim() ||
            series.draft.changeSummary?.trim() ||
            formatSetupChangeSummaryText(diffSummary);
          const resolvedMergeMode =
            parsed.data.mergeMode ?? series.draft.mergeMode ?? prevVersion?.mergeMode;
          const pinnedDropdownMasters = resolveCurrentPublishedMasters(
            draft,
            collectReferencedMasterIds(validatedContent.fields),
            ctx.companyId,
          );

          const now = new Date().toISOString();
          const newVersion: WorkshopSetupVersion = {
            id: crypto.randomUUID(),
            seriesId: series.id,
            versionNumber: nextVersionNumber,
            tenantId: ctx.companyId,
            scopeType: series.draft.scopeType,
            branchId: series.draft.branchId,
            serviceType: series.draft.serviceType,
            name: series.draft.name.trim(),
            ...(resolvedMergeMode ? { mergeMode: resolvedMergeMode } : {}),
            dependencyDigest: currentDeps.dependencyDigest,
            ...(pinnedDropdownMasters.length > 0 ? { pinnedDropdownMasters } : {}),
            status: 'PUBLISHED',
            ...validatedContent,
            changeSummary: summaryText,
            importProvenance: series.draft.importProvenance ?? null,
            publishedAt: now,
            publishedBy: authUser.id,
            restoredFromVersionId: null,
          };

          // Simulate effective resolution with newVersion before mutating any state pointers
          simulateVersionPublishConflicts(draft, newVersion);

          if (!Array.isArray(draft.workshopSetupVersions)) {
            draft.workshopSetupVersions = [];
          }
          draft.workshopSetupVersions.push(newVersion);

          series.name = newVersion.name;
          series.scopeType = newVersion.scopeType;
          series.branchId = newVersion.branchId;
          series.serviceType = newVersion.serviceType;
          series.activePublishedVersionId = newVersion.id;
          series.draft = null;
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: newVersion.branchId,
            action: 'WORKSHOP_SETUP_PUBLISHED',
            reason: `Published "${newVersion.name}" v${newVersion.versionNumber} (${newVersion.scopeType}${newVersion.branchId ? `:${newVersion.branchId}` : ''} · ${newVersion.serviceType}, mode=${newVersion.mergeMode ?? 'LEGACY_REPLACE'}): ${summaryText}`,
          });

          return { series, version: newVersion, changeSummary: diffSummary };
        });

        res.setHeader('ETag', formatDraftEtag(result.series));
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/series/:id/revert (publishes a NEW immutable version from historical snapshot; future bookings only)
  app.post(
    '/api/workshop-setup/series/:id/revert',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = RevertWorkshopSetupSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid revert payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.workshopSetupSeries ?? []).find((s) => s.id === id);
          if (!series || series.tenantId !== ctx.companyId) {
            throw new HttpError(404, 'NOT_FOUND', 'Workshop setup not found.');
          }
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          if (series.status !== 'ACTIVE') {
            throw new HttpError(409, 'SETUP_ARCHIVED', 'Cannot revert an archived setup.');
          }
          const targetVersion = (draft.workshopSetupVersions ?? []).find(
            (v) => v.id === parsed.data.versionId && v.seriesId === series.id,
          );
          if (!targetVersion) {
            throw new HttpError(404, 'VERSION_NOT_FOUND', 'Selected historical version was not found.');
          }

          const currentDeps = computeScopeDependencies(
            draft,
            series.branchId,
            series.serviceType,
            { companyId: ctx.companyId },
          );
          if (
            parsed.data.expectedDependencyDigest !== undefined &&
            parsed.data.expectedDependencyDigest !== currentDeps.dependencyDigest
          ) {
            throw new HttpError(
              409,
              'DEPENDENCY_CONFLICT',
              'Dependencies changed before restoring historical version. Reload before restoring.',
              {
                expectedDependencyDigest: parsed.data.expectedDependencyDigest,
                actualDependencyDigest: currentDeps.dependencyDigest,
              },
            );
          }

          const existingVersions = (draft.workshopSetupVersions ?? []).filter(
            (v) => v.seriesId === series.id,
          );
          const nextVersionNumber =
            existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;
          const now = new Date().toISOString();
          const summaryText =
            parsed.data.changeSummary?.trim() ||
            `Restored settings from v${targetVersion.versionNumber} for future bookings`;

          const pinnedDropdownMasters = resolveCurrentPublishedMasters(
            draft,
            collectReferencedMasterIds(targetVersion.fields),
            ctx.companyId,
          );

          const restoredVersion: WorkshopSetupVersion = {
            id: crypto.randomUUID(),
            seriesId: series.id,
            versionNumber: nextVersionNumber,
            tenantId: ctx.companyId,
            scopeType: series.scopeType,
            branchId: series.branchId,
            serviceType: series.serviceType,
            name: targetVersion.name,
            ...(targetVersion.mergeMode ? { mergeMode: targetVersion.mergeMode } : {}),
            dependencyDigest: currentDeps.dependencyDigest,
            ...(pinnedDropdownMasters.length > 0 ? { pinnedDropdownMasters } : {}),
            status: 'PUBLISHED',
            fields: structuredClone(targetVersion.fields),
            checklistItems: structuredClone(targetVersion.checklistItems),
            servicePresets: structuredClone(targetVersion.servicePresets),
            ...(targetVersion.servicePackages?.length
              ? { servicePackages: structuredClone(targetVersion.servicePackages) }
              : {}),
            ...(targetVersion.additionalEvidenceRules?.length
              ? { additionalEvidenceRules: structuredClone(targetVersion.additionalEvidenceRules) }
              : {}),
            changeSummary: summaryText,
            importProvenance: targetVersion.importProvenance ?? null,
            publishedAt: now,
            publishedBy: authUser.id,
            restoredFromVersionId: targetVersion.id,
          };

          simulateVersionPublishConflicts(draft, restoredVersion);

          draft.workshopSetupVersions.push(restoredVersion);
          series.activePublishedVersionId = restoredVersion.id;
          series.draft = null;
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;

          addAudit(draft, authUser, {
            branchId: series.branchId,
            action: 'WORKSHOP_SETUP_REVERTED',
            reason: `Published "${series.name}" v${restoredVersion.versionNumber} restored from v${targetVersion.versionNumber} (future bookings only)`,
          });
          return { series, version: restoredVersion };
        });

        res.setHeader('ETag', formatDraftEtag(result.series));
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/series/:id/archive (archives series without deleting referenced versions)
  app.post(
    '/api/workshop-setup/series/:id/archive',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const { result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.workshopSetupSeries ?? []).find((s) => s.id === id);
          if (!series || series.tenantId !== ctx.companyId) {
            throw new HttpError(404, 'NOT_FOUND', 'Workshop setup not found.');
          }
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          series.status = 'ARCHIVED';
          series.draft = null;
          series.updatedAt = new Date().toISOString();
          series.updatedBy = authUser.id;
          addAudit(draft, authUser, {
            branchId: series.branchId,
            action: 'WORKSHOP_SETUP_ARCHIVED',
            reason: `Archived workshop setup "${series.name}" (historical versions preserved for past jobs)`,
          });
          return series;
        });

        res.json({ series: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/series/:id/duplicate
  app.post(
    '/api/workshop-setup/series/:id/duplicate',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = DuplicateWorkshopSetupSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid duplicate payload', parsed.error.flatten());
        }

        const { result } = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const source = (draft.workshopSetupSeries ?? []).find((s) => s.id === id);
          if (!source || source.tenantId !== ctx.companyId) {
            throw new HttpError(404, 'NOT_FOUND', 'Source workshop setup not found.');
          }
          if (source.scopeType === 'BRANCH' && source.branchId) {
            assertBranchInCompany(draft, ctx, source.branchId);
          }
          const { normalizedBranchId, normalizedServiceType } = validateScopeAndService(
            draft,
            parsed.data.scopeType,
            parsed.data.branchId ?? null,
            parsed.data.serviceType,
            ctx.companyId,
          );
          assertCanManageSetupScope(authUser, parsed.data.scopeType, normalizedBranchId);

          const activeVersion = source.activePublishedVersionId
            ? (draft.workshopSetupVersions ?? []).find(
                (v) => v.id === source.activePublishedVersionId,
              )
            : null;
          const srcContent = source.draft ?? activeVersion ?? {
            fields: [],
            checklistItems: [],
            servicePresets: [],
            servicePackages: [],
            additionalEvidenceRules: [],
          };
          const validatedContent = validateSetupContent(
            draft,
            parsed.data.name,
            {
              fields: structuredClone(srcContent.fields),
              checklistItems: structuredClone(srcContent.checklistItems),
              servicePresets: structuredClone(srcContent.servicePresets),
              servicePackages: structuredClone(srcContent.servicePackages ?? []),
              additionalEvidenceRules: structuredClone(srcContent.additionalEvidenceRules ?? []),
            },
            {
              companyId: ctx.companyId,
              scopeType: parsed.data.scopeType,
              branchId: normalizedBranchId,
              enforceTypeImmutability: false,
            },
          );
          const now = new Date().toISOString();
          const created: WorkshopSetupSeries = {
            id: crypto.randomUUID(),
            tenantId: ctx.companyId,
            scopeType: parsed.data.scopeType,
            branchId: normalizedBranchId,
            serviceType: normalizedServiceType,
            name: parsed.data.name.trim(),
            activePublishedVersionId: null,
            draftRevision: 1,
            draft: {
              name: parsed.data.name.trim(),
              scopeType: parsed.data.scopeType,
              branchId: normalizedBranchId,
              serviceType: normalizedServiceType,
              ...validatedContent,
              updatedAt: now,
              updatedBy: authUser.id,
            },
            status: 'ACTIVE',
            createdAt: now,
            createdBy: authUser.id,
            updatedAt: now,
            updatedBy: authUser.id,
          };
          draft.workshopSetupSeries.push(created);
          addAudit(draft, authUser, {
            branchId: normalizedBranchId,
            action: 'WORKSHOP_SETUP_DRAFT_CREATED',
            reason: `Duplicated setup "${source.name}" into draft "${created.name}"`,
          });
          return created;
        });

        res.status(201).json({ series: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/import-blank-form (S2: transient OCR + BGE semantic matching; zero auto-publish, no raw retention)
  app.post(
    '/api/workshop-setup/import-blank-form',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    runSingleEvidenceUpload,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        if (!req.file) {
          throw new HttpError(
            400,
            'FILE_REQUIRED',
            'Please upload a blank inspection form image (PNG or JPEG).',
          );
        }

        const result = await processBlankFormUpload(
          config,
          req.file.buffer,
          req.file.originalname,
          overrides?.blankFormProcessingOptions,
        );

        // Log only non-sensitive metadata — NEVER log raw OCR text or uploaded form contents
        await store
          .mutate((draft) => {
            addAudit(draft, authUser, {
              branchId: authUser.allowedBranchIds[0] ?? null,
              action: 'WORKSHOP_BLANK_FORM_SCANNED',
              reason: `Processed blank form (${result.sourceKind}, OCR=${result.ocrStatus}, semantic=${result.semanticStatus}, candidates=${result.candidates.length})`,
            });
          })
          .catch(() => undefined);

        res.setHeader('Cache-Control', 'no-store');
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/workshop-setup/import-capabilities (verified runtime format/OCR/PDF capability disclosure)
  app.get(
    '/api/workshop-setup/import-capabilities',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (_req: AuthenticatedRequest, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(getBlankFormImportCapabilities());
    },
  );

  // GET /api/workshop-setup/demo-fixtures/:kind (generates fictional BLANK inspection PNG fixtures for real OCR+BGE testing)
  app.get(
    '/api/workshop-setup/demo-fixtures/:kind',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const kind = getParamId(req, 'kind');
        const allowed: BlankFormFixtureKind[] = [
          'ac-blank',
          'general-blank',
          'table-checklist',
          'task-card',
          'low-contrast',
        ];
        if (!allowed.includes(kind as BlankFormFixtureKind)) {
          throw new HttpError(404, 'FIXTURE_NOT_FOUND', 'Unknown blank form fixture kind.');
        }
        const fixture = await generateBlankFormFixturePng(kind as BlankFormFixtureKind);
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Disposition', `attachment; filename="${fixture.filename}"`);
        res.send(fixture.buffer);
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Phase 4: Dropdown & Master Data Manager + Authorized Choice Resolution ---
  app.get(
    '/api/workshop-setup/masters',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const snap = store.getSnapshot();
        const ctx = getTenantCtx(req, snap);
        const visibleSeries = (snap.dropdownMasterSeries ?? [])
          .filter((m) => {
            if (m.tenantId !== ctx.companyId) return false;
            if (m.scopeType === 'TENANT') return true;
            return Boolean(m.branchId && canUserAccessBranchInCompany(snap, ctx, m.branchId));
          })
          .slice()
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        const visibleIds = new Set(visibleSeries.map((m) => m.id));
        const visibleVersions = (snap.dropdownMasterVersions ?? [])
          .filter((v) => visibleIds.has(v.masterId))
          .slice()
          .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
        res.json({
          dropdownMasterSeries: visibleSeries,
          dropdownMasterVersions: visibleVersions,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/workshop-setup/masters',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateDropdownMasterSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid dropdown master payload', parsed.error.flatten());
        }
        const { result } = await store.mutate((draft) =>
          createDropdownMasterSeries(draft, authUser, parsed.data),
        );
        res.setHeader('ETag', formatMasterDraftEtag(result));
        res.status(201).json({ series: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.patch(
    '/api/workshop-setup/masters/:id/draft',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = SaveDropdownMasterDraftSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid dropdown master draft payload', parsed.error.flatten());
        }
        const ifMatch = typeof req.headers['if-match'] === 'string' ? req.headers['if-match'] : undefined;
        const { result } = await store.mutate((draft) =>
          saveDropdownMasterDraft(draft, authUser, id, parsed.data, ifMatch),
        );
        res.setHeader('ETag', formatMasterDraftEtag(result));
        res.json({ series: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.delete(
    '/api/workshop-setup/masters/:id/draft',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const { result } = await store.mutate((draft) =>
          discardDropdownMasterDraft(draft, authUser, id),
        );
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/workshop-setup/masters/:id/publish',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = PublishDropdownMasterSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid dropdown master publish payload', parsed.error.flatten());
        }
        const ifMatch = typeof req.headers['if-match'] === 'string' ? req.headers['if-match'] : undefined;
        const { result } = await store.mutate((draft) =>
          publishDropdownMaster(draft, authUser, id, parsed.data, ifMatch),
        );
        res.setHeader('ETag', formatMasterDraftEtag(result.series));
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/workshop-setup/masters/:id/revert',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = RevertDropdownMasterSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid dropdown master revert payload', parsed.error.flatten());
        }
        const { result } = await store.mutate((draft) =>
          revertDropdownMaster(draft, authUser, id, parsed.data),
        );
        res.setHeader('ETag', formatMasterDraftEtag(result.series));
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/workshop-setup/masters/:id/archive',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const { result } = await store.mutate((draft) =>
          archiveDropdownMaster(draft, authUser, id),
        );
        res.json({ series: result });
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/workshop-setup/resolve-choices',
    requireAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = ResolveFieldChoicesRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid choice resolution payload', parsed.error.flatten());
        }
        const { branchId, serviceType, bookingId, jobId, taskId, fieldId, parentValue, draftFields } = parsed.data;
        const snap = store.getSnapshot();
        assertRequestedBranch(req, snap, branchId);
        let snapshot: WorkshopSetupRuntimeSnapshot | null = null;
        let targetField = undefined;
        let allowLiveMasterFallback = false;

        if (taskId) {
          const task = snap.tasks.find((t) => t.id === taskId);
          if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Repair task not found');
          const job = snap.jobs.find((j) => j.id === task.jobId);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, snap, job, 'Job card');
          if (job.branchId !== branchId) {
            throw new HttpError(422, 'BRANCH_MISMATCH', 'Requested branch does not match task branch.');
          }
          if (jobId && job.id !== jobId) {
            throw new HttpError(422, 'TASK_JOB_MISMATCH', 'Task does not belong to the specified job card.');
          }
          const pinnedJobSnap = getPinnedSnapshotForRecord(snap, job);
          snapshot = task.taskConfigSnapshot
            ? {
                ...(pinnedJobSnap ??
                  buildStandardBaselineSnapshot(
                    job.branchId,
                    job.serviceType ?? ALL_SERVICES_SCOPE,
                  )),
                fields: task.taskConfigSnapshot.taskFields,
                checklistItems: task.taskConfigSnapshot.taskChecklistItems,
                pinnedDropdownMasters: task.taskConfigSnapshot.pinnedDropdownMasters,
              }
            : pinnedJobSnap;
          targetField = snapshot?.fields.find((f) => f.id === fieldId);
        } else if (bookingId) {
          const booking = snap.bookings.find((b) => b.id === bookingId);
          if (!booking) throw new HttpError(404, 'NOT_FOUND', 'Booking not found');
          assertOwnedAndBranch(req, snap, booking, 'Booking');
          if (booking.branchId !== branchId) {
            throw new HttpError(422, 'BRANCH_MISMATCH', 'Requested branch does not match booking branch.');
          }
          snapshot = getPinnedSnapshotForRecord(snap, booking);
          targetField = snapshot?.fields.find((f) => f.id === fieldId);
        } else if (jobId) {
          const job = snap.jobs.find((j) => j.id === jobId);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found');
          assertOwnedAndBranch(req, snap, job, 'Job card');
          if (job.branchId !== branchId) {
            throw new HttpError(422, 'BRANCH_MISMATCH', 'Requested branch does not match job branch.');
          }
          snapshot = getPinnedSnapshotForRecord(snap, job);
          targetField = snapshot?.fields.find((f) => f.id === fieldId);
        } else if (draftFields && draftFields.length > 0) {
          if (authUser.role !== 'ADMIN' && authUser.role !== 'MANAGER') {
            throw new HttpError(
              403,
              'FORBIDDEN_ROLE',
              'Only workshop managers or administrators may preview draft choice fields.',
            );
          }
          allowLiveMasterFallback = true;
          targetField = draftFields.find((f) => f.id === fieldId);
        } else {
          snapshot = resolveEffectiveSetupWithTrace(
            snap,
            branchId,
            serviceType ?? ALL_SERVICES_SCOPE,
          ).effective;
          targetField = snapshot.fields.find((f) => f.id === fieldId);
        }

        if (!targetField) {
          throw new HttpError(404, 'FIELD_NOT_FOUND', `Field "${fieldId}" was not found in the active setup.`);
        }

        const resolved = resolveFieldChoices({
          state: snap,
          actorUser: authUser,
          branchId,
          field: targetField,
          snapshot,
          parentValue: parentValue ?? null,
          includeInactive: false,
          allowLiveMasterFallback,
        });
        res.json(resolved);
      } catch (err) {
        next(err);
      }
    },
  );

  // =========================================================================
  // PHASE 7: Configurable Report Designer, Branding & Audited Amendments
  // =========================================================================

  // GET /api/workshop-setup/report-designer
  app.get(
    '/api/workshop-setup/report-designer',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const snap = store.getSnapshot();
        const ctx = getTenantCtx(req, snap);
        const repo = new ScopedWorkshopRepository(snap, ctx);
        const canManageTenant = getUserRoles(authUser).includes('ADMIN');
        const manageableBranchIds = repo.getBranches().map((b) => b.id);

        const eligibleMap = new Map<
          string,
          ReportDesignerOverviewResponse['eligibleCustomFields'][number]
        >();
        for (const v of repo.getWorkshopSetupVersions()) {
          for (const f of v.fields) {
            if (!f.customerDisplayAllowed) continue;
            const fid = f.fieldId ?? f.id;
            if (!eligibleMap.has(fid)) {
              eligibleMap.set(fid, {
                fieldId: fid,
                label: f.label,
                section: f.section,
                serviceType: v.serviceType,
                type: f.type,
                customerDisplayAllowed: true,
              });
            }
          }
        }
        for (const s of repo.getWorkshopSetupSeries()) {
          if (!s.draft) continue;
          if (
            s.scopeType === 'BRANCH' &&
            s.branchId &&
            !canUserAccessBranchInCompany(snap, ctx, s.branchId)
          ) {
            continue;
          }
          for (const f of s.draft.fields) {
            if (!f.customerDisplayAllowed) continue;
            const fid = f.fieldId ?? f.id;
            if (!eligibleMap.has(fid)) {
              eligibleMap.set(fid, {
                fieldId: fid,
                label: f.label,
                section: f.section,
                serviceType: s.serviceType,
                type: f.type,
                customerDisplayAllowed: true,
              });
            }
          }
        }

        const isVisibleScope = (scopeType: 'TENANT' | 'BRANCH', branchId: string | null) =>
          scopeType === 'TENANT'
            ? true
            : Boolean(branchId && canUserAccessBranchInCompany(snap, ctx, branchId));

        const payload: ReportDesignerOverviewResponse = {
          tenantId: ctx.companyId,
          canManageTenant,
          manageableBranchIds,
          sectionCatalog: REPORT_SECTION_CATALOG,
          eligibleCustomFields: Array.from(eligibleMap.values()),
          brandingAssets: repo.getBrandingAssets().filter((a) =>
            isVisibleScope(a.scopeType, a.branchId),
          ),
          brandingSeries: repo.getBrandingSeries().filter((s) =>
            isVisibleScope(s.scopeType, s.branchId),
          ),
          brandingVersions: repo.getBrandingVersions().filter((v) =>
            isVisibleScope(v.scopeType, v.branchId),
          ),
          reportTemplateSeries: repo.getReportTemplateSeries().filter((s) =>
            isVisibleScope(s.scopeType, s.branchId),
          ),
          reportTemplateVersions: repo.getReportTemplateVersions().filter((v) =>
            isVisibleScope(v.scopeType, v.branchId),
          ),
          defaultBranding: getDefaultBrandingContent(),
          defaultTemplate: getDefaultReportTemplateContent(),
        };

        res.setHeader('Cache-Control', 'no-store');
        res.json(payload);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/branding/assets (multipart single logo PNG/JPEG upload)
  app.post(
    '/api/workshop-setup/branding/assets',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    runSingleEvidenceUpload,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const file = req.file;
        if (!file) {
          throw new HttpError(400, 'FILE_REQUIRED', 'Please upload a PNG or JPEG workshop logo file.');
        }
        const scopeTypeRaw = String(req.body?.scopeType ?? 'BRANCH').toUpperCase();
        const scopeType: 'TENANT' | 'BRANCH' = scopeTypeRaw === 'TENANT' ? 'TENANT' : 'BRANCH';
        const branchIdRaw = typeof req.body?.branchId === 'string' ? req.body.branchId.trim() : '';
        const branchId = scopeType === 'TENANT' ? null : branchIdRaw || null;
        assertCanManageSetupScope(authUser, scopeType, branchId);
        const snap = store.getSnapshot();
        const ctx = getTenantCtx(req, snap);
        if (scopeType === 'BRANCH') {
          if (!snap.branches.some((b) => b.id === branchId && b.tenantId === ctx.companyId)) {
            throw new HttpError(404, 'BRANCH_NOT_FOUND', `Branch "${branchId}" not found.`);
          }
        }

        const asset: WorkshopBrandingAsset = await validateAndPersistBrandingLogo(config, {
          companyId: ctx.companyId,
          buffer: file.buffer,
          originalFilename: file.originalname,
          scopeType,
          branchId,
          uploadedBy: authUser.id,
        });

        await store.mutate((draft) => {
          draft.brandingAssets = draft.brandingAssets ?? [];
          draft.brandingAssets.push(asset);
          addAudit(draft, authUser, {
            branchId,
            action: 'BRANDING_LOGO_UPLOADED',
            reason: `Uploaded workshop branding logo "${asset.originalFilename}" (${asset.width}x${asset.height}, ${asset.detectedMime}, sha256=${asset.sha256.slice(0, 12)})`,
          });
        });

        res.status(201).json({
          asset,
          logoUrl: `/api/workshop-setup/branding/assets/${encodeURIComponent(asset.id)}`,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/workshop-setup/branding/assets/:assetId (company + branch authorized read w/ live SHA-256 verification)
  app.get(
    '/api/workshop-setup/branding/assets/:assetId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const assetId = String(req.params.assetId ?? '');
        const snap = store.getSnapshot();
        const ctx = getTenantCtx(req, snap);
        const repo = new ScopedWorkshopRepository(snap, ctx);
        const asset = repo.getBrandingAssetById(assetId);
        if (!asset) {
          throw new HttpError(404, 'ASSET_NOT_FOUND', 'Branding logo asset not found.');
        }
        if (asset.scopeType === 'BRANCH' && asset.branchId) {
          assertBranchInCompany(snap, ctx, asset.branchId);
        }
        const integrity = resolveLogoIntegrity(config, snap, asset.id, asset.sha256, ctx.companyId);
        if (integrity.status !== 'VERIFIED') {
          throw new HttpError(
            integrity.status === 'INTEGRITY_MISMATCH' ? 409 : 404,
            integrity.status === 'INTEGRITY_MISMATCH' ? 'LOGO_INTEGRITY_MISMATCH' : 'LOGO_FILE_MISSING',
            integrity.message ?? 'Branding logo unavailable.',
          );
        }
        const safePath = resolveSafeBrandingAssetPath(config, asset.storedFilename);
        const bytes = await fs.promises.readFile(safePath);
        res.setHeader('Content-Type', asset.detectedMime);
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', 'inline');
        res.send(bytes);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/branding (create branding series + initial draft)
  app.post(
    '/api/workshop-setup/branding',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateBrandingSeriesSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid branding configuration payload.', parsed.error.flatten());
        }
        const branchId = parsed.data.scopeType === 'TENANT' ? null : parsed.data.branchId ?? null;
        assertCanManageSetupScope(authUser, parsed.data.scopeType, branchId);
        const cleaned = validateBrandingContent(parsed.data);

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          if (
            parsed.data.scopeType === 'BRANCH' &&
            !draft.branches.some((b) => b.id === branchId && b.tenantId === ctx.companyId)
          ) {
            throw new HttpError(404, 'BRANCH_NOT_FOUND', `Branch "${branchId}" not found.`);
          }
          if (cleaned.logoAssetId) {
            const asset = (draft.brandingAssets ?? []).find(
              (a) => a.id === cleaned.logoAssetId && a.tenantId === ctx.companyId,
            );
            if (!asset) {
              throw new HttpError(422, 'LOGO_ASSET_NOT_FOUND', 'Referenced branding logo asset does not exist.');
            }
            if (asset.scopeType === 'BRANCH' && asset.branchId !== branchId) {
              throw new HttpError(403, 'FORBIDDEN_BRANCH', 'Logo asset belongs to a different branch scope.');
            }
          }
          const now = new Date().toISOString();
          const series: WorkshopBrandingSeries = {
            id: `bser_${crypto.randomUUID().slice(0, 12)}`,
            tenantId: ctx.companyId,
            name: parsed.data.name,
            scopeType: parsed.data.scopeType,
            branchId,
            status: 'ACTIVE',
            draft: {
              ...cleaned,
              name: parsed.data.name,
              scopeType: parsed.data.scopeType,
              branchId,
              updatedAt: now,
              updatedBy: authUser.id,
            },
            draftRevision: 1,
            activePublishedVersionId: null,
            versionIds: [],
            createdAt: now,
            createdBy: authUser.id,
            updatedAt: now,
            updatedBy: authUser.id,
          };
          draft.brandingSeries = draft.brandingSeries ?? [];
          draft.brandingSeries.push(series);
          addAudit(draft, authUser, {
            branchId,
            action: 'BRANDING_SERIES_CREATED',
            reason: `Created branding configuration "${series.name}" (${series.scopeType}${branchId ? `:${branchId}` : ''})`,
          });
          return series;
        });

        res.status(201).json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // PUT /api/workshop-setup/branding/:id/draft
  app.put(
    '/api/workshop-setup/branding/:id/draft',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = SaveBrandingDraftSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid branding draft payload.', parsed.error.flatten());
        }
        const cleaned = validateBrandingContent(parsed.data);

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.brandingSeries ?? []).find(
            (s) => s.id === id && s.tenantId === ctx.companyId,
          );
          if (!series) throw new HttpError(404, 'NOT_FOUND', 'Branding series not found.');
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          if (series.draftRevision !== parsed.data.expectedDraftRevision) {
            throw new HttpError(
              409,
              'DRAFT_REVISION_CONFLICT',
              `Branding draft was updated by another session (expected rev ${parsed.data.expectedDraftRevision}, current rev ${series.draftRevision}). Reload and retry.`,
              { expected: parsed.data.expectedDraftRevision, actual: series.draftRevision },
            );
          }
          if (cleaned.logoAssetId) {
            const asset = (draft.brandingAssets ?? []).find(
              (a) => a.id === cleaned.logoAssetId && a.tenantId === ctx.companyId,
            );
            if (!asset) {
              throw new HttpError(422, 'LOGO_ASSET_NOT_FOUND', 'Referenced branding logo asset does not exist.');
            }
            if (asset.scopeType === 'BRANCH' && asset.branchId !== series.branchId) {
              throw new HttpError(403, 'FORBIDDEN_BRANCH', 'Logo asset belongs to a different branch scope.');
            }
          }
          const now = new Date().toISOString();
          series.name = parsed.data.name;
          series.draft = {
            ...cleaned,
            name: parsed.data.name,
            scopeType: series.scopeType,
            branchId: series.branchId,
            ...(parsed.data.changeSummary ? { changeSummary: parsed.data.changeSummary } : {}),
            updatedAt: now,
            updatedBy: authUser.id,
          };
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;
          return series;
        });

        res.json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/branding/:id/publish
  app.post(
    '/api/workshop-setup/branding/:id/publish',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = PublishBrandingSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid publish branding payload.', parsed.error.flatten());
        }

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.brandingSeries ?? []).find(
            (s) => s.id === id && s.tenantId === ctx.companyId,
          );
          if (!series) throw new HttpError(404, 'NOT_FOUND', 'Branding series not found.');
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          if (series.draftRevision !== parsed.data.expectedDraftRevision) {
            throw new HttpError(
              409,
              'DRAFT_REVISION_CONFLICT',
              `Branding draft conflict (expected rev ${parsed.data.expectedDraftRevision}, current rev ${series.draftRevision}).`,
            );
          }
          if (!series.draft) {
            throw new HttpError(422, 'NO_DRAFT', 'There is no branding draft to publish.');
          }
          const cleaned = validateBrandingContent(series.draft);
          let logoSha256Snapshot: string | null = null;
          if (cleaned.logoAssetId) {
            const integrity = resolveLogoIntegrity(config, draft, cleaned.logoAssetId, null, ctx.companyId);
            if (integrity.status !== 'VERIFIED' || !integrity.sha256) {
              throw new HttpError(
                422,
                'LOGO_INTEGRITY_FAILED',
                integrity.message ?? 'Cannot publish branding with a missing or tampered logo.',
              );
            }
            logoSha256Snapshot = integrity.sha256;
          }

          const now = new Date().toISOString();
          const versionNumber = series.versionIds.length + 1;
          const version: WorkshopBrandingVersion = {
            ...cleaned,
            id: `bver_${crypto.randomUUID().slice(0, 12)}`,
            seriesId: series.id,
            tenantId: ctx.companyId,
            name: series.draft.name,
            versionNumber,
            scopeType: series.scopeType,
            branchId: series.branchId,
            changeSummary: parsed.data.changeSummary ?? series.draft.changeSummary ?? `Published branding v${versionNumber}`,
            restoredFromVersionId: null,
            publishedAt: now,
            publishedBy: authUser.id,
            publishedByName: authUser.displayName,
            logoSha256Snapshot,
          };
          draft.brandingVersions = draft.brandingVersions ?? [];
          draft.brandingVersions.push(version);
          series.versionIds.push(version.id);
          series.activePublishedVersionId = version.id;
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;
          addAudit(draft, authUser, {
            branchId: series.branchId,
            action: 'BRANDING_VERSION_PUBLISHED',
            reason: `Published branding "${version.name}" v${version.versionNumber} (${version.id})`,
          });
          return { series, version };
        });

        res.status(201).json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/branding/:id/revert (restore previous version as a new immutable version)
  app.post(
    '/api/workshop-setup/branding/:id/revert',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = RevertBrandingSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid revert branding payload.', parsed.error.flatten());
        }

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.brandingSeries ?? []).find(
            (s) => s.id === id && s.tenantId === ctx.companyId,
          );
          if (!series) throw new HttpError(404, 'NOT_FOUND', 'Branding series not found.');
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          const sourceVer = (draft.brandingVersions ?? []).find(
            (v) =>
              v.id === parsed.data.versionId &&
              v.seriesId === series.id &&
              v.tenantId === ctx.companyId,
          );
          if (!sourceVer) {
            throw new HttpError(404, 'VERSION_NOT_FOUND', 'Target branding version not found in this series.');
          }
          if (sourceVer.logoAssetId) {
            const integrity = resolveLogoIntegrity(
              config,
              draft,
              sourceVer.logoAssetId,
              sourceVer.logoSha256Snapshot,
              ctx.companyId,
            );
            if (integrity.status !== 'VERIFIED') {
              throw new HttpError(
                422,
                'LOGO_INTEGRITY_FAILED',
                integrity.message ?? 'Cannot restore branding version because its logo failed integrity verification.',
              );
            }
          }
          const now = new Date().toISOString();
          const versionNumber = series.versionIds.length + 1;
          const restored: WorkshopBrandingVersion = {
            ...sourceVer,
            id: `bver_${crypto.randomUUID().slice(0, 12)}`,
            versionNumber,
            changeSummary:
              parsed.data.changeSummary ?? `Restored from branding v${sourceVer.versionNumber}`,
            restoredFromVersionId: sourceVer.id,
            publishedAt: now,
            publishedBy: authUser.id,
            publishedByName: authUser.displayName,
          };
          draft.brandingVersions = draft.brandingVersions ?? [];
          draft.brandingVersions.push(restored);
          series.versionIds.push(restored.id);
          series.activePublishedVersionId = restored.id;
          series.draft = {
            displayWorkshopName: restored.displayWorkshopName,
            ...(restored.tagline !== undefined ? { tagline: restored.tagline } : {}),
            ...(restored.website !== undefined ? { website: restored.website } : {}),
            contactPhone: restored.contactPhone,
            contactEmail: restored.contactEmail,
            addressText: restored.addressText,
            registrationNote: restored.registrationNote,
            logoAssetId: restored.logoAssetId,
            primaryColor: restored.primaryColor,
            secondaryColor: restored.secondaryColor,
            typographyPreset: restored.typographyPreset,
            layoutPreset: restored.layoutPreset,
            headerNote: restored.headerNote,
            footerNote: restored.footerNote,
            customerInstructions: restored.customerInstructions,
            warrantyNotes: restored.warrantyNotes,
            name: restored.name,
            scopeType: restored.scopeType,
            branchId: restored.branchId,
            changeSummary: restored.changeSummary,
            updatedAt: now,
            updatedBy: authUser.id,
          };
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;
          addAudit(draft, authUser, {
            branchId: series.branchId,
            action: 'BRANDING_VERSION_RESTORED',
            reason: `Restored branding "${restored.name}" from v${sourceVer.versionNumber} as new v${restored.versionNumber}`,
          });
          return { series, version: restored };
        });

        res.status(201).json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/report-templates
  app.post(
    '/api/workshop-setup/report-templates',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateReportTemplateSeriesSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid report template payload.', parsed.error.flatten());
        }
        const branchId = parsed.data.scopeType === 'TENANT' ? null : parsed.data.branchId ?? null;
        const serviceType = parsed.data.serviceType ? parsed.data.serviceType.trim().toUpperCase() : null;
        assertCanManageSetupScope(authUser, parsed.data.scopeType, branchId);

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          if (
            parsed.data.scopeType === 'BRANCH' &&
            !draft.branches.some((b) => b.id === branchId && b.tenantId === ctx.companyId)
          ) {
            throw new HttpError(404, 'BRANCH_NOT_FOUND', `Branch "${branchId}" not found.`);
          }
          const normalized = validateAndNormalizeReportTemplateContent(draft, parsed.data);
          const now = new Date().toISOString();
          const series: WorkshopReportTemplateSeries = {
            id: `rtser_${crypto.randomUUID().slice(0, 12)}`,
            tenantId: ctx.companyId,
            name: parsed.data.name,
            scopeType: parsed.data.scopeType,
            branchId,
            serviceType,
            status: 'ACTIVE',
            draft: {
              ...normalized,
              name: parsed.data.name,
              scopeType: parsed.data.scopeType,
              branchId,
              serviceType,
              updatedAt: now,
              updatedBy: authUser.id,
            },
            draftRevision: 1,
            activePublishedVersionId: null,
            versionIds: [],
            createdAt: now,
            createdBy: authUser.id,
            updatedAt: now,
            updatedBy: authUser.id,
          };
          draft.reportTemplateSeries = draft.reportTemplateSeries ?? [];
          draft.reportTemplateSeries.push(series);
          addAudit(draft, authUser, {
            branchId,
            action: 'REPORT_TEMPLATE_SERIES_CREATED',
            reason: `Created report template "${series.name}" (${series.scopeType}${branchId ? `:${branchId}` : ''}${serviceType ? `:${serviceType}` : ''})`,
          });
          return series;
        });

        res.status(201).json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // PUT /api/workshop-setup/report-templates/:id/draft
  app.put(
    '/api/workshop-setup/report-templates/:id/draft',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = SaveReportTemplateDraftSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid report template draft payload.', parsed.error.flatten());
        }

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.reportTemplateSeries ?? []).find(
            (s) => s.id === id && s.tenantId === ctx.companyId,
          );
          if (!series) throw new HttpError(404, 'NOT_FOUND', 'Report template series not found.');
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          if (series.draftRevision !== parsed.data.expectedDraftRevision) {
            throw new HttpError(
              409,
              'DRAFT_REVISION_CONFLICT',
              `Report template draft conflict (expected rev ${parsed.data.expectedDraftRevision}, current rev ${series.draftRevision}). Reload and retry.`,
              { expected: parsed.data.expectedDraftRevision, actual: series.draftRevision },
            );
          }
          const normalized = validateAndNormalizeReportTemplateContent(draft, parsed.data);
          const now = new Date().toISOString();
          series.name = parsed.data.name;
          series.serviceType = parsed.data.serviceType ? parsed.data.serviceType.trim().toUpperCase() : null;
          series.draft = {
            ...normalized,
            name: parsed.data.name,
            scopeType: series.scopeType,
            branchId: series.branchId,
            serviceType: series.serviceType,
            ...(parsed.data.changeSummary ? { changeSummary: parsed.data.changeSummary } : {}),
            updatedAt: now,
            updatedBy: authUser.id,
          };
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;
          return series;
        });

        res.json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/report-templates/:id/publish
  app.post(
    '/api/workshop-setup/report-templates/:id/publish',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = PublishReportTemplateSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid publish report template payload.', parsed.error.flatten());
        }

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.reportTemplateSeries ?? []).find(
            (s) => s.id === id && s.tenantId === ctx.companyId,
          );
          if (!series) throw new HttpError(404, 'NOT_FOUND', 'Report template series not found.');
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          if (series.draftRevision !== parsed.data.expectedDraftRevision) {
            throw new HttpError(
              409,
              'DRAFT_REVISION_CONFLICT',
              `Report template draft conflict (expected rev ${parsed.data.expectedDraftRevision}, current rev ${series.draftRevision}).`,
            );
          }
          if (!series.draft) {
            throw new HttpError(422, 'NO_DRAFT', 'No report template draft available to publish.');
          }
          const normalized = validateAndNormalizeReportTemplateContent(draft, series.draft);
          const now = new Date().toISOString();
          const versionNumber = series.versionIds.length + 1;
          const version: WorkshopReportTemplateVersion = {
            ...normalized,
            id: `rtver_${crypto.randomUUID().slice(0, 12)}`,
            seriesId: series.id,
            tenantId: ctx.companyId,
            name: series.draft.name,
            versionNumber,
            scopeType: series.scopeType,
            branchId: series.branchId,
            serviceType: series.serviceType,
            changeSummary:
              parsed.data.changeSummary ??
              series.draft.changeSummary ??
              `Published report template v${versionNumber}`,
            restoredFromVersionId: null,
            publishedAt: now,
            publishedBy: authUser.id,
            publishedByName: authUser.displayName,
          };
          draft.reportTemplateVersions = draft.reportTemplateVersions ?? [];
          draft.reportTemplateVersions.push(version);
          series.versionIds.push(version.id);
          series.activePublishedVersionId = version.id;
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;
          addAudit(draft, authUser, {
            branchId: series.branchId,
            action: 'REPORT_TEMPLATE_VERSION_PUBLISHED',
            reason: `Published report template "${version.name}" v${version.versionNumber} (${version.id})`,
          });
          return { series, version };
        });

        res.status(201).json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/workshop-setup/report-templates/:id/revert (restore previous version as a new immutable version)
  app.post(
    '/api/workshop-setup/report-templates/:id/revert',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = RevertReportTemplateSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid revert report template payload.', parsed.error.flatten());
        }

        const mutationRes = await store.mutate((draft) => {
          const ctx = getTenantCtx(req, draft);
          const series = (draft.reportTemplateSeries ?? []).find(
            (s) => s.id === id && s.tenantId === ctx.companyId,
          );
          if (!series) throw new HttpError(404, 'NOT_FOUND', 'Report template series not found.');
          assertCanManageSetupScope(authUser, series.scopeType, series.branchId);
          const sourceVer = (draft.reportTemplateVersions ?? []).find(
            (v) =>
              v.id === parsed.data.versionId &&
              v.seriesId === series.id &&
              v.tenantId === ctx.companyId,
          );
          if (!sourceVer) {
            throw new HttpError(404, 'VERSION_NOT_FOUND', 'Target report template version not found.');
          }
          const normalized = validateAndNormalizeReportTemplateContent(draft, sourceVer);
          const now = new Date().toISOString();
          const versionNumber = series.versionIds.length + 1;
          const restored: WorkshopReportTemplateVersion = {
            ...normalized,
            id: `rtver_${crypto.randomUUID().slice(0, 12)}`,
            seriesId: series.id,
            tenantId: ctx.companyId,
            name: sourceVer.name,
            versionNumber,
            scopeType: series.scopeType,
            branchId: series.branchId,
            serviceType: series.serviceType,
            changeSummary:
              parsed.data.changeSummary ?? `Restored from report template v${sourceVer.versionNumber}`,
            restoredFromVersionId: sourceVer.id,
            publishedAt: now,
            publishedBy: authUser.id,
            publishedByName: authUser.displayName,
          };
          draft.reportTemplateVersions = draft.reportTemplateVersions ?? [];
          draft.reportTemplateVersions.push(restored);
          series.versionIds.push(restored.id);
          series.activePublishedVersionId = restored.id;
          series.draft = {
            ...normalized,
            name: restored.name,
            scopeType: series.scopeType,
            branchId: series.branchId,
            serviceType: series.serviceType,
            changeSummary: restored.changeSummary,
            updatedAt: now,
            updatedBy: authUser.id,
          };
          series.draftRevision += 1;
          series.updatedAt = now;
          series.updatedBy = authUser.id;
          addAudit(draft, authUser, {
            branchId: series.branchId,
            action: 'REPORT_TEMPLATE_VERSION_RESTORED',
            reason: `Restored report template "${restored.name}" from v${sourceVer.versionNumber} as new v${restored.versionNumber}`,
          });
          return { series, version: restored };
        });

        res.status(201).json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/jobs/:id/passport/amendments (audited non-destructive amendment linked to original IssuedReportRecord)
  app.post(
    '/api/jobs/:id/passport/amendments',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = CreateReportAmendmentSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid report amendment payload.', parsed.error.flatten());
        }

        const mutationRes = await store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === id);
          if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job card not found.');
          const ctx = assertOwnedAndBranch(req, draft, job, 'Job card');
          const originalReport = (draft.issuedReports ?? []).find(
            (r) => r.jobId === job.id && r.tenantId === ctx.companyId,
          );
          if (!originalReport) {
            throw new HttpError(
              409,
              'NO_ISSUED_REPORT',
              'Amendments can only be attached to jobs with an immutable issued report snapshot.',
            );
          }

          const preAuditCount = draft.auditLogs.length;
          addAudit(draft, authUser, {
            branchId: job.branchId,
            action: 'REPORT_AMENDMENT_RECORDED',
            jobId: job.id,
            beforeStage: job.stage,
            afterStage: job.stage,
            reason: `Amended report ${originalReport.reportNumber} (${parsed.data.amendmentType}): ${parsed.data.summary} — Reason: ${parsed.data.reason}`,
          });
          const latestAudit = draft.auditLogs.length > preAuditCount ? draft.auditLogs[draft.auditLogs.length - 1] : null;

          const amendment = createReportAmendment(draft, {
            originalReport,
            amendmentType: parsed.data.amendmentType,
            summary: parsed.data.summary,
            reason: parsed.data.reason,
            actor: {
              id: authUser.id,
              displayName: authUser.displayName,
              role: authUser.role,
            },
            auditLogId: latestAudit?.id ?? null,
          });
          return amendment;
        });

        res.status(201).json(mutationRes.result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/runtime/probe (ADMIN or MANAGER; runs real BGE, Jimp, ZXing, Tesseract probes)
  app.post(
    '/api/runtime/probe',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const report = await runAllRuntimeProbes(config);
        res.json(report);
      } catch (err) {
        next(err);
      }
    },
  );

  // =========================================================================
  // Phase 8B.2: Company Provisioning, Branches, Invitations & Memberships
  // =========================================================================

  // POST /api/onboarding/companies (atomic, idempotent company provisioning with standard pack)
  app.post('/api/onboarding/companies', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = ProvisionCompanyRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Please review your workshop registration details.', parsed.error.flatten());
      }

      // If caller presents an active session token, attach the new company to that verified user
      let existingUserId: string | null = null;
      const rawToken = extractSessionToken(req);
      if (rawToken) {
        const session = sessions.getSession(rawToken);
        if (session) {
          const snap = store.getSnapshot();
          const u = snap.users.find((item) => item.id === session.userId && item.active);
          if (u) existingUserId = u.id;
        }
      }

      if (parsed.data.devIdentityConfirmed) {
        assertDevIdentityAllowed(config);
      }

      const idempotencyKey =
        (typeof req.get('idempotency-key') === 'string' && req.get('idempotency-key')?.trim()) ||
        parsed.data.idempotencyKey ||
        `prov-${parsed.data.slug}-${crypto.randomUUID()}`;

      const { result } = await store.mutate((draft) =>
        provisionCompanyInDraft(draft, {
          idempotencyKey,
          companyName: parsed.data.companyName,
          slug: parsed.data.slug,
          firstBranchName: parsed.data.firstBranchName,
          firstBranchCode: parsed.data.firstBranchCode,
          firstBranchCity: parsed.data.firstBranchCity,
          countryCode: parsed.data.countryCode,
          currencyCode: parsed.data.currencyCode,
          timezone: parsed.data.timezone,
          ownerName: parsed.data.ownerName,
          ownerEmail: parsed.data.ownerEmail,
          ownerUsername: parsed.data.ownerUsername,
          ownerPassword: parsed.data.ownerPassword,
          existingAuthenticatedUserId: existingUserId,
          devIdentityConfirmed: parsed.data.devIdentityConfirmed,
          isDemo: false,
        }),
      );

      // Issue a fresh session bound to the newly provisioned company on initial creation
      let sessionToken: string | undefined;
      let expiresAt: string | undefined;
      if (!result.idempotentReplay) {
        const issued = await sessions.createSession(result.ownerUser.id, {
          activeCompanyId: result.company.id,
          membershipId: result.membership.id,
          membershipVersion: result.membership.membershipVersion,
        });
        sessionToken = issued.token;
        expiresAt = issued.expiresAt;
        const cookieOpts = getSessionCookieOptions(req);
        res.cookie(SESSION_COOKIE_NAME, issued.token, {
          ...cookieOpts,
          expires: new Date(issued.expiresAt),
        });
      }

      res.status(result.idempotentReplay ? 200 : 201).json({
        ...result,
        ...(sessionToken ? { sessionToken, expiresAt } : {}),
        authStatus: getAuthProviderStatus(config),
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/invitations/accept (single-use expiring invitation acceptance bound to matching email)
  app.post('/api/invitations/accept', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = AcceptInvitationRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Please check your invitation acceptance details.', parsed.error.flatten());
      }
      if (parsed.data.devIdentityConfirmed) {
        assertDevIdentityAllowed(config);
      }

      let authenticatedUser: StoredUser | null = null;
      const rawToken = extractSessionToken(req);
      if (rawToken) {
        const session = sessions.getSession(rawToken);
        if (session) {
          const snap = store.getSnapshot();
          authenticatedUser = snap.users.find((u) => u.id === session.userId && u.active) ?? null;
        }
      }

      const { result } = await store.mutate((draft) =>
        acceptInvitationInDraft(draft, {
          token: parsed.data.token,
          authenticatedUser,
          email: parsed.data.email,
          displayName: parsed.data.displayName,
          username: parsed.data.username,
          password: parsed.data.password,
          devIdentityConfirmed: parsed.data.devIdentityConfirmed,
        }),
      );

      const { token, expiresAt } = await sessions.createSession(result.user.id, {
        activeCompanyId: result.membership.companyId,
        membershipId: result.membership.id,
        membershipVersion: result.membership.membershipVersion,
      });
      const cookieOpts = getSessionCookieOptions(req);
      res.cookie(SESSION_COOKIE_NAME, token, {
        ...cookieOpts,
        expires: new Date(expiresAt),
      });

      res.status(200).json({
        user: {
          ...toPublicUser(result.user),
          role: result.membership.role,
          roles: [...(result.membership.roles ?? [result.membership.role])],
          allowedBranchIds: [...result.membership.allowedBranchIds],
          tenantId: result.membership.companyId,
          ...(result.company ? { companyName: result.company.name } : {}),
          membershipVersion: result.membership.membershipVersion,
        },
        company: result.company,
        membership: result.membership,
        sessionToken: token,
        expiresAt,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/company/overview (ADMIN or MANAGER within own active company only)
  app.get(
    '/api/company/overview',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthenticatedRequest, res: Response) => {
      const snap = store.getSnapshot();
      const ctx = getTenantCtx(req, snap);
      res.json(buildCompanyOverview(snap, ctx.companyId, config));
    },
  );

  // GET /api/company/branches
  app.get('/api/company/branches', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const snap = store.getSnapshot();
    const ctx = getTenantCtx(req, snap);
    res.json({
      branches: snap.branches.filter((b) => b.tenantId === ctx.companyId),
    });
  });

  // POST /api/company/branches (company ADMIN only)
  app.post(
    '/api/company/branches',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateCompanyBranchRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid branch details.', parsed.error.flatten());
        }
        const ctx = getTenantCtx(req, store.getSnapshot());
        const { result } = await store.mutate((draft) =>
          createBranchForCompanyInDraft(draft, ctx.companyId, authUser, parsed.data),
        );
        res.status(201).json({ branch: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/company/memberships
  app.get(
    '/api/company/memberships',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthenticatedRequest, res: Response) => {
      const snap = store.getSnapshot();
      const ctx = getTenantCtx(req, snap);
      const overview = buildCompanyOverview(snap, ctx.companyId, config);
      res.json({ members: overview.members });
    },
  );

  // POST /api/company/invitations (ADMIN or MANAGER for assigned branches and non-ADMIN roles)
  app.post(
    '/api/company/invitations',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const parsed = CreateInvitationRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid invitation details.', parsed.error.flatten());
        }
        const ctx = getTenantCtx(req, store.getSnapshot());
        const { result } = await store.mutate((draft) =>
          createInvitationInDraft(draft, ctx.companyId, authUser, config, parsed.data),
        );
        res.status(201).json({
          invitation: result.invitation,
          emailSent: false,
          deliveryNotice:
            'No email was sent because email delivery is not configured in this environment. Share this one-time invitation token only for development or verified manual onboarding.',
          devInviteToken: result.devInviteToken,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/company/invitations/:id/revoke
  app.post(
    '/api/company/invitations/:id/revoke',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const ctx = getTenantCtx(req, store.getSnapshot());
        const { result } = await store.mutate((draft) =>
          revokeInvitationInDraft(draft, ctx.companyId, authUser, id),
        );
        res.json({ invitation: result });
      } catch (err) {
        next(err);
      }
    },
  );

  // PATCH /api/company/memberships/:id (company ADMIN only; increments version + revokes sessions)
  app.patch(
    '/api/company/memberships/:id',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = UpdateMembershipRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid membership update.', parsed.error.flatten());
        }
        const ctx = getTenantCtx(req, store.getSnapshot());
        const { result } = await store.mutate((draft) =>
          updateMembershipInDraft(draft, ctx.companyId, authUser, id, parsed.data),
        );
        const revokedSessions = await revokeMemberSessions(sessions, result.userId, ctx.companyId);
        res.json({ membership: result.membership, revokedSessions });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/company/memberships/:id/status (activate / suspend / deactivate + immediate revocation)
  app.post(
    '/api/company/memberships/:id/status',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = UpdateMembershipStatusRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid membership status update.', parsed.error.flatten());
        }
        const ctx = getTenantCtx(req, store.getSnapshot());
        const { result } = await store.mutate((draft) =>
          setMembershipStatusInDraft(draft, ctx.companyId, authUser, id, parsed.data),
        );
        const revokedSessions = await revokeMemberSessions(sessions, result.userId, ctx.companyId);
        res.json({ membership: result.membership, revokedSessions });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/company/memberships/:id/transfer (audited branch transfer + session revocation)
  app.post(
    '/api/company/memberships/:id/transfer',
    requireAuth,
    requireRoles('ADMIN'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const authUser = req.authUser!;
        const id = getParamId(req);
        const parsed = TransferMembershipBranchesRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid branch transfer request.', parsed.error.flatten());
        }
        const ctx = getTenantCtx(req, store.getSnapshot());
        const { result } = await store.mutate((draft) =>
          transferMembershipBranchesInDraft(draft, ctx.companyId, authUser, id, parsed.data),
        );
        const revokedSessions = await revokeMemberSessions(sessions, result.userId, ctx.companyId);
        res.json({
          membership: result.membership,
          transferLog: result.transferLog,
          revokedSessions,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/company/transfer-logs
  app.get(
    '/api/company/transfer-logs',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthenticatedRequest, res: Response) => {
      const snap = store.getSnapshot();
      const ctx = getTenantCtx(req, snap);
      const logs = (snap.branchTransferLogs ?? [])
        .filter((t) => t.companyId === ctx.companyId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      res.json({ transferLogs: logs });
    },
  );

  // Catch-all for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      code: 'NOT_FOUND',
      message: 'API endpoint not found',
      details: null,
    });
  });

  // Structured JSON error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({
        code: err.code,
        message: err.message,
        details: err.details,
      });
      return;
    }
    if (err instanceof RevisionConflictError) {
      res.status(409).json({
        code: 'REVISION_CONFLICT',
        message: err.message,
        details: { expected: err.expected, actual: err.actual },
      });
      return;
    }
    if (err instanceof StoreCorruptedError) {
      res.status(503).json({
        code: 'STORE_CORRUPTED',
        message: err.message,
        details: { details: err.details },
      });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[Z Auto API Error]', err);
    res.status(500).json({
      code: 'INTERNAL_ERROR',
      message,
      details: null,
    });
  });

  return { app, config, store, sessions, knowledge };
}
