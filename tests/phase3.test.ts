import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import {
  publishVerifiedRepairCaseForDeliveredJob,
  type EmbeddingComputeFn,
} from '../src/server/knowledge.ts';
import type {
  Booking,
  Customer,
  JobDetailResponse,
  PublicUser,
  RepairCase,
  RepairCaseListResponse,
  RepairCasesIndexResponse,
  SimilarCasesSearchResponse,
  Vehicle,
} from '../src/shared/types.ts';

async function startTestHttpServer(
  dataDir: string,
  cacheDir: string,
  computeEmbedding?: EmbeddingComputeFn,
) {
  const ctx = await createApiServer({ dataDir, cacheDir, computeEmbedding });
  const server = http.createServer(ctx.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    ctx,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections?.();
      }),
  };
}

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie');
  assert.ok(raw, 'Expected Set-Cookie header');
  return raw.split(';')[0];
}

async function loginAs(
  baseUrl: string,
  username: string,
  password: string,
): Promise<{ cookie: string; user: PublicUser }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `Expected login 200 for ${username}, got ${res.status}`);
  const cookie = extractCookie(res);
  const body = (await res.json()) as { user: PublicUser };
  return { cookie, user: body.user };
}

async function apiJson<T>(
  baseUrl: string,
  method: string,
  route: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; data: T & { code?: string; message?: string } }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Cookie: cookie,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await res.json()) as T & { code?: string; message?: string };
  return { status: res.status, data };
}

async function createConnectedJob(params: {
  baseUrl: string;
  cookie: string;
  customerId: string;
  branchId: string;
  registration: string;
  make: string;
  model: string;
  year: number;
  engineVariant: string;
  fuel: string;
  complaint: string;
  dtc?: string[];
}): Promise<{ vehicleId: string; jobId: string; revision: number }> {
  const vehRes = await apiJson<{ vehicle: Vehicle }>(
    params.baseUrl,
    'POST',
    '/api/vehicles',
    params.cookie,
    {
      customerId: params.customerId,
      branchId: params.branchId,
      registration: params.registration,
      make: params.make,
      model: params.model,
      year: params.year,
      engineVariant: params.engineVariant,
      fuel: params.fuel,
    },
  );
  assert.equal(vehRes.status, 201);
  const vehicleId = vehRes.data.vehicle.id;

  const bookRes = await apiJson<{ booking: Booking }>(
    params.baseUrl,
    'POST',
    '/api/bookings',
    params.cookie,
    {
      customerId: params.customerId,
      vehicleId,
      branchId: params.branchId,
      complaint: params.complaint,
      walkIn: true,
    },
  );
  assert.equal(bookRes.status, 201);
  const bookingId = bookRes.data.booking.id;

  const ci = await apiJson(
    params.baseUrl,
    'POST',
    `/api/bookings/${bookingId}/check-in`,
    params.cookie,
    {},
  );
  assert.equal(ci.status, 200);

  const insp = await apiJson(
    params.baseUrl,
    'POST',
    `/api/bookings/${bookingId}/inspect`,
    params.cookie,
    { odometerKm: 28400, fuelLevel: 'HALF', notes: 'Intake inspection completed.' },
  );
  assert.equal(insp.status, 200);

  const jobRes = await apiJson<{ job: { id: string; revision: number } }>(
    params.baseUrl,
    'POST',
    `/api/bookings/${bookingId}/job-card`,
    params.cookie,
    {},
  );
  assert.equal(jobRes.status, 201);

  let revision = jobRes.data.job.revision;
  if (params.dtc && params.dtc.length > 0) {
    const patchRes = await apiJson<JobDetailResponse>(
      params.baseUrl,
      'PATCH',
      `/api/jobs/${jobRes.data.job.id}`,
      params.cookie,
      { expectedRevision: revision, dtc: params.dtc },
    );
    assert.equal(patchRes.status, 200);
    revision = patchRes.data.job.revision;
  }

  return { vehicleId, jobId: jobRes.data.job.id, revision };
}

test('T16–T23: Phase 3 Collective Repair Intelligence, real BGE-small cosine retrieval, filters, guards, and Phase 5 prep hooks', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-phase3-data-'));
  const failDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-phase3-fail-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const demoPassword = process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026';
  const openServers: Array<{ close: () => Promise<void> }> = [];

  try {
    const srv1 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv1);

    const admin = await loginAs(srv1.baseUrl, 'admin.demo', demoPassword);
    const manager = await loginAs(srv1.baseUrl, 'manager.demo', demoPassword);
    const advisorChn = await loginAs(srv1.baseUrl, 'advisor.chn', demoPassword);
    const techChn = await loginAs(srv1.baseUrl, 'tech.chn', demoPassword);

    // =========================================================================
    // T16: Real BGE-small bounded-batch indexing, persistence, and no re-index
    // =========================================================================
    // RBAC check: ADVISOR & TECHNICIAN cannot trigger bulk indexing
    const advisorIndexDenied = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      advisorChn.cookie,
      {},
    );
    assert.equal(advisorIndexDenied.status, 403);

    const techIndexDenied = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      techChn.cookie,
      {},
    );
    assert.equal(techIndexDenied.status, 403);

    // Admin indexes all 68 eligible synthetic cases using real Xenova/bge-small-en-v1.5
    const indexRun1 = await apiJson<RepairCasesIndexResponse>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      admin.cookie,
      { batchSize: 8 },
    );
    assert.equal(indexRun1.status, 200);
    assert.equal(indexRun1.data.modelId, 'Xenova/bge-small-en-v1.5');
    assert.equal(indexRun1.data.dimensions, 384);
    assert.equal(indexRun1.data.batchSize, 8);
    assert.equal(indexRun1.data.newlyIndexed, 68);
    assert.equal(indexRun1.data.skippedAlreadyIndexed, 0);
    assert.equal(indexRun1.data.excludedNonEligible, 8);
    assert.equal(indexRun1.data.status.total, 76);
    assert.equal(indexRun1.data.status.eligible, 68);
    assert.equal(indexRun1.data.status.indexed, 68);
    assert.equal(indexRun1.data.status.pendingEligible, 0);
    assert.equal(indexRun1.data.status.excluded, 8);
    assert.equal(indexRun1.data.status.failed, 0);

    // Inspect persisted vectors directly in store
    const snapAfterIndex = srv1.ctx.store.getSnapshot();
    const indexedCases = snapAfterIndex.repairCases.filter((c) => c.indexStatus === 'INDEXED');
    const excludedCases = snapAfterIndex.repairCases.filter((c) => c.indexStatus === 'EXCLUDED');
    assert.equal(indexedCases.length, 68);
    assert.equal(excludedCases.length, 8);

    for (const rc of indexedCases) {
      assert.ok(rc.embeddingMetadata, `Missing embeddingMetadata on ${rc.id}`);
      assert.equal(rc.embeddingMetadata.modelId, 'Xenova/bge-small-en-v1.5');
      assert.equal(rc.embeddingMetadata.dimensions, 384);
      assert.equal(rc.embeddingMetadata.vector.length, 384);
      assert.ok(rc.embeddingMetadata.textHash.length === 64);
      assert.ok(rc.embeddingMetadata.vector.every((n) => Number.isFinite(n)));
      const norm = Math.sqrt(rc.embeddingMetadata.vector.reduce((a, v) => a + v * v, 0));
      assert.ok(Math.abs(norm - 1) < 1e-3, `Expected unit norm on ${rc.id}, got ${norm}`);
    }
    for (const rc of excludedCases) {
      assert.equal(rc.embeddingMetadata, null, `Excluded case ${rc.id} must not be indexed`);
    }

    // Idempotent second run must skip all 68 unchanged cases
    const indexRun2 = await apiJson<RepairCasesIndexResponse>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      manager.cookie,
      { batchSize: 8 },
    );
    assert.equal(indexRun2.status, 200);
    assert.equal(indexRun2.data.newlyIndexed, 0);
    assert.equal(indexRun2.data.skippedAlreadyIndexed, 68);
    assert.equal(indexRun2.data.excludedNonEligible, 8);

    // =========================================================================
    // T17: Top-3 real cosine similarity retrieval on compatible Hyundai i20 AC
    // =========================================================================
    const custRes = await apiJson<{ customer: Customer }>(
      srv1.baseUrl,
      'POST',
      '/api/customers',
      advisorChn.cookie,
      {
        name: 'Karthik Ramanathan',
        contact: '+91-98400-11223',
        branchId: 'chennai',
      },
    );
    assert.equal(custRes.status, 201);
    const customerId = custRes.data.customer.id;

    const i20Job = await createConnectedJob({
      baseUrl: srv1.baseUrl,
      cookie: advisorChn.cookie,
      customerId,
      branchId: 'chennai',
      registration: 'TN09PC3001',
      make: 'Hyundai',
      model: 'i20',
      year: 2020,
      engineVariant: '1.2L Petrol',
      fuel: 'Petrol',
      complaint: 'Air conditioner blows warm air and barely cools the cabin',
      dtc: ['P0530'],
    });

    const t17Res = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${i20Job.jobId}/similar-cases`,
      techChn.cookie,
      { expectedRevision: i20Job.revision },
    );
    assert.equal(t17Res.status, 200);
    assert.equal(t17Res.data.modelId, 'Xenova/bge-small-en-v1.5');
    assert.equal(t17Res.data.dimensions, 384);
    assert.ok(t17Res.data.matches.length >= 1 && t17Res.data.matches.length <= 3);
    assert.match(t17Res.data.disclaimer, /not diagnostic probability/i);

    const topIds = t17Res.data.matches.map((m) => m.caseId);
    // v2 structured context embeddings rank both warm-air AC + DTC cases ahead of blower airflow restriction
    assert.deepEqual(topIds, ['CASE-208', 'CASE-174', 'CASE-093']);
    for (let i = 0; i < t17Res.data.matches.length; i++) {
      const m = t17Res.data.matches[i];
      assert.equal(m.rank, i + 1);
      assert.equal(m.qualityStatus, 'QC_PASSED');
      assert.equal(m.repeatComplaint, false);
      assert.equal(m.synthetic, true);
      assert.ok(m.similarityScore > 0.55 && m.similarityScore <= 1.0);
      assert.ok(m.testsPerformed.length > 0);
      assert.ok(m.rootCause.length > 0);
      assert.ok(m.repairSummary.length > 0);
      if (i > 0) {
        assert.ok(t17Res.data.matches[i - 1].similarityScore >= m.similarityScore);
      }
    }

    // =========================================================================
    // T18: Paraphrase complaint retrieval ("Cabin stays hot even with AC on")
    // =========================================================================
    const patchPara = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${i20Job.jobId}`,
      techChn.cookie,
      {
        expectedRevision: i20Job.revision,
        complaint: 'Cabin stays hot even with AC switched on at low speeds',
        dtc: [],
      },
    );
    assert.equal(patchPara.status, 200);
    i20Job.revision = patchPara.data.job.revision;

    const t18Res = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${i20Job.jobId}/similar-cases`,
      techChn.cookie,
      { expectedRevision: i20Job.revision },
    );
    assert.equal(t18Res.status, 200);
    assert.ok(t18Res.data.matches.length >= 1 && t18Res.data.matches.length <= 3);
    assert.ok(
      t18Res.data.matches.some((m) => ['CASE-208', 'CASE-093', 'CASE-174'].includes(m.caseId)),
      'Paraphrase complaint should surface AC-cooling historical matches via embeddings',
    );

    // =========================================================================
    // T19: Strict vehicle compatibility filtering (make, model, engine, +/- 2y)
    // =========================================================================
    // 1) SYN-EX-03 (2015 i20 1.2L Petrol) and SYN-EX-04 (2020 i20 1.0L Turbo Petrol)
    //    must NEVER appear in 2020 1.2L Petrol results
    assert.equal(
      t17Res.data.matches.some((m) => m.caseId === 'SYN-EX-03' || m.caseId === 'SYN-EX-04'),
      false,
    );

    // 2) Wrong engine variant / fuel on i20 -> 0 compatible cases
    const dieselI20 = await createConnectedJob({
      baseUrl: srv1.baseUrl,
      cookie: advisorChn.cookie,
      customerId,
      branchId: 'chennai',
      registration: 'TN09PC3002',
      make: 'Hyundai',
      model: 'i20',
      year: 2020,
      engineVariant: '1.5L CRDi',
      fuel: 'Diesel',
      complaint: 'Air conditioner blows warm air and barely cools the cabin',
    });
    const dieselRes = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${dieselI20.jobId}/similar-cases`,
      techChn.cookie,
      {},
    );
    assert.equal(dieselRes.status, 200);
    assert.equal(dieselRes.data.vehicleCompatibleCases, 0);
    assert.equal(dieselRes.data.matches.length, 0);
    assert.ok(dieselRes.data.emptyReason && dieselRes.data.emptyReason.length > 0);

    // 3) Year window +/- 2 check: 2016 i20 1.2L Petrol matches SYN-EX-03 (2015, diff=1),
    //    while excluding 2020 i20 cases (diff=4 > 2)
    const olderI20 = await createConnectedJob({
      baseUrl: srv1.baseUrl,
      cookie: advisorChn.cookie,
      customerId,
      branchId: 'chennai',
      registration: 'TN09PC3003',
      make: 'Hyundai',
      model: 'i20',
      year: 2016,
      engineVariant: '1.2L Petrol',
      fuel: 'Petrol',
      complaint: 'Air conditioner blows warm air and barely cools the cabin',
    });
    const olderRes = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${olderI20.jobId}/similar-cases`,
      techChn.cookie,
      {},
    );
    assert.equal(olderRes.status, 200);
    assert.equal(olderRes.data.matches.some((m) => m.caseId === 'SYN-EX-03'), true);
    assert.equal(
      olderRes.data.matches.some((m) => m.caseId === 'CASE-208' || m.caseId === 'CASE-093'),
      false,
    );

    // =========================================================================
    // T20: Unrelated query / no-match & empty-complaint validation
    // =========================================================================
    const unrelatedJob = await createConnectedJob({
      baseUrl: srv1.baseUrl,
      cookie: advisorChn.cookie,
      customerId,
      branchId: 'chennai',
      registration: 'TN09PC3004',
      make: 'Hyundai',
      model: 'i20',
      year: 2020,
      engineVariant: '1.2L Petrol',
      fuel: 'Petrol',
      complaint: 'Infotainment Bluetooth pairing drops during phone calls',
    });
    const unrelatedRes = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${unrelatedJob.jobId}/similar-cases`,
      techChn.cookie,
      {},
    );
    assert.equal(unrelatedRes.status, 200);
    assert.equal(unrelatedRes.data.matches.length, 0);
    assert.ok(unrelatedRes.data.emptyReason && unrelatedRes.data.emptyReason.includes('threshold'));

    // Empty complaint must be rejected cleanly with 400 EMPTY_COMPLAINT
    await srv1.ctx.store.mutate((draft) => {
      const target = draft.jobs.find((j) => j.id === unrelatedJob.jobId);
      assert.ok(target);
      target.complaint = '   ';
    });
    const emptyComplaintRes = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${unrelatedJob.jobId}/similar-cases`,
      techChn.cookie,
      {},
    );
    assert.equal(emptyComplaintRes.status, 400);
    assert.equal(emptyComplaintRes.data.code, 'EMPTY_COMPLAINT');

    // =========================================================================
    // T21: Exclusion of QC_FAILED, UNDER_REVIEW, and repeatComplaint cases + live flag
    // =========================================================================
    // Verify none of the 8 non-eligible seed cases ever appeared
    const nonEligibleSeedIds = new Set([
      'SYN-009',
      'SYN-014',
      'SYN-029',
      'SYN-042',
      'SYN-056',
      'SYN-071',
      'SYN-EX-01',
      'SYN-EX-02',
    ]);
    assert.equal(
      t17Res.data.matches.some((m) => nonEligibleSeedIds.has(m.caseId)),
      false,
    );

    // RBAC: ADVISOR cannot flag repeat complaints
    const advisorFlagDenied = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/CASE-208/flag-repeat',
      advisorChn.cookie,
      { reason: 'Unauthorized role test' },
    );
    assert.equal(advisorFlagDenied.status, 403);

    // MANAGER flags CASE-208 as repeat complaint -> preserved in history, excluded from retrieval
    const flagRes = await apiJson<{ repairCase: RepairCase }>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/CASE-208/flag-repeat',
      manager.cookie,
      { reason: 'Repeat AC cooling failure returned within 14 days', linkedJobId: i20Job.jobId },
    );
    assert.equal(flagRes.status, 200);
    assert.equal(flagRes.data.repairCase.repeatComplaint, true);
    assert.equal(flagRes.data.repairCase.qualityStatus, 'UNDER_REVIEW');
    assert.equal(flagRes.data.repairCase.eligibleForRetrieval, false);
    assert.equal(flagRes.data.repairCase.indexStatus, 'EXCLUDED');

    // Restore original i20 AC complaint & verify CASE-208 is immediately excluded
    const patchRestore = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${i20Job.jobId}`,
      techChn.cookie,
      {
        expectedRevision: i20Job.revision,
        complaint: 'Air conditioner blows warm air and barely cools the cabin',
      },
    );
    i20Job.revision = patchRestore.data.job.revision;

    const afterFlagSearch = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${i20Job.jobId}/similar-cases`,
      techChn.cookie,
      {},
    );
    assert.equal(afterFlagSearch.status, 200);
    assert.equal(
      afterFlagSearch.data.matches.some((m) => m.caseId === 'CASE-208'),
      false,
      'Repeat-flagged case must be excluded from future retrieval immediately',
    );
    assert.ok(
      afterFlagSearch.data.matches.some((m) => m.caseId === 'CASE-093'),
      'Remaining eligible AC cases must still match',
    );

    // =========================================================================
    // T23: Authorized multi-branch sharing, zero PII, and cross-tenant isolation
    // =========================================================================
    // advisor.chn (branch 'chennai') can inspect coimbatore case CASE-174 within tenant-demo
    const cbeCaseDetail = await apiJson<{ repairCase: RepairCase }>(
      srv1.baseUrl,
      'GET',
      '/api/repair-cases/CASE-174',
      advisorChn.cookie,
    );
    assert.equal(cbeCaseDetail.status, 200);
    assert.equal(cbeCaseDetail.data.repairCase.branchId, 'coimbatore');
    assert.ok(cbeCaseDetail.data.repairCase.testsPerformed.length > 0);
    assert.ok(!('customerName' in (cbeCaseDetail.data.repairCase as unknown as Record<string, unknown>)));
    assert.ok(!('customerId' in (cbeCaseDetail.data.repairCase as unknown as Record<string, unknown>)));

    // Inject an unauthorized external-tenant case into the store
    const externalCaseId = 'EXT-TENANT-AC-999';
    await srv1.ctx.store.mutate((draft) => {
      draft.branches.push({
        id: 'other-branch-1',
        name: 'External Franchise Branch',
        tenantId: 'tenant-other',
        demo: true,
      });
      draft.repairCases.push({
        id: externalCaseId,
        source: 'SYNTHETIC_DEMO',
        synthetic: true,
        provenance: 'External tenant fixture',
        branchId: 'other-branch-1',
        tenantId: 'tenant-other',
        vehicle: {
          make: 'Hyundai',
          model: 'i20',
          year: 2020,
          engineVariant: '1.2L Petrol',
          fuel: 'Petrol',
        },
        complaint: 'Air conditioner blows warm air and barely cools the cabin',
        dtc: ['P0530'],
        symptomTags: ['ac_warm_air'],
        testsPerformed: ['External pressure test'],
        rootCause: 'External tenant compressor valve fault',
        repairSummary: 'Replaced compressor control valve',
        qualityStatus: 'QC_PASSED',
        repeatComplaint: false,
        completedAt: '2026-01-10T10:00:00.000Z',
        sourceJobId: null,
        eligibleForRetrieval: true,
        embeddingMetadata: snapAfterIndex.repairCases.find((c) => c.id === 'CASE-093')!.embeddingMetadata,
        indexStatus: 'INDEXED',
      });
    });

    const listTenantDemo = await apiJson<RepairCaseListResponse>(
      srv1.baseUrl,
      'GET',
      '/api/repair-cases',
      manager.cookie,
    );
    assert.equal(listTenantDemo.status, 200);
    assert.equal(listTenantDemo.data.cases.some((c) => c.id === externalCaseId), false);

    const extDetailForbidden = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'GET',
      `/api/repair-cases/${externalCaseId}`,
      manager.cookie,
    );
    assert.equal(extDetailForbidden.status, 403);
    assert.equal(extDetailForbidden.data.code, 'FORBIDDEN_TENANT');

    const searchAfterExt = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${i20Job.jobId}/similar-cases`,
      techChn.cookie,
      {},
    );
    assert.equal(searchAfterExt.status, 200);
    assert.equal(
      searchAfterExt.data.matches.some((m) => m.caseId === externalCaseId),
      false,
      'Cross-tenant repair case must never leak into similarity results',
    );

    // =========================================================================
    // Phase 5 Hook check (release gate blocks incomplete/unpaid jobs with 409)
    // =========================================================================
    const phase5ReleaseBlocked = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${i20Job.jobId}/release`,
      advisorChn.cookie,
      {},
    );
    assert.equal(phase5ReleaseBlocked.status, 409);
    assert.equal(phase5ReleaseBlocked.data.code, 'RELEASE_BLOCKED');

    // Cannot publish non-delivered job
    await assert.rejects(
      async () => {
        await srv1.ctx.store.mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === i20Job.jobId)!;
          const veh = draft.vehicles.find((v) => v.id === job.vehicleId)!;
          const branch = draft.branches.find((b) => b.id === job.branchId)!;
          return publishVerifiedRepairCaseForDeliveredJob(draft, {
            job,
            vehicle: veh,
            branch,
            completedAt: new Date().toISOString(),
          });
        });
      },
      (err: unknown) => (err as { code?: string }).code === 'INVALID_STAGE',
    );

    // Simulate a QC-verified DELIVERED job in store & test idempotent publication + indexing
    const { result: pubResult } = await srv1.ctx.store.mutate((draft) => {
      const job = draft.jobs.find((j) => j.id === i20Job.jobId)!;
      const veh = draft.vehicles.find((v) => v.id === job.vehicleId)!;
      const branch = draft.branches.find((b) => b.id === job.branchId)!;
      job.stage = 'DELIVERED';
      job.qcReviewId = crypto.randomUUID();
      job.actualCause = 'Faulty evaporator thermistor causing early compressor cutout';
      job.repairSummary = 'Replaced cabin evaporator thermistor sensor and recharged refrigerant';

      const first = publishVerifiedRepairCaseForDeliveredJob(draft, {
        job,
        vehicle: veh,
        branch,
        testsPerformed: ['Evaporator thermistor resistance test', 'Cabin vent temperature check'],
        completedAt: new Date().toISOString(),
      });
      const second = publishVerifiedRepairCaseForDeliveredJob(draft, {
        job,
        vehicle: veh,
        branch,
        completedAt: new Date().toISOString(),
      });
      return { first, second };
    });
    assert.equal(pubResult.first.created, true);
    assert.equal(pubResult.second.created, false);
    assert.equal(pubResult.first.repairCase.source, 'WORKSHOP_JOB');
    assert.equal(pubResult.first.repairCase.sourceJobId, i20Job.jobId);
    assert.equal(pubResult.first.repairCase.qualityStatus, 'QC_PASSED');
    assert.equal(pubResult.first.repairCase.eligibleForRetrieval, true);

    const indexedPublished = await srv1.ctx.knowledge.indexPublishedCaseById(
      pubResult.first.repairCase.id,
    );
    assert.equal(indexedPublished.indexed, true);

    // Create a new i20 AC job and verify the newly published QC-verified case is now retrievable
    const freshI20Job = await createConnectedJob({
      baseUrl: srv1.baseUrl,
      cookie: advisorChn.cookie,
      customerId,
      branchId: 'chennai',
      registration: 'TN09PC3005',
      make: 'Hyundai',
      model: 'i20',
      year: 2020,
      engineVariant: '1.2L Petrol',
      fuel: 'Petrol',
      complaint: 'Air conditioner blows warm air and barely cools the cabin',
    });
    const postPublishSearch = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${freshI20Job.jobId}/similar-cases`,
      techChn.cookie,
      {},
    );
    assert.equal(postPublishSearch.status, 200);
    assert.ok(
      postPublishSearch.data.matches.some((m) => m.caseId === pubResult.first.repairCase.id),
      'Published and indexed QC_PASSED workshop case should be retrievable for subsequent jobs',
    );

    // =========================================================================
    // Restart survival check: persisted embeddings & repeat flags survive restart
    // =========================================================================
    await srv1.close();
    const srv2 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv2);

    const postRestartIndex = await apiJson<RepairCasesIndexResponse>(
      srv2.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      admin.cookie,
      { batchSize: 8 },
    );
    assert.equal(postRestartIndex.status, 200);
    // 68 original - 1 flagged CASE-208 + 1 published WORKSHOP_JOB = 68 (external tenant fixture is excluded by tenant isolation)
    assert.equal(postRestartIndex.data.newlyIndexed, 0);
    assert.equal(postRestartIndex.data.skippedAlreadyIndexed, 68);
    assert.equal(postRestartIndex.data.excludedNonEligible, 9);

    const postRestartFlagged = await apiJson<{ repairCase: RepairCase }>(
      srv2.baseUrl,
      'GET',
      '/api/repair-cases/CASE-208',
      manager.cookie,
    );
    assert.equal(postRestartFlagged.status, 200);
    assert.equal(postRestartFlagged.data.repairCase.repeatComplaint, true);
    assert.equal(postRestartFlagged.data.repairCase.eligibleForRetrieval, false);
    await srv2.close();

    // =========================================================================
    // T22: Model unavailable -> clean 503 error (zero fake fallback)
    // =========================================================================
    const failingServer = await startTestHttpServer(failDataDir, cacheDir, async () => {
      throw new Error('Simulated ONNX model initialization failure');
    });
    openServers.push(failingServer);

    const failAdmin = await loginAs(failingServer.baseUrl, 'admin.demo', demoPassword);
    const failAdvisor = await loginAs(failingServer.baseUrl, 'advisor.chn', demoPassword);

    const indexFailRes = await apiJson<Record<string, unknown>>(
      failingServer.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      failAdmin.cookie,
      {},
    );
    assert.equal(indexFailRes.status, 503);
    assert.equal(indexFailRes.data.code, 'MODEL_UNAVAILABLE');

    const failCustRes = await apiJson<{ customer: Customer }>(
      failingServer.baseUrl,
      'POST',
      '/api/customers',
      failAdvisor.cookie,
      { name: 'Model Failure Customer', contact: '+91-98400-99000', branchId: 'chennai' },
    );
    assert.equal(failCustRes.status, 201);

    const failJob = await createConnectedJob({
      baseUrl: failingServer.baseUrl,
      cookie: failAdvisor.cookie,
      customerId: failCustRes.data.customer.id,
      branchId: 'chennai',
      registration: 'TN09PC9999',
      make: 'Hyundai',
      model: 'i20',
      year: 2020,
      engineVariant: '1.2L Petrol',
      fuel: 'Petrol',
      complaint: 'Air conditioner blows warm air and barely cools the cabin',
    });

    const searchFailRes = await apiJson<Record<string, unknown>>(
      failingServer.baseUrl,
      'POST',
      `/api/jobs/${failJob.jobId}/similar-cases`,
      failAdvisor.cookie,
      {},
    );
    assert.equal(searchFailRes.status, 503);
    assert.equal(searchFailRes.data.code, 'MODEL_UNAVAILABLE');
    await failingServer.close();
  } finally {
    await Promise.allSettled(openServers.map((s) => s.close()));
    await fsp.rm(tmpDataDir, { recursive: true, force: true });
    await fsp.rm(failDataDir, { recursive: true, force: true });
  }
});
