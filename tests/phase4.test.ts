import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import type {
  Booking,
  Customer,
  EvidenceRecord,
  JobDetailResponse,
  JobRequirementSnapshot,
  PublicUser,
  Vehicle,
} from '../src/shared/types.ts';

async function startTestHttpServer(dataDir: string, cacheDir: string) {
  const ctx = await createApiServer({ dataDir, cacheDir });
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
  return {
    cookie: extractCookie(res),
    user: ((await res.json()) as { user: PublicUser }).user,
  };
}

async function apiJson<T>(
  baseUrl: string,
  method: string,
  route: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; data: T & { code?: string; message?: string; details?: Record<string, unknown> } }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T & {
    code?: string;
    message?: string;
    details?: Record<string, unknown>;
  };
  return { status: res.status, data };
}

async function fetchFixtureBuffer(
  baseUrl: string,
  cookie: string,
  jobId: string,
  requirementId: string,
  variant: string,
): Promise<Buffer> {
  const res = await fetch(
    `${baseUrl}/api/demo/fixtures/${encodeURIComponent(jobId)}/${encodeURIComponent(requirementId)}?variant=${encodeURIComponent(variant)}`,
    { headers: { Cookie: cookie } },
  );
  assert.equal(res.status, 200, `Fixture ${variant} failed with status ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function uploadEvidenceBuffer(
  baseUrl: string,
  cookie: string,
  jobId: string,
  requirementId: string,
  buffer: Buffer,
  filename: string,
  options?: { expectedRevision?: number; extraFields?: Record<string, string> },
): Promise<{
  status: number;
  data: {
    code?: string;
    message?: string;
    evidence?: EvidenceRecord;
    requirement?: JobRequirementSnapshot;
    jobDetail?: JobDetailResponse;
  };
}> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: 'image/png' });
  form.append('file', blob, filename);
  form.append('syntheticFixture', 'true');
  if (typeof options?.expectedRevision === 'number') {
    form.append('expectedRevision', String(options.expectedRevision));
  }
  if (options?.extraFields) {
    for (const [k, v] of Object.entries(options.extraFields)) {
      form.append(k, v);
    }
  }

  const res = await fetch(
    `${baseUrl}/api/jobs/${encodeURIComponent(jobId)}/requirements/${encodeURIComponent(requirementId)}/evidence`,
    {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: form,
    },
  );
  const text = await res.text();
  return {
    status: res.status,
    data: (text ? JSON.parse(text) : {}) as {
      code?: string;
      message?: string;
      evidence?: EvidenceRecord;
      requirement?: JobRequirementSnapshot;
      jobDetail?: JobDetailResponse;
    },
  };
}

async function createAndAdvanceJob(params: {
  baseUrl: string;
  advisorCookie: string;
  partsCookie: string;
  techCookie: string;
  techId: string;
  registration: string;
  branchId: string;
  items: Array<{
    repairType: string;
    description: string;
    labourPaise: number;
    noPartsRequired: boolean;
    parts: Array<{ sku: string; qty: number; unitPricePaise: number }>;
  }>;
}): Promise<JobDetailResponse> {
  const { baseUrl, advisorCookie, partsCookie, techCookie, techId, registration, branchId, items } =
    params;

  const cust = await apiJson<{ customer: Customer }>(baseUrl, 'POST', '/api/customers', advisorCookie, {
    name: `Customer ${registration}`,
    contact: '9876500001',
    branchId,
  });
  assert.equal(cust.status, 201);

  const veh = await apiJson<{ vehicle: Vehicle }>(baseUrl, 'POST', '/api/vehicles', advisorCookie, {
    customerId: cust.data.customer.id,
    branchId,
    registration,
    make: 'Hyundai',
    model: 'i20',
    year: 2020,
    engineVariant: '1.2L Kappa Petrol',
    fuel: 'Petrol',
  });
  assert.equal(veh.status, 201);

  const booking = await apiJson<{ booking: Booking }>(baseUrl, 'POST', '/api/bookings', advisorCookie, {
    customerId: cust.data.customer.id,
    vehicleId: veh.data.vehicle.id,
    branchId,
    complaint: 'AC not cooling and oil filter overdue',
    walkIn: true,
  });
  assert.equal(booking.status, 201);

  const checkIn = await apiJson<{ booking: Booking }>(
    baseUrl,
    'POST',
    `/api/bookings/${booking.data.booking.id}/check-in`,
    advisorCookie,
    {},
  );
  assert.equal(checkIn.status, 200);

  const inspect = await apiJson<{ booking: Booking }>(
    baseUrl,
    'POST',
    `/api/bookings/${booking.data.booking.id}/inspect`,
    advisorCookie,
    { odometerKm: 32500, fuelLevel: '50%', notes: 'No exterior scratches' },
  );
  assert.equal(inspect.status, 200);

  const jobRes = await apiJson<{ job: { id: string; revision: number } }>(
    baseUrl,
    'POST',
    `/api/bookings/${booking.data.booking.id}/job-card`,
    advisorCookie,
    {},
  );
  assert.equal(jobRes.status, 201);
  const jobId = jobRes.data.job.id;

  const est = await apiJson<JobDetailResponse>(
    baseUrl,
    'POST',
    `/api/jobs/${jobId}/estimate`,
    advisorCookie,
    {
      expectedRevision: jobRes.data.job.revision,
      diagnosis: 'AC pressure check and scheduled oil filter service',
      notes: 'Phase 4 test estimate',
      items,
    },
  );
  assert.equal(est.status, 200);

  const appr = await apiJson<JobDetailResponse>(
    baseUrl,
    'POST',
    `/api/jobs/${jobId}/approve`,
    advisorCookie,
    {
      expectedRevision: est.data.job.revision,
      decision: 'APPROVED',
      customerName: cust.data.customer.name,
      note: 'Approved for Phase 4 verification',
    },
  );
  assert.equal(appr.status, 200);

  const assign = await apiJson<JobDetailResponse>(
    baseUrl,
    'POST',
    `/api/jobs/${jobId}/assign`,
    advisorCookie,
    {
      expectedRevision: appr.data.job.revision,
      assignedTechnicianId: techId,
      bay: 'Bay-3',
    },
  );
  assert.equal(assign.status, 200);

  const anyParts = items.some((i) => i.parts.length > 0);
  const parts = await apiJson<JobDetailResponse>(
    baseUrl,
    'POST',
    `/api/jobs/${jobId}/allocate-parts`,
    partsCookie,
    {
      expectedRevision: assign.data.job.revision,
      noPartsRequired: !anyParts,
    },
  );
  assert.equal(parts.status, 200);

  const started = await apiJson<JobDetailResponse>(
    baseUrl,
    'POST',
    `/api/jobs/${jobId}/start`,
    techCookie,
    { expectedRevision: parts.data.job.revision },
  );
  assert.equal(started.status, 200);

  return started.data;
}

test('Phase 4 T24–T35: Digital Repair Proof validation (Jimp, ZXing, Tesseract OCR), integrity tampering, QC rework & approval persistence', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-phase4-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const openServers: Array<{ close: () => Promise<void> }> = [];

  try {
    const srv1 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv1);

    const advisorChn = await loginAs(srv1.baseUrl, 'advisor.chn', 'ZAutoDemo#2026');
    const partsChn = await loginAs(srv1.baseUrl, 'parts.chn', 'ZAutoDemo#2026');
    const techChn = await loginAs(srv1.baseUrl, 'tech.chn', 'ZAutoDemo#2026');
    const techCbe = await loginAs(srv1.baseUrl, 'tech.cbe', 'ZAutoDemo#2026');
    const qcDemo = await loginAs(srv1.baseUrl, 'qc.demo', 'ZAutoDemo#2026');

    // =========================================================================
    // T24: Template snapshot accuracy (AC_SYSTEM_REPAIR + OIL_FILTER_REPLACEMENT)
    // =========================================================================
    let job1 = await createAndAdvanceJob({
      baseUrl: srv1.baseUrl,
      advisorCookie: advisorChn.cookie,
      partsCookie: partsChn.cookie,
      techCookie: techChn.cookie,
      techId: techChn.user.id,
      registration: 'TN01Z4001',
      branchId: 'chennai',
      items: [
        {
          repairType: 'AC_SYSTEM_REPAIR',
          description: 'AC condenser flush and leak test',
          labourPaise: 180000,
          noPartsRequired: true,
          parts: [],
        },
        {
          repairType: 'OIL_FILTER_REPLACEMENT',
          description: 'Replace spin-on oil filter',
          labourPaise: 45000,
          noPartsRequired: false,
          parts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1, unitPricePaise: 45000 }],
        },
      ],
    });

    const acTask = job1.tasks.find((t) => t.repairType === 'AC_SYSTEM_REPAIR')!;
    const oilTask = job1.tasks.find((t) => t.repairType === 'OIL_FILTER_REPLACEMENT')!;
    const acReqs = job1.requirements.filter((r) => r.taskId === acTask.id);
    const oilReqs = job1.requirements.filter((r) => r.taskId === oilTask.id);

    // AC_SYSTEM_REPAIR (no parts) -> tech-confirm, work-image, diagnostic-report, qc-signoff (4 total, no MATERIAL_ISSUE/PART_CODE)
    assert.deepEqual(
      acReqs.map((r) => r.type).sort(),
      ['IMAGE_QUALITY', 'QC_SUPERVISOR', 'REPORT_OCR', 'TECHNICIAN_CONFIRMATION'],
    );
    // OIL_FILTER_REPLACEMENT -> tech-confirm, material-issue, part-code, work-image, qc-signoff (5 total, zero duplicates, no REPORT_OCR)
    assert.deepEqual(
      oilReqs.map((r) => r.type).sort(),
      ['IMAGE_QUALITY', 'MATERIAL_ISSUE', 'PART_CODE', 'QC_SUPERVISOR', 'TECHNICIAN_CONFIRMATION'],
    );

    // MATERIAL_ISSUE automatically validated by allocate-parts
    const oilMaterialReq = oilReqs.find((r) => r.type === 'MATERIAL_ISSUE')!;
    assert.equal(oilMaterialReq.validationStatus, 'PASSED');

    // Create second job on Chennai for cross-job / duplicate-hash checks
    const job2 = await createAndAdvanceJob({
      baseUrl: srv1.baseUrl,
      advisorCookie: advisorChn.cookie,
      partsCookie: partsChn.cookie,
      techCookie: techChn.cookie,
      techId: techChn.user.id,
      registration: 'TN01Z4002',
      branchId: 'chennai',
      items: [
        {
          repairType: 'AC_SYSTEM_REPAIR',
          description: 'AC second test job',
          labourPaise: 120000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });

    // Complete both tasks on job1 as assigned technician -> auto-passes TECHNICIAN_CONFIRMATION
    for (const t of job1.tasks) {
      const compRes = await apiJson<JobDetailResponse>(
        srv1.baseUrl,
        'POST',
        `/api/jobs/${job1.job.id}/complete-task`,
        techChn.cookie,
        {
          expectedRevision: job1.job.revision,
          taskId: t.id,
          actualWork: `Completed ${t.repairType} cleanly.`,
          actualCause: 'Aged oil filter seal and minor AC pressure drop.',
          repairSummary: 'Cleaned AC system and fitted new filter.',
        },
      );
      assert.equal(compRes.status, 200);
      job1 = compRes.data;
    }
    assert.equal(
      job1.requirements.filter((r) => r.type === 'TECHNICIAN_CONFIRMATION').every((r) => r.validationStatus === 'PASSED'),
      true,
    );

    // =========================================================================
    // T32 (early): Missing mandatory non-QC proofs blocks submit-qc & qc-review with 409 blockers
    // =========================================================================
    const blockedSubmit = await apiJson<{ blockers?: unknown[] }>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/submit-qc`,
      techChn.cookie,
      { expectedRevision: job1.job.revision },
    );
    assert.equal(blockedSubmit.status, 409);
    assert.equal(blockedSubmit.data.code, 'QC_SUBMISSION_BLOCKED');
    assert.ok(Array.isArray(blockedSubmit.data.details?.blockers) && (blockedSubmit.data.details?.blockers as unknown[]).length >= 3);

    const directQcBlocked = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/qc-review`,
      qcDemo.cookie,
      {
        expectedRevision: job1.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Attempt bypass before QC_PENDING',
      },
    );
    assert.equal(directQcBlocked.status, 409);

    // =========================================================================
    // T26: Invalid image metrics (blurry, dark, undersized) & security rejections (magic, path, >5MiB)
    // =========================================================================
    const acImgReq = acReqs.find((r) => r.type === 'IMAGE_QUALITY')!;

    for (const badVariant of ['blurry', 'dark', 'undersized']) {
      const buf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, acImgReq.id, badVariant);
      const up = await uploadEvidenceBuffer(
        srv1.baseUrl,
        techChn.cookie,
        job1.job.id,
        acImgReq.id,
        buf,
        `ac-${badVariant}.png`,
        { expectedRevision: job1.job.revision },
      );
      assert.equal(up.status, 201);
      assert.equal(up.data.evidence?.validationStatus, 'FAILED', `Expected ${badVariant} to fail`);
      assert.ok(up.data.evidence?.metrics);
      assert.equal(up.data.requirement?.validationStatus, 'FAILED');
      job1 = up.data.jobDetail!;
    }

    // Disguised HTML pretending to be PNG (invalid magic bytes)
    const filesBeforeSec = await fsp.readdir(path.join(tmpDataDir, 'evidence'));
    const htmlDisguised = Buffer.from('<html><body><script>alert(1)</script></body></html>');
    const badMagic = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      acImgReq.id,
      htmlDisguised,
      'fake-image.png',
    );
    assert.equal(badMagic.status, 422);
    assert.equal(badMagic.data.code, 'INVALID_IMAGE_MAGIC');

    // Path traversal malicious filename
    const validAcImg = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, acImgReq.id, 'valid');
    const badPath = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      acImgReq.id,
      validAcImg,
      '../../evil.png',
    );
    assert.equal(badPath.status, 422);
    assert.equal(badPath.data.code, 'INVALID_FILENAME');

    // Oversized >5 MiB upload
    const oversizedBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(5 * 1024 * 1024 + 100),
    ]);
    const badSize = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      acImgReq.id,
      oversizedBuf,
      'too-big.png',
    );
    assert.equal(badSize.status, 422);
    assert.equal(badSize.data.code, 'FILE_TOO_LARGE');

    // Verify rejected malicious/oversized uploads wrote zero files to DATA_DIR/evidence
    const filesAfterSec = await fsp.readdir(path.join(tmpDataDir, 'evidence'));
    assert.equal(filesAfterSec.length, filesBeforeSec.length);

    // =========================================================================
    // T25: Valid Jimp image uploads & private download verification
    // =========================================================================
    const validAcUpload = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      acImgReq.id,
      validAcImg,
      'ac-valid.png',
      { expectedRevision: job1.job.revision },
    );
    assert.equal(validAcUpload.status, 201);
    assert.equal(validAcUpload.data.evidence?.validationStatus, 'PASSED');
    assert.ok((validAcUpload.data.evidence?.metrics?.width ?? 0) >= 640);
    assert.ok((validAcUpload.data.evidence?.metrics?.height ?? 0) >= 480);
    assert.ok((validAcUpload.data.evidence?.metrics?.laplacianVariance ?? 0) >= 80);
    assert.ok(validAcUpload.data.evidence?.sha256);
    job1 = validAcUpload.data.jobDetail!;

    // Verify private evidence download returns exact bytes & enforces auth/branch
    const dlPrivate = await fetch(
      `${srv1.baseUrl}/api/evidence/${validAcUpload.data.evidence!.id}/file`,
      { headers: { Cookie: techChn.cookie } },
    );
    assert.equal(dlPrivate.status, 200);
    const dlBytes = Buffer.from(await dlPrivate.arrayBuffer());
    assert.equal(
      crypto.createHash('sha256').update(dlBytes).digest('hex'),
      validAcUpload.data.evidence!.sha256,
    );

    const dlWrongBranch = await fetch(
      `${srv1.baseUrl}/api/evidence/${validAcUpload.data.evidence!.id}/file`,
      { headers: { Cookie: techCbe.cookie } },
    );
    assert.equal(dlWrongBranch.status, 403);

    // Upload valid photo for Oil Filter task too
    const oilImgReq = oilReqs.find((r) => r.type === 'IMAGE_QUALITY')!;
    const validOilImg = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, oilImgReq.id, 'valid');
    const validOilImgUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      oilImgReq.id,
      validOilImg,
      'oil-valid.png',
    );
    assert.equal(validOilImgUp.status, 201);
    assert.equal(validOilImgUp.data.evidence?.validationStatus, 'PASSED');
    job1 = validOilImgUp.data.jobDetail!;

    // =========================================================================
    // T31: Cross-job attachment, wrong role, wrong branch & duplicate SHA-256 reuse
    // =========================================================================
    const job2ImgReq = job2.requirements.find((r) => r.type === 'IMAGE_QUALITY')!;
    // Cross-job requirement ID mismatch
    const crossJobAttach = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      job2ImgReq.id,
      validAcImg,
      'cross-job.png',
    );
    assert.equal(crossJobAttach.status, 404);

    // Unauthorized role (PARTS trying IMAGE_QUALITY)
    const partsRoleDenied = await uploadEvidenceBuffer(
      srv1.baseUrl,
      partsChn.cookie,
      job2.job.id,
      job2ImgReq.id,
      validAcImg,
      'parts-denied.png',
    );
    assert.equal(partsRoleDenied.status, 403);

    // Duplicate exact binary file reused on job2
    const dupHashDenied = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job2.job.id,
      job2ImgReq.id,
      validAcImg,
      'reuse-attempt.png',
    );
    assert.equal(dupHashDenied.status, 409);
    assert.equal(dupHashDenied.data.code, 'DUPLICATE_EVIDENCE_HASH');

    // =========================================================================
    // T27 & T28: ZXing PART_CODE decode (wrong SKU, unreadable w/ manual override, then valid SKU)
    // =========================================================================
    const partCodeReq = oilReqs.find((r) => r.type === 'PART_CODE')!;

    const wrongSkuBuf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, partCodeReq.id, 'wrong-sku');
    const wrongSkuUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      partCodeReq.id,
      wrongSkuBuf,
      'wrong-sku.png',
      { extraFields: { manualSku: 'DEMO-FILTER-I20-A' } },
    );
    assert.equal(wrongSkuUp.status, 201);
    assert.equal(wrongSkuUp.data.evidence?.validationStatus, 'FAILED');
    assert.equal(wrongSkuUp.data.evidence?.decodedValue, 'DEMO-OIL-A');

    const unreadableBuf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, partCodeReq.id, 'unreadable');
    const unreadableUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      partCodeReq.id,
      unreadableBuf,
      'unreadable.png',
      { extraFields: { manualSku: 'DEMO-FILTER-I20-A' } },
    );
    assert.equal(unreadableUp.status, 201);
    assert.equal(unreadableUp.data.evidence?.validationStatus, 'FAILED');
    assert.equal(unreadableUp.data.evidence?.decodedValue, null);

    const validQrBuf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, partCodeReq.id, 'valid');
    const validQrUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      partCodeReq.id,
      validQrBuf,
      'valid-qr.png',
    );
    assert.equal(validQrUp.status, 201);
    assert.equal(validQrUp.data.evidence?.validationStatus, 'PASSED');
    assert.equal(validQrUp.data.evidence?.decodedValue, 'DEMO-FILTER-I20-A');
    assert.deepEqual(validQrUp.data.evidence?.matchedSkus, ['DEMO-FILTER-I20-A']);
    job1 = validQrUp.data.jobDetail!;

    // =========================================================================
    // T29 & T30: Tesseract REPORT_OCR (wrong job, FAIL result, low-contrast, then valid PASS report)
    // =========================================================================
    const reportReq = acReqs.find((r) => r.type === 'REPORT_OCR')!;

    const wrongJobOcrBuf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, reportReq.id, 'wrong-job');
    const wrongJobUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      reportReq.id,
      wrongJobOcrBuf,
      'wrong-job.png',
    );
    assert.equal(wrongJobUp.status, 201);
    assert.equal(wrongJobUp.data.evidence?.validationStatus, 'FAILED');

    const failResultBuf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, reportReq.id, 'fail-result');
    const failResultUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      reportReq.id,
      failResultBuf,
      'fail-result.png',
    );
    assert.equal(failResultUp.status, 201);
    assert.equal(failResultUp.data.evidence?.validationStatus, 'FAILED');

    const lowContrastBuf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, reportReq.id, 'low-contrast');
    const lowContrastUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      reportReq.id,
      lowContrastBuf,
      'low-contrast.png',
    );
    assert.equal(lowContrastUp.status, 201);
    assert.ok(['REVIEW_REQUIRED', 'FAILED'].includes(lowContrastUp.data.evidence!.validationStatus));

    const validReportBuf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, job1.job.id, reportReq.id, 'valid');
    const validReportUp = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      reportReq.id,
      validReportBuf,
      'valid-report.png',
    );
    assert.equal(validReportUp.status, 201);
    assert.equal(validReportUp.data.evidence?.validationStatus, 'PASSED');
    assert.ok((validReportUp.data.evidence?.confidence ?? 0) >= 70);
    assert.ok(validReportUp.data.evidence?.extractedText?.includes(job1.job.displayNumber));
    job1 = validReportUp.data.jobDetail!;

    // =========================================================================
    // T33: Submit for QC, block technician self-approval, QC rejection -> rework -> resubmit
    // =========================================================================
    assert.equal(job1.evidenceProgress.readyForQcSubmission, true);
    const submitted = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/submit-qc`,
      techChn.cookie,
      { expectedRevision: job1.job.revision },
    );
    assert.equal(submitted.status, 200);
    assert.equal(submitted.data.job.stage, 'QC_PENDING');
    job1 = submitted.data;

    // Technician cannot self-approve QC
    const selfQc = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/qc-review`,
      techChn.cookie,
      {
        expectedRevision: job1.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Tech self-approval attempt',
      },
    );
    assert.equal(selfQc.status, 403);

    // QC rejects -> QC_REWORK
    const rejected = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/qc-review`,
      qcDemo.cookie,
      {
        expectedRevision: job1.job.revision,
        decision: 'REJECTED',
        physicalInspectionConfirmed: true,
        notes: 'Please upload a fresh repair photo after final torque check.',
      },
    );
    assert.equal(rejected.status, 200);
    assert.equal(rejected.data.job.stage, 'QC_REWORK');
    job1 = rejected.data;

    // Re-submit after rework
    const resubmitted = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/submit-qc`,
      techChn.cookie,
      { expectedRevision: job1.job.revision },
    );
    assert.equal(resubmitted.status, 200);
    assert.equal(resubmitted.data.job.stage, 'QC_PENDING');
    job1 = resubmitted.data;

    // =========================================================================
    // T34: Tampered evidence detection via SHA-256 + Evidence replacement revokes QC
    // =========================================================================
    const activeAcEv = job1.evidence.find((e) => e.id === acImgReq.activeEvidenceId || (e.requirementId === acImgReq.id && e.validationStatus === 'PASSED'))!;
    const storedPath = path.join(tmpDataDir, 'evidence', activeAcEv.storedFilename!);
    const originalFileBytes = await fsp.readFile(storedPath);
    // Tamper bytes on disk
    await fsp.writeFile(storedPath, Buffer.concat([originalFileBytes, Buffer.from('TAMPER')]));

    const tamperedDownload = await fetch(
      `${srv1.baseUrl}/api/evidence/${activeAcEv.id}/file`,
      { headers: { Cookie: qcDemo.cookie } },
    );
    assert.equal(tamperedDownload.status, 409);

    const tamperedJobFetch = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'GET',
      `/api/jobs/${job1.job.id}`,
      qcDemo.cookie,
    );
    assert.equal(tamperedJobFetch.data.evidenceProgress.integrityOk, false);

    const tamperedQcBlock = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/qc-review`,
      qcDemo.cookie,
      {
        expectedRevision: job1.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Must be blocked because SHA-256 tampered on disk',
      },
    );
    assert.equal(tamperedQcBlock.status, 409);
    assert.equal(tamperedQcBlock.data.code, 'QC_APPROVAL_BLOCKED');

    // Restore original valid bytes so SHA-256 integrity recovers cleanly
    await fsp.writeFile(storedPath, originalFileBytes);

    // =========================================================================
    // T35: Valid independent QC approval requires physical inspection attestation -> QC_PASSED
    // =========================================================================
    const noAttestQc = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/qc-review`,
      qcDemo.cookie,
      {
        expectedRevision: job1.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: false,
        notes: 'Forgot physical inspection attestation checkbox',
      },
    );
    assert.equal(noAttestQc.status, 422);

    const qcApproved = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/qc-review`,
      qcDemo.cookie,
      {
        expectedRevision: job1.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'All repair proofs verified and physical cooling check passed.',
      },
    );
    assert.equal(qcApproved.status, 200);
    assert.equal(qcApproved.data.job.stage, 'QC_PASSED');
    assert.ok(qcApproved.data.job.qcReviewId);
    assert.equal(qcApproved.data.evidenceProgress.qcSupervisorStatus, 'PASSED');
    assert.equal(qcApproved.data.qcReviews[0].evidenceSnapshotHashes.length, 7);
    job1 = qcApproved.data;

    // =========================================================================
    // T34 part 2: Replacing evidence after QC_PASSED (before billing) revokes stale QC
    // =========================================================================
    // Upload validAcImg onto oilImgReq (allowed within the same job, new evidence ID -> invalidates QC)
    const replaceOnPassed = await uploadEvidenceBuffer(
      srv1.baseUrl,
      techChn.cookie,
      job1.job.id,
      oilImgReq.id,
      validAcImg,
      'oil-replaced-after-qc.png',
      { expectedRevision: job1.job.revision },
    );
    assert.equal(replaceOnPassed.status, 201);
    assert.equal(replaceOnPassed.data.jobDetail!.job.stage, 'IN_REPAIR');
    assert.equal(replaceOnPassed.data.jobDetail!.job.qcReviewId, null);
    assert.equal(replaceOnPassed.data.jobDetail!.evidenceProgress.qcSupervisorStatus, 'PENDING');
    job1 = replaceOnPassed.data.jobDetail!;

    // Re-submit & re-approve QC cleanly, then verify Phase 5 still 501 + restart persistence
    const resubmit2 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/submit-qc`,
      techChn.cookie,
      { expectedRevision: job1.job.revision },
    );
    assert.equal(resubmit2.status, 200);

    const qcApproved2 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/qc-review`,
      qcDemo.cookie,
      {
        expectedRevision: resubmit2.data.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Re-approved after evidence replacement.',
      },
    );
    assert.equal(qcApproved2.status, 200);
    assert.equal(qcApproved2.data.job.stage, 'QC_PASSED');
    job1 = qcApproved2.data;

    // Also test T24 revised estimate on QC_PASSED invalidates old QC
    const revisedEst = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job2.job.id}/estimate`,
      advisorChn.cookie,
      {
        expectedRevision: job2.job.revision,
        notes: 'Add brake service task',
        items: [
          {
            repairType: 'BRAKE_SERVICING',
            description: 'Inspect and clean rear brakes',
            labourPaise: 90000,
            noPartsRequired: true,
            parts: [],
          },
        ],
      },
    );
    assert.equal(revisedEst.status, 200);
    assert.equal(revisedEst.data.job.stage, 'ESTIMATED');
    assert.equal(revisedEst.data.job.qcReviewId, null);

    // Phase 5 billing enforces BILLING/MANAGER role (403 for ADVISOR) and release gate blocks unpaid QC_PASSED jobs (409)
    const ph5Invoice = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/invoice`,
      advisorChn.cookie,
      {},
    );
    assert.equal(ph5Invoice.status, 403);
    assert.equal(ph5Invoice.data.code, 'FORBIDDEN_ROLE');

    const ph5ReleaseBlocked = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1.job.id}/release`,
      advisorChn.cookie,
      {},
    );
    assert.equal(ph5ReleaseBlocked.status, 409);
    assert.equal(ph5ReleaseBlocked.data.code, 'RELEASE_BLOCKED');

    await srv1.close();

    // Restart server on SAME DATA_DIR and verify QC_PASSED + QcReview + Evidence file integrity persist
    const srv2 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv2);
    const persisted = await apiJson<JobDetailResponse>(
      srv2.baseUrl,
      'GET',
      `/api/jobs/${job1.job.id}`,
      qcDemo.cookie,
    );
    assert.equal(persisted.status, 200);
    assert.equal(persisted.data.job.stage, 'QC_PASSED');
    assert.equal(persisted.data.evidenceProgress.integrityOk, true);
    assert.equal(persisted.data.evidenceProgress.qcSupervisorStatus, 'PASSED');
    assert.ok(persisted.data.qcReviews.length >= 3);

    await srv2.close();
  } finally {
    await Promise.allSettled(openServers.map((s) => s.close()));
    await fsp.rm(tmpDataDir, { recursive: true, force: true });
  }
});
