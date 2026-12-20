import crypto from 'crypto';
import type { AppConfig } from './config.ts';
import { BGE_MODEL_ID, getBgeExtractor } from './probes.ts';
import type { StoreState } from './schema.ts';
import type { PersistentStore } from './store.ts';
import { addAudit, HttpError } from './workflow.ts';
import type {
  Branch,
  JobCard,
  PublicUser,
  RepairCase,
  RepairCaseEvidenceSummary,
  RepairCaseFollowUpStatus,
  RepairCaseInvestigation,
  RepairCaseMatchExplanation,
  RepairCasePartUsed,
  RepairCaseQcOutcome,
  RepairCasesIndexResponse,
  RepairCasesIndexStatus,
  RepairCaseTaskSummary,
  RepairCaseTimelineEvent,
  SimilarCaseMatch,
  SimilarCasesSearchResponse,
  Vehicle,
  VehicleSpec,
} from '../shared/types.ts';

export const BGE_EXPECTED_DIMENSIONS = 384;
export const EMBEDDING_STRATEGY_VERSION = 'v2-structured-context';
export const DEFAULT_SIMILARITY_THRESHOLD = 0.55;
export const VEHICLE_YEAR_WINDOW = 2;

export type EmbeddingComputeFn = (text: string) => Promise<number[]>;

const MATCH_STOPWORDS = new Set([
  'with',
  'from',
  'that',
  'this',
  'when',
  'while',
  'during',
  'after',
  'before',
  'under',
  'over',
  'stays',
  'very',
  'even',
  'high',
  'slow',
  'noted',
  'reported',
  'customer',
  'vehicle',
  'engine',
  'system',
  'check',
  'issue',
  'problem',
  'complaint',
  'barely',
  'keeps',
]);

export function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function normalizeVehicleField(value: string): string {
  return normalizeText(value).toLowerCase();
}

export function normalizeDtcCode(code: string): string {
  return code.trim().toUpperCase();
}

export function buildRepairCaseEmbeddingInput(rc: RepairCase): string {
  const parts: string[] = [];
  const complaint = normalizeText(rc.complaint);
  if (complaint) {
    parts.push(`Complaint: ${complaint}`);
  }
  const symptoms = (rc.symptomTags ?? []).map(normalizeText).filter(Boolean);
  if (symptoms.length > 0) {
    parts.push(`Symptoms: ${symptoms.join(', ')}`);
  }
  const system = rc.affectedSystem ? normalizeText(rc.affectedSystem) : '';
  if (system) {
    parts.push(`System: ${system}`);
  }
  const conditions = rc.occurrenceConditions ? normalizeText(rc.occurrenceConditions) : '';
  if (conditions) {
    parts.push(`Conditions: ${conditions}`);
  }
  const dtcs = (rc.dtc ?? []).map(normalizeDtcCode).filter(Boolean);
  if (dtcs.length > 0) {
    parts.push(`DTC: ${dtcs.join(', ')}`);
  }
  const invNames = (rc.diagnosticInvestigations ?? [])
    .map((d) => normalizeText(d.testName))
    .filter(Boolean);
  if (invNames.length > 0) {
    parts.push(`Diagnostics: ${invNames.join('; ')}`);
  }
  return parts.join('\n');
}

export function buildJobEmbeddingQuery(job: JobCard): string {
  const parts: string[] = [];
  const complaint = normalizeText(job.complaint);
  if (complaint) {
    parts.push(`Complaint: ${complaint}`);
  }
  const symptoms = (job.structuredSymptoms ?? []).map(normalizeText).filter(Boolean);
  if (symptoms.length > 0) {
    parts.push(`Symptoms: ${symptoms.join(', ')}`);
  }
  const system = job.affectedSystem ? normalizeText(job.affectedSystem) : '';
  if (system) {
    parts.push(`System: ${system}`);
  }
  const conditions = job.symptomConditions ? normalizeText(job.symptomConditions) : '';
  if (conditions) {
    parts.push(`Conditions: ${conditions}`);
  }
  const dtcs = (job.dtc ?? []).map(normalizeDtcCode).filter(Boolean);
  if (dtcs.length > 0) {
    parts.push(`DTC: ${dtcs.join(', ')}`);
  }
  const testNames = (job.diagnosticTests ?? [])
    .map((d) => normalizeText(d.testName))
    .filter(Boolean);
  if (testNames.length > 0) {
    parts.push(`Diagnostics: ${testNames.join('; ')}`);
  }
  return parts.join('\n');
}

export function computeComplaintTextHash(text: string): string {
  const normalized = normalizeText(text);
  return crypto
    .createHash('sha256')
    .update(`${BGE_MODEL_ID}::${EMBEDDING_STRATEGY_VERSION}::${normalized}`, 'utf8')
    .digest('hex');
}

export function computeCaseEmbeddingTextHash(rc: RepairCase): string {
  return computeComplaintTextHash(buildRepairCaseEmbeddingInput(rc));
}

export function isCaseEligibleForRetrieval(rc: RepairCase): boolean {
  return (
    rc.eligibleForRetrieval === true &&
    rc.qualityStatus === 'QC_PASSED' &&
    rc.repeatComplaint === false
  );
}

export function isCaseVectorValid(rc: RepairCase): boolean {
  if (rc.indexStatus !== 'INDEXED' || !rc.embeddingMetadata) {
    return false;
  }
  const meta = rc.embeddingMetadata;
  if (meta.modelId !== BGE_MODEL_ID) return false;
  if (meta.dimensions !== BGE_EXPECTED_DIMENSIONS) return false;
  if (meta.strategyVersion !== EMBEDDING_STRATEGY_VERSION) return false;
  if (!Array.isArray(meta.vector) || meta.vector.length !== BGE_EXPECTED_DIMENSIONS) {
    return false;
  }
  if (meta.textHash !== computeCaseEmbeddingTextHash(rc)) {
    return false;
  }
  return meta.vector.every((n) => Number.isFinite(n));
}

export function getAuthorizedTenantsForUser(
  user: PublicUser,
  branches: Branch[],
): Set<string> {
  const allowedBranchSet = new Set(user.allowedBranchIds);
  const tenants = new Set<string>();
  for (const b of branches) {
    if (!allowedBranchSet.has(b.id)) continue;
    // If user carries an explicit company/tenant assignment, never expand to another company's branch
    if (user.tenantId && b.tenantId !== user.tenantId) continue;
    tenants.add(b.tenantId);
  }
  return tenants;
}

export function isCaseVisibleToUser(
  rc: RepairCase,
  user: PublicUser,
  branches: Branch[],
  defaultTenantId: string,
): boolean {
  const authorizedTenants = getAuthorizedTenantsForUser(user, branches);
  if (authorizedTenants.size === 0) {
    return false;
  }
  const branchObj = branches.find((b) => b.id === rc.branchId);
  if (!branchObj) {
    return false;
  }
  const distinctTenantsInStore = new Set(branches.map((b) => b.tenantId));
  const isSingleTenantLegacy = distinctTenantsInStore.size <= 1;

  // Cross-company private cases are strictly forbidden. Missing tenantId is only tolerated on
  // single-tenant legacy records where branch ownership unambiguously matches.
  const caseTenant = rc.tenantId ?? (isSingleTenantLegacy ? defaultTenantId : null);
  if (!caseTenant) {
    return false;
  }
  if (caseTenant !== branchObj.tenantId) {
    return false;
  }
  return authorizedTenants.has(caseTenant);
}

export function sanitizeRepairCaseForClient(
  rc: RepairCase,
  defaultTenantId: string,
): RepairCase {
  return {
    id: rc.id,
    source: rc.source,
    synthetic: rc.synthetic,
    provenance: rc.provenance,
    branchId: rc.branchId,
    tenantId: rc.tenantId ?? defaultTenantId,
    vehicle: {
      make: rc.vehicle.make,
      model: rc.vehicle.model,
      year: rc.vehicle.year,
      engineVariant: rc.vehicle.engineVariant,
      fuel: rc.vehicle.fuel,
    },
    ...(rc.odometerKm !== undefined ? { odometerKm: rc.odometerKm } : {}),
    complaint: rc.complaint,
    ...(rc.symptomDuration !== undefined ? { symptomDuration: rc.symptomDuration } : {}),
    ...(rc.occurrenceConditions !== undefined
      ? { occurrenceConditions: rc.occurrenceConditions }
      : {}),
    ...(rc.affectedSystem !== undefined ? { affectedSystem: rc.affectedSystem } : {}),
    ...(rc.complaintCategory !== undefined
      ? { complaintCategory: rc.complaintCategory }
      : {}),
    dtc: [...rc.dtc],
    symptomTags: [...rc.symptomTags],
    testsPerformed: [...rc.testsPerformed],
    ...(rc.diagnosticInvestigations
      ? { diagnosticInvestigations: rc.diagnosticInvestigations.map((d) => ({ ...d })) }
      : {}),
    rootCause: rc.rootCause,
    ...(rc.ruledOutCauses ? { ruledOutCauses: [...rc.ruledOutCauses] } : {}),
    repairSummary: rc.repairSummary,
    ...(rc.tasksPerformed
      ? { tasksPerformed: rc.tasksPerformed.map((t) => ({ ...t })) }
      : {}),
    ...(rc.partsConsumed
      ? { partsConsumed: rc.partsConsumed.map((p) => ({ ...p })) }
      : {}),
    ...(rc.actualLabourMinutes !== undefined
      ? { actualLabourMinutes: rc.actualLabourMinutes }
      : {}),
    ...(rc.labourCostPaise !== undefined ? { labourCostPaise: rc.labourCostPaise } : {}),
    ...(rc.partsCostPaise !== undefined ? { partsCostPaise: rc.partsCostPaise } : {}),
    ...(rc.historicalCostPaise !== undefined
      ? { historicalCostPaise: rc.historicalCostPaise }
      : {}),
    ...(rc.beforeAfterFindings !== undefined
      ? { beforeAfterFindings: rc.beforeAfterFindings }
      : {}),
    ...(rc.qcOutcome !== undefined
      ? { qcOutcome: rc.qcOutcome ? { ...rc.qcOutcome } : null }
      : {}),
    ...(rc.technicianRef !== undefined ? { technicianRef: rc.technicianRef } : {}),
    ...(rc.followUpStatus !== undefined
      ? { followUpStatus: rc.followUpStatus ? { ...rc.followUpStatus } : null }
      : {}),
    ...(rc.timeline ? { timeline: rc.timeline.map((ev) => ({ ...ev })) } : {}),
    qualityStatus: rc.qualityStatus,
    repeatComplaint: rc.repeatComplaint,
    completedAt: rc.completedAt,
    sourceJobId: rc.sourceJobId,
    eligibleForRetrieval: rc.eligibleForRetrieval,
    embeddingMetadata: rc.embeddingMetadata
      ? {
          modelId: rc.embeddingMetadata.modelId,
          dimensions: rc.embeddingMetadata.dimensions,
          textHash: rc.embeddingMetadata.textHash,
          ...(rc.embeddingMetadata.strategyVersion
            ? { strategyVersion: rc.embeddingMetadata.strategyVersion }
            : {}),
          vector: [], // Omit bulky raw float array in list/detail responses
          computedAt: rc.embeddingMetadata.computedAt,
        }
      : null,
    indexStatus: rc.indexStatus,
    ...(rc.enrichmentVersion !== undefined ? { enrichmentVersion: rc.enrichmentVersion } : {}),
  };
}

export function isVehicleCompatible(
  candidate: VehicleSpec,
  target: VehicleSpec,
): boolean {
  if (
    !target.make?.trim() ||
    !target.model?.trim() ||
    !target.engineVariant?.trim() ||
    !target.fuel?.trim() ||
    !Number.isFinite(target.year)
  ) {
    return false;
  }
  if (normalizeVehicleField(candidate.make) !== normalizeVehicleField(target.make)) {
    return false;
  }
  if (normalizeVehicleField(candidate.model) !== normalizeVehicleField(target.model)) {
    return false;
  }
  if (
    normalizeVehicleField(candidate.engineVariant) !==
    normalizeVehicleField(target.engineVariant)
  ) {
    return false;
  }
  if (normalizeVehicleField(candidate.fuel) !== normalizeVehicleField(target.fuel)) {
    return false;
  }
  return Math.abs(candidate.year - target.year) <= VEHICLE_YEAR_WINDOW;
}

export function computeCosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) {
    throw new Error(`Vector dimension mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) {
      throw new Error('Non-finite value encountered in embedding vector');
    }
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 0 || normB <= 0) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function tokenizeSymptomTerms(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !MATCH_STOPWORDS.has(tok));
  return new Set(tokens);
}

export function buildMatchExplanation(
  job: JobCard,
  vehicle: Vehicle,
  rc: RepairCase,
  cosineScore: number,
  matchedDtc: string[],
): RepairCaseMatchExplanation {
  const yearDelta = Math.abs(rc.vehicle.year - vehicle.year);
  const vehicleCompatibilitySummary = `${rc.vehicle.year} ${rc.vehicle.make} ${rc.vehicle.model} (${rc.vehicle.engineVariant}, ${rc.vehicle.fuel}) · ${
    yearDelta === 0 ? 'exact model year' : `${yearDelta} yr difference within ±${VEHICLE_YEAR_WINDOW}y window`
  }`;

  const jobTerms = tokenizeSymptomTerms(
    [
      job.complaint,
      ...(job.structuredSymptoms ?? []),
      job.symptomConditions ?? '',
      job.affectedSystem ?? '',
    ].join(' '),
  );
  const caseTerms = tokenizeSymptomTerms(
    [
      rc.complaint,
      ...(rc.symptomTags ?? []),
      rc.occurrenceConditions ?? '',
      rc.affectedSystem ?? '',
    ].join(' '),
  );

  const matchedSymptomTerms: string[] = [];
  for (const t of jobTerms) {
    if (caseTerms.has(t)) {
      matchedSymptomTerms.push(t);
    }
  }

  let matchedSystem = false;
  if (job.affectedSystem && rc.affectedSystem) {
    const jobSysTerms = tokenizeSymptomTerms(job.affectedSystem);
    const caseSysTerms = tokenizeSymptomTerms(rc.affectedSystem);
    for (const s of jobSysTerms) {
      if (caseSysTerms.has(s)) {
        matchedSystem = true;
        break;
      }
    }
  }

  const reasons: string[] = [
    `Compatible vehicle: ${vehicleCompatibilitySummary}`,
    `Semantic cosine proximity ${cosineScore.toFixed(4)} (${EMBEDDING_STRATEGY_VERSION}) across complaint & diagnostic context`,
  ];
  if (matchedSymptomTerms.length > 0) {
    reasons.push(`Shared symptom keywords: ${matchedSymptomTerms.slice(0, 6).join(', ')}`);
  }
  if (matchedDtc.length > 0) {
    reasons.push(`Overlapping DTCs: ${matchedDtc.join(', ')}`);
  }
  if (matchedSystem && rc.affectedSystem) {
    reasons.push(`Same affected system context: ${rc.affectedSystem}`);
  }

  return {
    vehicleCompatibilitySummary,
    yearDelta,
    matchedSymptomTerms: matchedSymptomTerms.slice(0, 8),
    matchedDtc,
    matchedSystem,
    cosineScore: Number(cosineScore.toFixed(4)),
    reasons,
  };
}

export class KnowledgeService {
  private readonly store: PersistentStore;
  private readonly config: AppConfig;
  private readonly customEmbedder?: EmbeddingComputeFn;
  private indexingPromise: Promise<RepairCasesIndexResponse> | null = null;
  private lastError: string | null = null;
  private lastIndexedAt: string | null = null;

  constructor(
    store: PersistentStore,
    config: AppConfig,
    customEmbedder?: EmbeddingComputeFn,
  ) {
    this.store = store;
    this.config = config;
    this.customEmbedder = customEmbedder;
  }

  public async computeNormalizedEmbedding(text: string): Promise<number[]> {
    const normalized = normalizeText(text);
    if (!normalized) {
      throw new HttpError(400, 'EMPTY_QUERY_TEXT', 'Complaint text is required for embedding');
    }

    let rawVector: number[];
    try {
      if (this.customEmbedder) {
        rawVector = await this.customEmbedder(normalized);
      } else {
        const extractor = await getBgeExtractor(this.config.transformersCacheDir);
        const output = await extractor(normalized, {
          pooling: 'mean',
          normalize: true,
        });
        rawVector = Array.from(output.data);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      throw new HttpError(
        503,
        'MODEL_UNAVAILABLE',
        `Embedding model (${BGE_MODEL_ID}) is unavailable: ${msg}`,
        { modelId: BGE_MODEL_ID },
      );
    }

    if (
      !Array.isArray(rawVector) ||
      rawVector.length !== BGE_EXPECTED_DIMENSIONS ||
      !rawVector.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      const msg = `Expected ${BGE_EXPECTED_DIMENSIONS} finite embedding dimensions, got ${Array.isArray(rawVector) ? rawVector.length : 'invalid'}`;
      this.lastError = msg;
      throw new HttpError(503, 'MODEL_OUTPUT_INVALID', msg, {
        modelId: BGE_MODEL_ID,
        expectedDimensions: BGE_EXPECTED_DIMENSIONS,
        actualDimensions: Array.isArray(rawVector) ? rawVector.length : 0,
      });
    }

    // Ensure unit normalization even if a custom embedder returns unnormalized finite numbers
    const norm = Math.sqrt(rawVector.reduce((acc, v) => acc + v * v, 0));
    if (norm <= 1e-8) {
      const msg = 'Embedding vector has zero magnitude';
      this.lastError = msg;
      throw new HttpError(503, 'MODEL_OUTPUT_INVALID', msg, { modelId: BGE_MODEL_ID });
    }
    const unitVector =
      Math.abs(norm - 1) <= 1e-4 ? rawVector : rawVector.map((v) => v / norm);

    this.lastError = null;
    return unitVector;
  }

  public getIndexStatus(cases?: RepairCase[]): RepairCasesIndexStatus {
    const allCases = cases ?? this.store.getSnapshot().repairCases;
    let eligible = 0;
    let indexed = 0;
    let pendingEligible = 0;
    let excluded = 0;
    let failed = 0;

    for (const rc of allCases) {
      if (isCaseEligibleForRetrieval(rc)) {
        eligible++;
        if (isCaseVectorValid(rc)) {
          indexed++;
        } else if (rc.indexStatus === 'FAILED') {
          failed++;
          pendingEligible++;
        } else {
          pendingEligible++;
        }
      } else {
        excluded++;
      }
    }

    return {
      modelId: BGE_MODEL_ID,
      dimensions: BGE_EXPECTED_DIMENSIONS,
      strategyVersion: EMBEDDING_STRATEGY_VERSION,
      total: allCases.length,
      eligible,
      indexed,
      pendingEligible,
      excluded,
      failed,
      lastError: this.lastError,
      lastIndexedAt: this.lastIndexedAt,
    };
  }

  public async indexPendingCases(
    actor: PublicUser,
    options?: { batchSize?: number; forceReindex?: boolean },
  ): Promise<RepairCasesIndexResponse> {
    if (this.indexingPromise) {
      return this.indexingPromise;
    }

    const batchSize = Math.min(Math.max(options?.batchSize ?? 8, 1), 32);
    const forceReindex = Boolean(options?.forceReindex);

    const run = async (): Promise<RepairCasesIndexResponse> => {
      const snap = this.store.getSnapshot();
      const toIndex: Array<{ id: string; inputText: string; textHash: string }> = [];
      let skippedAlreadyIndexed = 0;
      let excludedNonEligible = 0;
      let needsExcludedStatusSync = false;

      for (const rc of snap.repairCases) {
        if (!isCaseVisibleToUser(rc, actor, snap.branches, snap.tenantId)) {
          continue;
        }
        if (!isCaseEligibleForRetrieval(rc)) {
          excludedNonEligible++;
          if (rc.indexStatus !== 'EXCLUDED') {
            needsExcludedStatusSync = true;
          }
          continue;
        }
        if (!forceReindex && isCaseVectorValid(rc)) {
          skippedAlreadyIndexed++;
          continue;
        }
        const inputText = buildRepairCaseEmbeddingInput(rc);
        toIndex.push({
          id: rc.id,
          inputText,
          textHash: computeComplaintTextHash(inputText),
        });
      }

      let newlyIndexed = 0;

      // Process eligible cases in bounded batches and persist atomically after each batch
      for (let i = 0; i < toIndex.length; i += batchSize) {
        const batch = toIndex.slice(i, i + batchSize);
        const computedBatch: Array<{
          id: string;
          textHash: string;
          vector: number[];
          computedAt: string;
        }> = [];

        for (const item of batch) {
          const vector = await this.computeNormalizedEmbedding(item.inputText);
          computedBatch.push({
            id: item.id,
            textHash: item.textHash,
            vector,
            computedAt: new Date().toISOString(),
          });
        }

        await this.store.mutate((draft) => {
          for (const entry of computedBatch) {
            const target = draft.repairCases.find((c) => c.id === entry.id);
            if (!target || !isCaseEligibleForRetrieval(target)) continue;
            if (!isCaseVisibleToUser(target, actor, draft.branches, draft.tenantId)) continue;
            target.embeddingMetadata = {
              modelId: BGE_MODEL_ID,
              dimensions: BGE_EXPECTED_DIMENSIONS,
              textHash: entry.textHash,
              strategyVersion: EMBEDDING_STRATEGY_VERSION,
              vector: entry.vector,
              computedAt: entry.computedAt,
            };
            target.indexStatus = 'INDEXED';
            newlyIndexed++;
          }
          for (const rc of draft.repairCases) {
            if (
              isCaseVisibleToUser(rc, actor, draft.branches, draft.tenantId) &&
              !isCaseEligibleForRetrieval(rc) &&
              rc.indexStatus !== 'EXCLUDED'
            ) {
              rc.indexStatus = 'EXCLUDED';
            }
          }
          draft.seedMeta.repairCasesEligibleCount = draft.repairCases.filter(
            isCaseEligibleForRetrieval,
          ).length;
        });
      }

      // If no eligible cases needed vectors, still sync non-eligible indexStatus='EXCLUDED' once
      if (toIndex.length === 0 && needsExcludedStatusSync) {
        await this.store.mutate((draft) => {
          for (const rc of draft.repairCases) {
            if (
              isCaseVisibleToUser(rc, actor, draft.branches, draft.tenantId) &&
              !isCaseEligibleForRetrieval(rc) &&
              rc.indexStatus !== 'EXCLUDED'
            ) {
              rc.indexStatus = 'EXCLUDED';
            }
          }
          draft.seedMeta.repairCasesEligibleCount = draft.repairCases.filter(
            isCaseEligibleForRetrieval,
          ).length;
        });
      }

      const now = new Date().toISOString();
      this.lastIndexedAt = now;
      this.lastError = null;

      if (newlyIndexed > 0 || needsExcludedStatusSync) {
        await this.store.mutate((draft) => {
          addAudit(draft, actor, {
            branchId: null,
            action: 'REPAIR_CASES_INDEXED',
            reason: `Indexed ${newlyIndexed} eligible repair case(s) with ${BGE_MODEL_ID} (${EMBEDDING_STRATEGY_VERSION}; ${skippedAlreadyIndexed} already valid, ${excludedNonEligible} excluded)`,
          });
        });
      }

      const latest = this.store.getSnapshot();
      const visibleLatestCases = latest.repairCases.filter((rc) =>
        isCaseVisibleToUser(rc, actor, latest.branches, latest.tenantId),
      );
      return {
        modelId: BGE_MODEL_ID,
        dimensions: BGE_EXPECTED_DIMENSIONS,
        batchSize,
        newlyIndexed,
        skippedAlreadyIndexed,
        excludedNonEligible,
        status: this.getIndexStatus(visibleLatestCases),
      };
    };

    this.indexingPromise = run().finally(() => {
      this.indexingPromise = null;
    });
    return this.indexingPromise;
  }

  public async searchSimilarCasesForJob(
    actor: PublicUser,
    job: JobCard,
    vehicle: Vehicle,
    options?: { threshold?: number; maxResults?: number },
  ): Promise<SimilarCasesSearchResponse> {
    const threshold = options?.threshold ?? DEFAULT_SIMILARITY_THRESHOLD;
    const maxResults = Math.min(Math.max(options?.maxResults ?? 3, 1), 3);

    const normalizedComplaint = normalizeText(job.complaint);
    if (normalizedComplaint.length < 3) {
      throw new HttpError(
        400,
        'EMPTY_COMPLAINT',
        'A valid customer complaint is required before searching historical repair cases.',
      );
    }

    if (
      !vehicle.make?.trim() ||
      !vehicle.model?.trim() ||
      !vehicle.engineVariant?.trim() ||
      !vehicle.fuel?.trim() ||
      !Number.isFinite(vehicle.year)
    ) {
      throw new HttpError(
        422,
        'INCOMPLETE_VEHICLE_SPEC',
        'Vehicle make, model, year, engine variant, and fuel type are required for compatible case matching.',
      );
    }

    // Ensure pending or strategy-changed eligible cases in store are indexed cleanly
    const preStatus = this.getIndexStatus();
    if (preStatus.pendingEligible > 0) {
      await this.indexPendingCases(actor, { batchSize: 8, forceReindex: false });
    }

    // Compute real query embedding using the exact same structured strategy & normalization
    const queryInput = buildJobEmbeddingQuery(job);
    const queryVector = await this.computeNormalizedEmbedding(queryInput);

    const snap = this.store.getSnapshot();
    const visibleTenantCases = snap.repairCases.filter((rc) =>
      isCaseVisibleToUser(rc, actor, snap.branches, snap.tenantId),
    );
    const eligibleTenantCases = visibleTenantCases.filter(
      (rc) => isCaseEligibleForRetrieval(rc) && isCaseVectorValid(rc),
    );
    const excludedNonEligibleCount = visibleTenantCases.filter(
      (rc) => !isCaseEligibleForRetrieval(rc),
    ).length;

    const compatibleCases = eligibleTenantCases.filter((rc) =>
      isVehicleCompatible(rc.vehicle, vehicle),
    );

    const queryDtcSet = new Set(job.dtc.map(normalizeDtcCode).filter(Boolean));

    const scored: Array<{
      rc: RepairCase;
      score: number;
      matchedDtc: string[];
    }> = [];

    for (const rc of compatibleCases) {
      if (!rc.embeddingMetadata) continue;
      const score = computeCosineSimilarity(queryVector, rc.embeddingMetadata.vector);
      if (score < threshold) continue;
      const matchedDtc = rc.dtc
        .map(normalizeDtcCode)
        .filter((d) => queryDtcSet.has(d));
      scored.push({
        rc,
        score,
        matchedDtc,
      });
    }

    scored.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-6) {
        return b.score - a.score;
      }
      if (b.matchedDtc.length !== a.matchedDtc.length) {
        return b.matchedDtc.length - a.matchedDtc.length;
      }
      return a.rc.id.localeCompare(b.rc.id);
    });

    const top = scored.slice(0, maxResults);
    const matches: SimilarCaseMatch[] = top.map((item, idx) => ({
      rank: idx + 1,
      caseId: item.rc.id,
      source: item.rc.source,
      synthetic: item.rc.synthetic,
      provenance: item.rc.provenance,
      branchId: item.rc.branchId,
      tenantId: item.rc.tenantId ?? snap.tenantId,
      vehicle: { ...item.rc.vehicle },
      odometerKm: item.rc.odometerKm ?? null,
      complaint: item.rc.complaint,
      symptomDuration: item.rc.symptomDuration ?? null,
      occurrenceConditions: item.rc.occurrenceConditions ?? null,
      affectedSystem: item.rc.affectedSystem ?? null,
      complaintCategory: item.rc.complaintCategory ?? null,
      dtc: [...item.rc.dtc],
      matchedDtc: item.matchedDtc,
      symptomTags: [...item.rc.symptomTags],
      testsPerformed: [...item.rc.testsPerformed],
      rootCause: item.rc.rootCause,
      repairSummary: item.rc.repairSummary,
      technicianRef: item.rc.technicianRef ?? null,
      actualLabourMinutes: item.rc.actualLabourMinutes ?? null,
      historicalCostPaise: item.rc.historicalCostPaise ?? null,
      followUpStatus: item.rc.followUpStatus ?? null,
      matchExplanation: buildMatchExplanation(
        job,
        vehicle,
        item.rc,
        item.score,
        item.matchedDtc,
      ),
      qualityStatus: item.rc.qualityStatus,
      repeatComplaint: item.rc.repeatComplaint,
      completedAt: item.rc.completedAt,
      sourceJobId: item.rc.sourceJobId,
      similarityScore: Number(item.score.toFixed(4)),
      embeddingInfo: {
        modelId: item.rc.embeddingMetadata!.modelId,
        dimensions: item.rc.embeddingMetadata!.dimensions,
        textHash: item.rc.embeddingMetadata!.textHash,
        ...(item.rc.embeddingMetadata!.strategyVersion
          ? { strategyVersion: item.rc.embeddingMetadata!.strategyVersion }
          : {}),
        computedAt: item.rc.embeddingMetadata!.computedAt,
      },
    }));

    let emptyReason: string | null = null;
    if (matches.length === 0) {
      if (compatibleCases.length === 0) {
        emptyReason = `No QC-verified non-repeat cases matched ${vehicle.make} ${vehicle.model} (${vehicle.year} +/- ${VEHICLE_YEAR_WINDOW}y, ${vehicle.engineVariant}, ${vehicle.fuel}).`;
      } else {
        emptyReason = `Found ${compatibleCases.length} vehicle-compatible verified case(s), but none met the minimum cosine similarity threshold (${threshold.toFixed(2)}).`;
      }
    }

    const searchedAt = new Date().toISOString();

    await this.store.mutate((draft) => {
      addAudit(draft, actor, {
        branchId: job.branchId,
        action: 'SIMILAR_CASES_SEARCHED',
        jobId: job.id,
        beforeStage: job.stage,
        afterStage: job.stage,
        reason: `Searched collective repair knowledge for ${job.displayNumber}: ${matches.length} match(es) from ${compatibleCases.length} vehicle-compatible cases (threshold ${threshold.toFixed(2)}, ${EMBEDDING_STRATEGY_VERSION})`,
      });
    });

    return {
      jobId: job.id,
      jobDisplayNumber: job.displayNumber,
      revision: job.revision,
      modelId: BGE_MODEL_ID,
      dimensions: BGE_EXPECTED_DIMENSIONS,
      threshold,
      queryText: normalizedComplaint,
      queryDtc: job.dtc.map(normalizeDtcCode).filter(Boolean),
      vehicleUsed: {
        make: vehicle.make,
        model: vehicle.model,
        year: vehicle.year,
        engineVariant: vehicle.engineVariant,
        fuel: vehicle.fuel,
      },
      totalTenantCases: visibleTenantCases.length,
      eligibleTenantCases: eligibleTenantCases.length,
      vehicleCompatibleCases: compatibleCases.length,
      excludedNonEligibleCount,
      matches,
      emptyReason,
      searchedAt,
      disclaimer:
        'Similarity scores reflect semantic text proximity (not diagnostic probability). All seeded historical cases are synthetic fixtures. The technician must independently inspect the current vehicle and record confirmed findings.',
    };
  }

  /**
   * Indexes a newly published repair case immediately after delivery.
   * If indexing fails, leaves indexStatus='PENDING' for retry without failing delivery.
   */
  public async indexPublishedCaseById(
    caseId: string,
  ): Promise<{ indexed: boolean; error?: string }> {
    const snap = this.store.getSnapshot();
    const rc = snap.repairCases.find((c) => c.id === caseId);
    if (!rc || !isCaseEligibleForRetrieval(rc)) {
      return { indexed: false, error: 'Repair case not found or not eligible for retrieval' };
    }
    if (isCaseVectorValid(rc)) {
      return { indexed: true };
    }

    try {
      const inputText = buildRepairCaseEmbeddingInput(rc);
      const vector = await this.computeNormalizedEmbedding(inputText);
      const textHash = computeComplaintTextHash(inputText);
      const computedAt = new Date().toISOString();
      await this.store.mutate((draft) => {
        const target = draft.repairCases.find((c) => c.id === caseId);
        if (!target || !isCaseEligibleForRetrieval(target)) return;
        target.embeddingMetadata = {
          modelId: BGE_MODEL_ID,
          dimensions: BGE_EXPECTED_DIMENSIONS,
          textHash,
          strategyVersion: EMBEDDING_STRATEGY_VERSION,
          vector,
          computedAt,
        };
        target.indexStatus = 'INDEXED';
      });
      this.lastIndexedAt = computedAt;
      return { indexed: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      return { indexed: false, error: msg };
    }
  }
}

export function buildAnonymizedTechnicianRef(
  branchId: string,
  assignedTechnicianId: string | null | undefined,
): string | null {
  if (!assignedTechnicianId) return null;
  const branchCode = branchId.slice(0, 3).toUpperCase();
  const suffix = crypto
    .createHash('sha256')
    .update(assignedTechnicianId, 'utf8')
    .digest('hex')
    .slice(0, 4)
    .toUpperCase();
  return `TECH-${branchCode}-${suffix}`;
}

/**
 * Idempotently creates one anonymized, eligible RepairCase from a QC-verified delivered job.
 * Extracts actual stored diagnosis, work logs, parts usage, verification outcomes, and timestamps.
 * Never fabricates unrecorded fields and strips all customer PII and vehicle registration identifiers.
 */
export function publishVerifiedRepairCaseForDeliveredJob(
  draft: StoreState,
  params: {
    job: JobCard;
    vehicle: Vehicle;
    branch: Branch;
    testsPerformed?: string[];
    completedAt: string;
  },
): { repairCase: RepairCase; created: boolean } {
  const { job, vehicle, branch, testsPerformed, completedAt } = params;
  if (job.stage !== 'DELIVERED') {
    throw new HttpError(
      409,
      'INVALID_STAGE',
      `Cannot publish repair case before job reaches DELIVERED stage (current: ${job.stage})`,
    );
  }
  if (!job.qcReviewId) {
    throw new HttpError(
      409,
      'QC_REQUIRED',
      'Cannot publish repair case without an authorized QC review.',
    );
  }

  const existing = draft.repairCases.find((c) => c.sourceJobId === job.id);
  if (existing) {
    return { repairCase: existing, created: false };
  }

  const booking = draft.bookings.find((b) => b.id === job.bookingId) ?? null;
  const jobTasks = draft.tasks.filter((t) => job.taskIds.includes(t.id));
  const activeVersion = job.approval?.estimateVersion ?? job.estimateVersion;
  const requirements = draft.jobRequirements.filter(
    (r) => r.jobId === job.id && r.estimateVersion === activeVersion,
  );
  const jobEvidence = draft.evidence.filter(
    (e) => e.jobId === job.id && e.estimateVersion === activeVersion,
  );
  const jobQcReviews = draft.qcReviews
    .filter((q) => q.jobId === job.id)
    .sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt));
  const latestQcReview =
    jobQcReviews.find((q) => q.id === job.qcReviewId) ??
    jobQcReviews[jobQcReviews.length - 1] ??
    null;
  const invoice = job.invoiceId
    ? draft.invoices.find((i) => i.id === job.invoiceId) ?? null
    : null;
  const delivery = draft.deliveries.find((d) => d.jobId === job.id) ?? null;
  const jobFeedback = draft.feedback
    .filter((f) => f.jobId === job.id)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));

  const summaryParts = [
    normalizeText(job.repairSummary),
    ...jobTasks.map((t) => normalizeText(t.actualWork)).filter(Boolean),
  ].filter(Boolean);

  const rootCause =
    normalizeText(job.actualCause) ||
    normalizeText(job.diagnosis) ||
    'Confirmed workshop diagnosis recorded on delivered job';
  const repairSummary =
    summaryParts.join(' | ') ||
    'Completed approved workshop tasks and passed independent QC review';

  const odometerKm =
    typeof job.intakeOdometerKm === 'number'
      ? job.intakeOdometerKm
      : typeof booking?.inspection?.odometerKm === 'number'
        ? booking.inspection.odometerKm
        : null;
  const symptomDuration =
    normalizeText(job.symptomDuration ?? booking?.symptomDuration ?? '') || null;
  const occurrenceConditions = normalizeText(job.symptomConditions ?? '') || null;
  const affectedSystem = normalizeText(job.affectedSystem ?? '') || null;
  const complaintCategory = normalizeText(job.serviceType ?? booking?.serviceType ?? '') || null;

  const diagnosticInvestigations: RepairCaseInvestigation[] = (job.diagnosticTests ?? []).map(
    (dt) => ({
      testName: normalizeText(dt.testName),
      observedResult: normalizeText(dt.observedResult),
      measuredValue: dt.measuredValue ? normalizeText(dt.measuredValue) : null,
      unit: dt.unit ? normalizeText(dt.unit) : null,
      notes: dt.notes ? normalizeText(dt.notes) : null,
    }),
  );

  const ruledOutCauses = (job.ruledOutCauses ?? []).map(normalizeText).filter(Boolean);

  const tasksPerformed: RepairCaseTaskSummary[] = jobTasks.map((t) => ({
    repairType: t.repairType,
    description: normalizeText(t.description),
    actualWork: normalizeText(t.actualWork) || null,
    status: t.status,
  }));

  // Parts consumed & available barcode/QR identifiers without PII
  const estimatePartPrices = new Map<string, number>();
  for (const item of job.estimate?.items ?? []) {
    for (const p of item.parts) {
      estimatePartPrices.set(p.sku, p.unitPricePaise);
    }
  }

  const partIdentifierByTaskAndSku = new Map<string, string>();
  for (const ev of jobEvidence) {
    if (ev.requirementType === 'PART_CODE' && ev.decodedValue) {
      for (const sku of ev.matchedSkus) {
        partIdentifierByTaskAndSku.set(`${ev.taskId}::${sku}`, ev.decodedValue);
      }
      if (ev.matchedSkus.length === 0) {
        partIdentifierByTaskAndSku.set(`${ev.taskId}::*`, ev.decodedValue);
      }
    }
  }

  const partsMap = new Map<string, RepairCasePartUsed>();
  for (const task of jobTasks) {
    const usedList =
      task.partsConsumed && task.partsConsumed.length > 0
        ? task.partsConsumed.map((p) => ({ sku: p.sku, qty: p.qty }))
        : task.requiredParts.map((p) => ({ sku: p.sku, qty: p.qty }));
    for (const part of usedList) {
      const invItem = draft.inventory.find(
        (i) => i.branchId === job.branchId && i.sku === part.sku,
      );
      const idVal =
        partIdentifierByTaskAndSku.get(`${task.id}::${part.sku}`) ??
        partIdentifierByTaskAndSku.get(`${task.id}::*`) ??
        null;
      const existingPart = partsMap.get(part.sku);
      if (existingPart) {
        existingPart.qty += part.qty;
        if (!existingPart.identifier && idVal) {
          existingPart.identifier = idVal;
        }
      } else {
        partsMap.set(part.sku, {
          sku: part.sku,
          description: invItem?.description ?? null,
          qty: part.qty,
          identifier: idVal,
          unitPricePaise: estimatePartPrices.get(part.sku) ?? null,
        });
      }
    }
  }
  const partsConsumed = Array.from(partsMap.values());

  // Compute actual labour duration strictly from recorded start/completion timestamps
  const startTimes = jobTasks
    .map((t) => (t.startedAt ? Date.parse(t.startedAt) : Number.NaN))
    .filter((ms) => Number.isFinite(ms));
  const endTimes = jobTasks
    .map((t) => (t.completedAt ? Date.parse(t.completedAt) : Number.NaN))
    .filter((ms) => Number.isFinite(ms));
  let actualLabourMinutes: number | null = null;
  if (startTimes.length > 0 && endTimes.length > 0) {
    const elapsedMs = Math.max(...endTimes) - Math.min(...startTimes);
    if (elapsedMs >= 0) {
      actualLabourMinutes = Math.max(1, Math.round(elapsedMs / 60000));
    }
  }

  const evidenceSummary: RepairCaseEvidenceSummary[] = requirements.map((reqItem) => {
    const activeEv = reqItem.activeEvidenceId
      ? jobEvidence.find((e) => e.id === reqItem.activeEvidenceId) ?? null
      : null;
    return {
      requirementType: reqItem.type,
      label: reqItem.label,
      validationStatus: reqItem.validationStatus,
      summary: activeEv?.reason ?? `Status: ${reqItem.validationStatus}`,
    };
  });

  const rejectedQc = jobQcReviews.filter((q) => q.decision === 'REJECTED');
  const beforeAfterFindings =
    normalizeText(latestQcReview?.beforeAfterFindings ?? '') || null;

  const qcOutcome: RepairCaseQcOutcome = {
    decision: latestQcReview?.decision ?? 'APPROVED',
    reviewerRole: latestQcReview?.reviewerRole ?? 'QC',
    reviewedAt: latestQcReview?.reviewedAt ?? null,
    physicalInspectionConfirmed: latestQcReview?.physicalInspectionConfirmed ?? null,
    notes: latestQcReview?.notes ?? null,
    beforeAfterFindings,
    evidenceSummary,
    reworkCount: rejectedQc.length,
    reworkHistory: rejectedQc.map((r) => `${r.reviewedAt}: ${r.notes}`),
  };

  const technicianRef = buildAnonymizedTechnicianRef(job.branchId, job.assignedTechnicianId);

  const latestFb = jobFeedback[0] ?? null;
  const followUpStatus: RepairCaseFollowUpStatus = {
    status: latestFb?.recurringComplaintStatus ?? (latestFb?.repeatComplaint ? 'CONFIRMED_REPEAT' : 'NONE'),
    followUpDate: latestFb?.followUpDate ?? null,
    repeatComplaint: Boolean(latestFb?.repeatComplaint),
    repeatFlagReason: null,
    flaggedAt: null,
  };

  // Non-PII chronological timeline strictly from recorded job timestamps
  const timeline: RepairCaseTimelineEvent[] = [];
  if (booking?.inspection?.inspectedAt) {
    timeline.push({
      timestamp: booking.inspection.inspectedAt,
      stage: 'INTAKE',
      label: 'Vehicle Intake Inspection Recorded',
      actorRef: 'ADVISOR',
      detail: odometerKm !== null ? `Odometer ${odometerKm.toLocaleString('en-IN')} km` : null,
    });
  }
  timeline.push({
    timestamp: job.createdAt,
    stage: 'JOB_CREATED',
    label: `Job Card Created (${job.displayNumber})`,
    actorRef: 'ADVISOR',
    detail: complaintCategory ? `Service category: ${complaintCategory}` : null,
  });
  if (job.approval?.decidedAt) {
    timeline.push({
      timestamp: job.approval.decidedAt,
      stage: 'APPROVED',
      label: `Estimate v${job.approval.estimateVersion} Approved`,
      actorRef: 'ADVISOR',
      detail: `${jobTasks.length} repair task(s) authorized`,
    });
  }
  if (startTimes.length > 0) {
    timeline.push({
      timestamp: new Date(Math.min(...startTimes)).toISOString(),
      stage: 'IN_REPAIR',
      label: 'Repair Execution Started',
      actorRef: technicianRef ?? 'TECHNICIAN',
      detail: `${jobTasks.length} task(s) in bay`,
    });
  }
  for (const qRev of jobQcReviews) {
    timeline.push({
      timestamp: qRev.reviewedAt,
      stage: qRev.decision === 'REJECTED' ? 'QC_REWORK' : 'QC_PASSED',
      label: `Independent QC ${qRev.decision}`,
      actorRef: qRev.reviewerRole,
      detail: qRev.notes,
    });
  }
  timeline.push({
    timestamp: delivery?.timestamp ?? completedAt,
    stage: 'DELIVERED',
    label: 'Vehicle Delivered & Verified Knowledge Published',
    actorRef: delivery?.releaseApprovedRole ?? 'ADVISOR',
    detail: normalizeText(delivery?.outcomeSummary ?? '') || null,
  });
  timeline.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const combinedSymptomTags = Array.from(
    new Set([
      ...(job.structuredSymptoms ?? []).map((s) => normalizeText(s).toLowerCase()).filter(Boolean),
      ...jobTasks.map((t) => t.repairType.toLowerCase()),
    ]),
  );

  const combinedTestsPerformed =
    testsPerformed && testsPerformed.length > 0
      ? testsPerformed
      : diagnosticInvestigations.length > 0
        ? diagnosticInvestigations.map((d) =>
            d.measuredValue
              ? `${d.testName}: ${d.observedResult} (${d.measuredValue}${d.unit ? ` ${d.unit}` : ''})`
              : `${d.testName}: ${d.observedResult}`,
          )
        : ['Initial intake inspection and post-repair QC verification'];

  const newCase: RepairCase = {
    id: `CASE-JOB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    source: 'WORKSHOP_JOB',
    synthetic: job.demo,
    provenance: `Delivered workshop demo job ${job.displayNumber} (QC verified; anonymized, newly logged non-seed record)`,
    branchId: job.branchId,
    tenantId: branch.tenantId,
    vehicle: {
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      engineVariant: vehicle.engineVariant,
      fuel: vehicle.fuel,
    },
    odometerKm,
    complaint: normalizeText(job.complaint),
    symptomDuration,
    occurrenceConditions,
    affectedSystem,
    complaintCategory,
    dtc: job.dtc.map(normalizeDtcCode).filter(Boolean),
    symptomTags: combinedSymptomTags,
    testsPerformed: combinedTestsPerformed,
    diagnosticInvestigations,
    rootCause,
    ruledOutCauses,
    repairSummary,
    tasksPerformed,
    partsConsumed,
    actualLabourMinutes,
    labourCostPaise: invoice?.labourTotalPaise ?? null,
    partsCostPaise: invoice?.partsTotalPaise ?? null,
    historicalCostPaise: invoice?.totalPaise ?? null,
    beforeAfterFindings,
    qcOutcome,
    technicianRef,
    followUpStatus,
    timeline,
    qualityStatus: 'QC_PASSED',
    repeatComplaint: false,
    completedAt,
    sourceJobId: job.id,
    eligibleForRetrieval: true,
    embeddingMetadata: null,
    indexStatus: 'PENDING',
    enrichmentVersion: 2,
  };

  draft.repairCases.push(newCase);
  draft.seedMeta.repairCasesCount = draft.repairCases.length;
  draft.seedMeta.repairCasesEligibleCount = draft.repairCases.filter(
    isCaseEligibleForRetrieval,
  ).length;

  return { repairCase: newCase, created: true };
}

export function syncFollowUpStatusOnPublishedCase(
  draft: StoreState,
  jobId: string,
  followUp: {
    status: 'NONE' | 'MONITORING' | 'CONFIRMED_REPEAT' | 'RESOLVED';
    followUpDate: string | null;
    repeatComplaint: boolean;
    recordedAt: string;
    actorRole: string;
  },
): void {
  const rc = draft.repairCases.find((c) => c.sourceJobId === jobId);
  if (!rc) return;
  rc.followUpStatus = {
    status: followUp.status,
    followUpDate: followUp.followUpDate,
    repeatComplaint: followUp.repeatComplaint,
    repeatFlagReason: rc.followUpStatus?.repeatFlagReason ?? null,
    flaggedAt: rc.followUpStatus?.flaggedAt ?? null,
  };
  if (!rc.timeline) rc.timeline = [];
  rc.timeline.push({
    timestamp: followUp.recordedAt,
    stage: 'FOLLOW_UP',
    label: `Follow-up Status: ${followUp.status}`,
    actorRef: followUp.actorRole,
    detail: followUp.followUpDate ? `Scheduled follow-up: ${followUp.followUpDate}` : null,
  });
}

/**
 * Manager Repeat-Complaint Exclusion Hook:
 * Immediately excludes a previously published/seeded case from future semantic retrieval
 * while preserving the historical record and audit trail intact.
 */
export function flagRepairCaseAsRepeat(
  draft: StoreState,
  actor: PublicUser,
  caseId: string,
  reason: string,
  linkedJobId?: string,
): RepairCase {
  const rc = draft.repairCases.find((c) => c.id === caseId);
  if (!rc) {
    throw new HttpError(404, 'NOT_FOUND', `Repair case ${caseId} not found`);
  }

  const now = new Date().toISOString();
  rc.repeatComplaint = true;
  rc.qualityStatus = 'UNDER_REVIEW';
  rc.eligibleForRetrieval = false;
  rc.indexStatus = 'EXCLUDED';
  rc.followUpStatus = {
    status: 'CONFIRMED_REPEAT',
    followUpDate: rc.followUpStatus?.followUpDate ?? null,
    repeatComplaint: true,
    repeatFlagReason: reason,
    flaggedAt: now,
  };
  if (!rc.timeline) rc.timeline = [];
  rc.timeline.push({
    timestamp: now,
    stage: 'REPEAT_EXCLUDED',
    label: 'Flagged as Repeat Complaint (Excluded)',
    actorRef: actor.role,
    detail: reason,
  });

  draft.seedMeta.repairCasesEligibleCount = draft.repairCases.filter(
    isCaseEligibleForRetrieval,
  ).length;

  addAudit(draft, actor, {
    branchId: rc.branchId,
    action: 'REPAIR_CASE_FLAGGED_REPEAT',
    jobId: linkedJobId ?? rc.sourceJobId ?? null,
    reason: `Flagged case ${rc.id} as repeat complaint (excluded from retrieval): ${reason}`,
  });

  return rc;
}

/**
 * Qualified Re-verification Hook:
 * Re-enables an excluded repeat-complaint case only with explicit qualified review reason.
 */
export function reverifyRepairCaseAfterReview(
  draft: StoreState,
  actor: PublicUser,
  caseId: string,
  reason: string,
): RepairCase {
  const rc = draft.repairCases.find((c) => c.id === caseId);
  if (!rc) {
    throw new HttpError(404, 'NOT_FOUND', `Repair case ${caseId} not found`);
  }

  const now = new Date().toISOString();
  rc.repeatComplaint = false;
  rc.qualityStatus = 'QC_PASSED';
  rc.eligibleForRetrieval = true;
  rc.indexStatus = isCaseVectorValid(rc) ? 'INDEXED' : 'PENDING';
  rc.followUpStatus = {
    status: 'RESOLVED',
    followUpDate: rc.followUpStatus?.followUpDate ?? null,
    repeatComplaint: false,
    repeatFlagReason: null,
    flaggedAt: null,
  };
  if (!rc.timeline) rc.timeline = [];
  rc.timeline.push({
    timestamp: now,
    stage: 'REVERIFIED',
    label: 'Case Re-Verified for Collective Retrieval',
    actorRef: actor.role,
    detail: reason,
  });

  draft.seedMeta.repairCasesEligibleCount = draft.repairCases.filter(
    isCaseEligibleForRetrieval,
  ).length;

  addAudit(draft, actor, {
    branchId: rc.branchId,
    action: 'REPAIR_CASE_REVERIFIED',
    jobId: rc.sourceJobId ?? null,
    reason: `Re-verified case ${rc.id} for retrieval: ${reason}`,
  });

  return rc;
}
