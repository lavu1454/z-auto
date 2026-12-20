import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import type { EmbeddingComputeFn } from '../src/server/knowledge.ts';
import type {
  Booking,
  Customer,
  DashboardSummaryResponse,
  EvidenceRecord,
  FeedbackRecord,
  JobDetailResponse,
  JobRequirementSnapshot,
  PublicUser,
  ReleaseGateStatus,
  RepairCase,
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
): Promise<{
  status: number;
  data: T & { code?: string; message?: string; details?: Record<string, unknown> };
}> {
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
  expectedRevision?: number,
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
  if (typeof expectedRevision === 'number') {
    form.append('expectedRevision', String(expectedRevision));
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

async function createVehicleAndReachInRepair(params: {
  baseUrl: string;
  advisorCookie: string;
  partsCookie: string;
  techCookie: string;
  techId: string;
  branchId: string;
  registration: string;
  complaint: string;
  items: Array<{
    repairType: string;
    description: string;
    labourPaise: number;
    noPartsRequired: boolean;
    parts: Array<{ sku: string; qty: number; unitPricePaise: number }>;
  }>;
  customerId?: string;
  vehicleId?: string;
  repeatOfJobId?: string;
}): Promise<JobDetailResponse> {
  let customerId = params.customerId;
  if (!customerId) {
    const custRes = await apiJson<{ customer: Customer }>(
      params.baseUrl,
      'POST',
      '/api/customers',
      params.advisorCookie,
      {
        name: `Cust-${params.registration}`,
        contact: `+91-98765-${params.registration.slice(-5)}`,
        branchId: params.branchId,
      },
    );
    assert.equal(custRes.status, 201);
    customerId = custRes.data.customer.id;
  }

  let vehicleId = params.vehicleId;
  if (!vehicleId) {
    const vehRes = await apiJson<{ vehicle: Vehicle }>(
      params.baseUrl,
      'POST',
      '/api/vehicles',
      params.advisorCookie,
      {
        customerId,
        branchId: params.branchId,
        registration: params.registration,
        make: 'Hyundai',
        model: 'i20',
        year: 2021,
        engineVariant: '1.2L Kappa Petrol',
        fuel: 'Petrol',
      },
    );
    assert.equal(vehRes.status, 201);
    vehicleId = vehRes.data.vehicle.id;
  }

  const bookingRes = await apiJson<{ booking: Booking }>(
    params.baseUrl,
    'POST',
    '/api/bookings',
    params.advisorCookie,
    {
      customerId,
      vehicleId,
      branchId: params.branchId,
      complaint: params.complaint,
      walkIn: true,
      repeatOfJobId: params.repeatOfJobId,
    },
  );
  assert.equal(bookingRes.status, 201);
  const bookingId = bookingRes.data.booking.id;

  const checkIn = await apiJson<{ booking: Booking }>(
    params.baseUrl,
    'POST',
    `/api/bookings/${bookingId}/check-in`,
    params.advisorCookie,
    {},
  );
  assert.equal(checkIn.status, 200);

  const inspect = await apiJson<{ booking: Booking }>(
    params.baseUrl,
    'POST',
    `/api/bookings/${bookingId}/inspect`,
    params.advisorCookie,
    {
      odometerKm: 36420,
      fuelLevel: 'Half',
      notes: 'Intake inspection complete.',
    },
  );
  assert.equal(inspect.status, 200);

  const createJob = await apiJson<{ job: { id: string; revision: number } }>(
    params.baseUrl,
    'POST',
    `/api/bookings/${bookingId}/job-card`,
    params.advisorCookie,
    {},
  );
  assert.equal(createJob.status, 201);
  const jobId = createJob.data.job.id;

  const est = await apiJson<JobDetailResponse>(
    params.baseUrl,
    'POST',
    `/api/jobs/${jobId}/estimate`,
    params.advisorCookie,
    {
      expectedRevision: createJob.data.job.revision,
      diagnosis: 'Verified workshop diagnostic inspection findings',
      dtc: ['P0532'],
      notes: 'Initial Phase 5 test estimate',
      items: params.items,
    },
  );
  assert.equal(est.status, 200);

  const approve = await apiJson<JobDetailResponse>(
    params.baseUrl,
    'POST',
    `/api/jobs/${jobId}/approve`,
    params.advisorCookie,
    {
      expectedRevision: est.data.job.revision,
      decision: 'APPROVED',
      customerName: `Cust-${params.registration}`,
      note: 'Approved by customer',
    },
  );
  assert.equal(approve.status, 200);

  const assign = await apiJson<JobDetailResponse>(
    params.baseUrl,
    'POST',
    `/api/jobs/${jobId}/assign`,
    params.advisorCookie,
    {
      expectedRevision: approve.data.job.revision,
      assignedTechnicianId: params.techId,
      bay: 'Bay-3',
    },
  );
  assert.equal(assign.status, 200);

  const needsParts = params.items.some((i) => !i.noPartsRequired && i.parts.length > 0);
  const alloc = await apiJson<JobDetailResponse>(
    params.baseUrl,
    'POST',
    `/api/jobs/${jobId}/allocate-parts`,
    params.partsCookie,
    {
      expectedRevision: assign.data.job.revision,
      noPartsRequired: !needsParts,
    },
  );
  assert.equal(alloc.status, 200);

  const start = await apiJson<JobDetailResponse>(
    params.baseUrl,
    'POST',
    `/api/jobs/${jobId}/start`,
    params.techCookie,
    { expectedRevision: alloc.data.job.revision },
  );
  assert.equal(start.status, 200);
  return start.data;
}

async function completeTasksUploadEvidenceAndPassQc(params: {
  baseUrl: string;
  techCookie: string;
  qcCookie: string;
  initialDetail: JobDetailResponse;
  actualCause: string;
  repairSummary: string;
}): Promise<JobDetailResponse> {
  let detail = params.initialDetail;

  for (const task of detail.tasks) {
    const done = await apiJson<JobDetailResponse>(
      params.baseUrl,
      'POST',
      `/api/jobs/${detail.job.id}/complete-task`,
      params.techCookie,
      {
        expectedRevision: detail.job.revision,
        taskId: task.id,
        actualWork: `Completed ${task.repairType} with verified measurements`,
        actualCause: params.actualCause,
        repairSummary: params.repairSummary,
      },
    );
    assert.equal(done.status, 200);
    detail = done.data;
  }

  for (const reqItem of detail.requirements) {
    if (
      reqItem.type === 'QC_SUPERVISOR' ||
      reqItem.type === 'MATERIAL_ISSUE' ||
      reqItem.type === 'TECHNICIAN_CONFIRMATION'
    ) {
      continue;
    }
    const buf = await fetchFixtureBuffer(
      params.baseUrl,
      params.techCookie,
      detail.job.id,
      reqItem.id,
      'valid',
    );
    const up = await uploadEvidenceBuffer(
      params.baseUrl,
      params.techCookie,
      detail.job.id,
      reqItem.id,
      buf,
      `${reqItem.requirementKey.toLowerCase()}.png`,
      detail.job.revision,
    );
    assert.equal(
      up.status,
      201,
      `Expected evidence upload 201 for ${reqItem.type}: ${up.data.message}`,
    );
    assert.equal(up.data.requirement?.validationStatus, 'PASSED');
    detail = up.data.jobDetail!;
  }

  const submitQc = await apiJson<JobDetailResponse>(
    params.baseUrl,
    'POST',
    `/api/jobs/${detail.job.id}/submit-qc`,
    params.techCookie,
    { expectedRevision: detail.job.revision },
  );
  assert.equal(submitQc.status, 200);

  const qcPass = await apiJson<JobDetailResponse>(
    params.baseUrl,
    'POST',
    `/api/jobs/${detail.job.id}/qc-review`,
    params.qcCookie,
    {
      expectedRevision: submitQc.data.job.revision,
      decision: 'APPROVED',
      physicalInspectionConfirmed: true,
      notes: 'Independent physical verification & digital proof hashes confirmed.',
    },
  );
  assert.equal(qcPass.status, 200);
  assert.equal(qcPass.data.job.stage, 'QC_PASSED');
  return qcPass.data;
}

test('Phase 5 (Consumables + T36-T43): billing, manual payment, release gate, verified knowledge feedback, repeat flagging & persistence', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-phase5-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const openServers: Array<{ close: () => Promise<void> }> = [];

  try {
    const srv1 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv1);

    const advisorChn = await loginAs(srv1.baseUrl, 'advisor.chn', 'ZAutoDemo#2026');
    const techChn = await loginAs(srv1.baseUrl, 'tech.chn', 'ZAutoDemo#2026');
    const partsChn = await loginAs(srv1.baseUrl, 'parts.chn', 'ZAutoDemo#2026');
    const qcDemo = await loginAs(srv1.baseUrl, 'qc.demo', 'ZAutoDemo#2026');
    const billingChn = await loginAs(srv1.baseUrl, 'billing.chn', 'ZAutoDemo#2026');
    const manager = await loginAs(srv1.baseUrl, 'manager.demo', 'ZAutoDemo#2026');
    const advisorCbe = await loginAs(srv1.baseUrl, 'advisor.cbe', 'ZAutoDemo#2026');

    // =========================================================================
    // Pre-check: Consumable tasks retain MATERIAL_ISSUE and omit PART_CODE
    // =========================================================================
    const consumableJob = await createVehicleAndReachInRepair({
      baseUrl: srv1.baseUrl,
      advisorCookie: advisorChn.cookie,
      partsCookie: partsChn.cookie,
      techCookie: techChn.cookie,
      techId: techChn.user.id,
      branchId: 'chennai',
      registration: 'TN09OIL1001',
      complaint: 'Engine oil overdue and dirty filter service requested',
      items: [
        {
          repairType: 'ENGINE_OIL_REPLACEMENT',
          description: 'Replace synthetic engine oil (consumable)',
          labourPaise: 65050,
          noPartsRequired: false,
          parts: [{ sku: 'DEMO-OIL-A', qty: 1, unitPricePaise: 145025 }],
        },
      ],
    });
    const oilReqs = consumableJob.requirements.map((r) => r.type);
    assert.ok(
      oilReqs.includes('MATERIAL_ISSUE'),
      'Consumable ENGINE_OIL_REPLACEMENT must retain mandatory MATERIAL_ISSUE requirement',
    );
    assert.ok(
      !oilReqs.includes('PART_CODE'),
      'Consumable no-barcode exception omits PART_CODE only, never MATERIAL_ISSUE',
    );
    const matReq = consumableJob.requirements.find((r) => r.type === 'MATERIAL_ISSUE')!;
    assert.equal(matReq.validationStatus, 'PASSED');

    // =========================================================================
    // T36: Billing preconditions & RBAC (before QC_PASSED + wrong role)
    // =========================================================================
    const preQcInvoice = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${consumableJob.job.id}/invoice`,
      billingChn.cookie,
      { expectedRevision: consumableJob.job.revision },
    );
    assert.equal(preQcInvoice.status, 409);
    assert.equal(preQcInvoice.data.code, 'INVALID_STAGE');

    const nonBillingInvoice = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${consumableJob.job.id}/invoice`,
      techChn.cookie,
      { expectedRevision: consumableJob.job.revision },
    );
    assert.equal(nonBillingInvoice.status, 403);
    assert.equal(nonBillingInvoice.data.code, 'FORBIDDEN_ROLE');

    // =========================================================================
    // Create primary AC + consumable job and pass independent QC
    // =========================================================================
    const job1InRepair = await createVehicleAndReachInRepair({
      baseUrl: srv1.baseUrl,
      advisorCookie: advisorChn.cookie,
      partsCookie: partsChn.cookie,
      techCookie: techChn.cookie,
      techId: techChn.user.id,
      branchId: 'chennai',
      registration: 'TN09AC5001',
      complaint:
        'Air conditioner blows warm air in stop-and-go traffic and cooling drops rapidly',
      items: [
        {
          repairType: 'AC_SYSTEM_REPAIR',
          description: 'Diagnose AC pressure, replace condenser O-ring and recharge refrigerant',
          labourPaise: 185075,
          noPartsRequired: true,
          parts: [],
        },
        {
          repairType: 'ENGINE_OIL_REPLACEMENT',
          description: 'Drain and refill 5W-30 synthetic oil',
          labourPaise: 50025,
          noPartsRequired: false,
          parts: [{ sku: 'DEMO-OIL-A', qty: 1, unitPricePaise: 139950 }],
        },
      ],
    });

    const job1QcPassed = await completeTasksUploadEvidenceAndPassQc({
      baseUrl: srv1.baseUrl,
      techCookie: techChn.cookie,
      qcCookie: qcDemo.cookie,
      initialDetail: job1InRepair,
      actualCause: 'Perished AC condenser suction line O-ring causing slow refrigerant leak',
      repairSummary:
        'Replaced high-side O-ring seal, vacuum tested AC circuit, recharged R134a and changed engine oil.',
    });

    // Release attempt before invoice/payment must be blocked cleanly (409 RELEASE_BLOCKED)
    const unpaidReleaseAttempt = await apiJson<{
      code?: string;
      details?: { blockers?: Array<{ code: string }> };
    }>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/release`,
      advisorChn.cookie,
      { expectedRevision: job1QcPassed.job.revision },
    );
    assert.equal(unpaidReleaseAttempt.status, 409);
    assert.equal(unpaidReleaseAttempt.data.code, 'RELEASE_BLOCKED');
    const unpaidCodes = (unpaidReleaseAttempt.data.details?.blockers ?? []).map((b) => b.code);
    assert.ok(unpaidCodes.includes('MISSING_INVOICE'));

    // Cross-branch billing must be rejected (403 FORBIDDEN_BRANCH)
    const crossBranchInv = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/invoice`,
      advisorCbe.cookie,
      { expectedRevision: job1QcPassed.job.revision },
    );
    assert.equal(crossBranchInv.status, 403);

    // =========================================================================
    // T37: Generate persistent invoice in integer paise & record manual demo payment
    // =========================================================================
    const expectedTotalPaise = 185075 + 50025 + 139950; // 375050 paise = ₹3,750.50
    const invRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/invoice`,
      billingChn.cookie,
      {
        expectedRevision: job1QcPassed.job.revision,
        estimateVersion: job1QcPassed.job.estimate!.version,
      },
    );
    assert.equal(invRes.status, 201);
    assert.equal(invRes.data.job.stage, 'BILLED');
    assert.ok(invRes.data.invoice);
    assert.equal(invRes.data.invoice.totalPaise, expectedTotalPaise);
    assert.equal(invRes.data.invoice.labourTotalPaise, 235100);
    assert.equal(invRes.data.invoice.partsTotalPaise, 139950);
    assert.equal(invRes.data.invoice.paymentStatus, 'UNPAID');

    // Duplicate invoice blocked
    const dupInv = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/invoice`,
      billingChn.cookie,
      { expectedRevision: invRes.data.job.revision },
    );
    assert.equal(dupInv.status, 409);
    assert.equal(dupInv.data.code, 'DUPLICATE_INVOICE');

    // Wrong payment amount blocked (422)
    const wrongPay = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/payment`,
      billingChn.cookie,
      {
        expectedRevision: invRes.data.job.revision,
        invoiceId: invRes.data.invoice.id,
        estimateVersion: invRes.data.invoice.estimateVersion,
        amountPaise: expectedTotalPaise - 100,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: 'DEMO-PARTIAL-01',
      },
    );
    assert.equal(wrongPay.status, 422);
    assert.equal(wrongPay.data.code, 'INVALID_PAYMENT_AMOUNT');

    // Stale estimateVersion on payment blocked (409)
    const stalePay = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/payment`,
      billingChn.cookie,
      {
        expectedRevision: invRes.data.job.revision,
        invoiceId: invRes.data.invoice.id,
        estimateVersion: invRes.data.invoice.estimateVersion + 1,
        amountPaise: expectedTotalPaise,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: 'DEMO-STALE-01',
      },
    );
    assert.equal(stalePay.status, 409);
    assert.equal(stalePay.data.code, 'STALE_ESTIMATE_VERSION');

    // Valid manual demo payment (200)
    const payRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/payment`,
      billingChn.cookie,
      {
        expectedRevision: invRes.data.job.revision,
        invoiceId: invRes.data.invoice.id,
        estimateVersion: invRes.data.invoice.estimateVersion,
        amountPaise: expectedTotalPaise,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: 'DEMO-UPI-2026-5001',
      },
    );
    assert.equal(payRes.status, 200);
    assert.equal(payRes.data.job.stage, 'PAID');
    assert.equal(payRes.data.invoice?.paymentStatus, 'PAID');
    assert.equal(payRes.data.invoice?.syntheticManualPayment, true);
    assert.equal(payRes.data.invoice?.paidAmountPaise, expectedTotalPaise);

    // Duplicate payment blocked (409)
    const dupPay = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/payment`,
      billingChn.cookie,
      {
        expectedRevision: payRes.data.job.revision,
        amountPaise: expectedTotalPaise,
        paymentMethod: 'MANUAL_DEMO_CASH',
        paymentReference: 'DEMO-DUP-02',
      },
    );
    assert.equal(dupPay.status, 409);
    assert.equal(dupPay.data.code, 'DUPLICATE_PAYMENT');

    // =========================================================================
    // T38: Live SHA-256 tamper check blocks release gate & recovers when restored
    // =========================================================================
    const gateBefore = await apiJson<{ releaseStatus: ReleaseGateStatus }>(
      srv1.baseUrl,
      'GET',
      `/api/jobs/${job1QcPassed.job.id}/release-status`,
      advisorChn.cookie,
    );
    assert.equal(gateBefore.status, 200);
    assert.equal(gateBefore.data.releaseStatus.eligibleForRelease, true);
    assert.equal(gateBefore.data.releaseStatus.checks.evidenceIntegrityValid, true);

    const fileBackedEv = payRes.data.evidence.find((e) => Boolean(e.storedFilename))!;
    assert.ok(fileBackedEv.storedFilename);
    const evFilePath = path.join(tmpDataDir, 'evidence', fileBackedEv.storedFilename);
    const originalEvBytes = await fsp.readFile(evFilePath);
    await fsp.writeFile(evFilePath, Buffer.from('TAMPERED_BYTES_PHASE5'));

    const gateTampered = await apiJson<{ releaseStatus: ReleaseGateStatus }>(
      srv1.baseUrl,
      'GET',
      `/api/jobs/${job1QcPassed.job.id}/release-status`,
      advisorChn.cookie,
    );
    assert.equal(gateTampered.status, 200);
    assert.equal(gateTampered.data.releaseStatus.eligibleForRelease, false);
    assert.equal(gateTampered.data.releaseStatus.checks.evidenceIntegrityValid, false);
    assert.ok(
      gateTampered.data.releaseStatus.blockers.some(
        (b) => b.code === 'EVIDENCE_INTEGRITY_FAILED',
      ),
    );

    const releaseTampered = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/release`,
      advisorChn.cookie,
      { expectedRevision: payRes.data.job.revision },
    );
    assert.equal(releaseTampered.status, 409);
    assert.equal(releaseTampered.data.code, 'RELEASE_BLOCKED');

    // Restore file bytes and verify gate recovers cleanly
    await fsp.writeFile(evFilePath, originalEvBytes);
    const gateRestored = await apiJson<{ releaseStatus: ReleaseGateStatus }>(
      srv1.baseUrl,
      'GET',
      `/api/jobs/${job1QcPassed.job.id}/release-status`,
      advisorChn.cookie,
    );
    assert.equal(gateRestored.status, 200);
    assert.equal(gateRestored.data.releaseStatus.eligibleForRelease, true);

    // =========================================================================
    // T39 & T40: Atomic delivery, idempotency, PII exclusion & BGE indexing
    // =========================================================================
    const releaseRes = await apiJson<
      JobDetailResponse & {
        idempotentReplay?: boolean;
        indexingResult?: { indexed: boolean; error?: string };
      }
    >(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/release`,
      advisorChn.cookie,
      {
        expectedRevision: payRes.data.job.revision,
        confirmation: 'Customer collected vehicle after road test and invoice receipt.',
      },
    );
    assert.equal(releaseRes.status, 200);
    assert.equal(releaseRes.data.job.stage, 'DELIVERED');
    assert.ok(releaseRes.data.delivery);
    assert.equal(releaseRes.data.idempotentReplay, false);
    assert.equal(releaseRes.data.indexingResult?.indexed, true);
    assert.ok(releaseRes.data.publishedCase);
    const publishedCaseId = releaseRes.data.publishedCase.id;
    assert.equal(releaseRes.data.publishedCase.source, 'WORKSHOP_JOB');
    assert.equal(releaseRes.data.publishedCase.sourceJobId, job1QcPassed.job.id);
    assert.equal(releaseRes.data.publishedCase.qualityStatus, 'QC_PASSED');
    assert.equal(releaseRes.data.publishedCase.indexStatus, 'INDEXED');
    assert.equal(releaseRes.data.publishedCase.eligibleForRetrieval, true);
    assert.equal(releaseRes.data.publishedCase.embeddingMetadata?.dimensions, 384);

    // Confirm no customer PII or vehicle registration appears anywhere in published RepairCase
    const serializedCase = JSON.stringify(releaseRes.data.publishedCase);
    assert.ok(!serializedCase.includes('Cust-TN09AC5001'));
    assert.ok(!serializedCase.includes('TN09AC5001'));
    assert.ok(!serializedCase.includes('+91-98765'));

    // Idempotent duplicate release attempt -> HTTP 200, zero duplicates created
    const replayRes = await apiJson<
      JobDetailResponse & { idempotentReplay?: boolean }
    >(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/release`,
      advisorChn.cookie,
      { expectedRevision: releaseRes.data.job.revision },
    );
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data.idempotentReplay, true);
    assert.equal(replayRes.data.delivery?.id, releaseRes.data.delivery.id);
    const snapAfterReplay = srv1.ctx.store.getSnapshot();
    assert.equal(
      snapAfterReplay.deliveries.filter((d) => d.jobId === job1QcPassed.job.id).length,
      1,
    );
    assert.equal(
      snapAfterReplay.invoices.filter((i) => i.jobId === job1QcPassed.job.id).length,
      1,
    );
    assert.equal(
      snapAfterReplay.repairCases.filter((c) => c.sourceJobId === job1QcPassed.job.id).length,
      1,
    );

    // =========================================================================
    // T41: New job card semantically retrieves the newly published case via BGE
    // =========================================================================
    const similarQueryJob = await createVehicleAndReachInRepair({
      baseUrl: srv1.baseUrl,
      advisorCookie: advisorChn.cookie,
      partsCookie: partsChn.cookie,
      techCookie: techChn.cookie,
      techId: techChn.user.id,
      branchId: 'chennai',
      registration: 'TN09AC5002',
      complaint:
        'Air conditioner blows warm air in traffic and cooling drops rapidly',
      items: [
        {
          repairType: 'AC_SYSTEM_REPAIR',
          description: 'Inspect AC system',
          labourPaise: 90000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });

    const similarRes = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${similarQueryJob.job.id}/similar-cases`,
      techChn.cookie,
      { expectedRevision: similarQueryJob.job.revision, threshold: 0.45, maxResults: 3 },
    );
    assert.equal(similarRes.status, 200);
    const matchedPublished = similarRes.data.matches.find(
      (m) => m.sourceJobId === job1QcPassed.job.id,
    );
    assert.ok(
      matchedPublished,
      `Expected newly published case ${publishedCaseId} in top-3 matches, got: ${similarRes.data.matches.map((m) => m.caseId).join(', ')}`,
    );
    assert.ok(matchedPublished.similarityScore > 0.7 && matchedPublished.similarityScore <= 1.0);

    // =========================================================================
    // T42: Repeat complaint on same vehicle -> MANAGER excludes prior case immediately
    // =========================================================================
    const repeatJob = await createVehicleAndReachInRepair({
      baseUrl: srv1.baseUrl,
      advisorCookie: advisorChn.cookie,
      partsCookie: partsChn.cookie,
      techCookie: techChn.cookie,
      techId: techChn.user.id,
      branchId: 'chennai',
      registration: 'TN09AC5001',
      customerId: job1QcPassed.customer.id,
      vehicleId: job1QcPassed.vehicle.id,
      repeatOfJobId: job1QcPassed.job.id,
      complaint: 'AC cooling dropped again 5 days after prior repair',
      items: [
        {
          repairType: 'AC_SYSTEM_REPAIR',
          description: 'Re-inspect AC circuit for secondary leak',
          labourPaise: 120000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });

    // Non-manager must be denied confirming repeat complaint (403)
    const techRepeatDenied = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${repeatJob.job.id}/confirm-repeat`,
      techChn.cookie,
      {
        expectedRevision: repeatJob.job.revision,
        previousJobId: job1QcPassed.job.id,
        reason: 'Unauthorized repeat confirmation',
      },
    );
    assert.equal(techRepeatDenied.status, 403);

    const mgrRepeat = await apiJson<
      JobDetailResponse & { flaggedCase: RepairCase | null }
    >(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${repeatJob.job.id}/confirm-repeat`,
      manager.cookie,
      {
        expectedRevision: repeatJob.job.revision,
        previousJobId: job1QcPassed.job.id,
        reason: 'Customer returned with warm AC air 5 days post-delivery',
      },
    );
    assert.equal(mgrRepeat.status, 200);
    assert.equal(mgrRepeat.data.job.repeatOfJobId, job1QcPassed.job.id);
    assert.equal(mgrRepeat.data.flaggedCase?.id, publishedCaseId);
    assert.equal(mgrRepeat.data.flaggedCase?.qualityStatus, 'UNDER_REVIEW');
    assert.equal(mgrRepeat.data.flaggedCase?.repeatComplaint, true);
    assert.equal(mgrRepeat.data.flaggedCase?.eligibleForRetrieval, false);
    assert.equal(mgrRepeat.data.flaggedCase?.indexStatus, 'EXCLUDED');
    // History preserved
    assert.ok(mgrRepeat.data.flaggedCase?.rootCause.includes('O-ring'));

    // Semantic search must now exclude the flagged case immediately
    const similarAfterRepeat = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${similarQueryJob.job.id}/similar-cases`,
      techChn.cookie,
      { expectedRevision: similarQueryJob.job.revision, threshold: 0.45, maxResults: 3 },
    );
    assert.equal(similarAfterRepeat.status, 200);
    assert.ok(
      !similarAfterRepeat.data.matches.some((m) => m.caseId === publishedCaseId),
      'Repeat-flagged case must be excluded from semantic search immediately',
    );

    // =========================================================================
    // T43: Post-delivery customer follow-up feedback & rejection on non-delivered jobs
    // =========================================================================
    const earlyFeedback = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${similarQueryJob.job.id}/feedback`,
      advisorChn.cookie,
      {
        comment: 'Too early for delivery feedback',
        rating: 5,
        repeatComplaint: false,
      },
    );
    assert.equal(earlyFeedback.status, 409);
    assert.equal(earlyFeedback.data.code, 'INVALID_STAGE');

    const fbRes = await apiJson<
      JobDetailResponse & { feedbackRecord: FeedbackRecord }
    >(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1QcPassed.job.id}/feedback`,
      advisorChn.cookie,
      {
        expectedRevision: releaseRes.data.job.revision,
        comment: 'Customer initially satisfied at follow-up call before compressor clutch issue emerged',
        rating: 4,
        repeatComplaint: false,
      },
    );
    assert.equal(fbRes.status, 201);
    assert.equal(fbRes.data.feedback.length, 1);
    assert.equal(fbRes.data.feedbackRecord.rating, 4);

    // =========================================================================
    // Pending-Index Resilience: delivery succeeds even if embedding model throws,
    // case remains PENDING & unsearchable until /retry-index succeeds
    // =========================================================================
    await srv1.close();

    const failingEmbedder: EmbeddingComputeFn = async () => {
      throw new Error('Simulated offline BGE failure during delivery');
    };
    const srvPending = await startTestHttpServer(tmpDataDir, cacheDir, failingEmbedder);
    openServers.push(srvPending);

    const billingPending = await loginAs(srvPending.baseUrl, 'billing.chn', 'ZAutoDemo#2026');
    const advisorPending = await loginAs(srvPending.baseUrl, 'advisor.chn', 'ZAutoDemo#2026');
    const techPending = await loginAs(srvPending.baseUrl, 'tech.chn', 'ZAutoDemo#2026');
    const qcPending = await loginAs(srvPending.baseUrl, 'qc.demo', 'ZAutoDemo#2026');

    const consumableQcPassed = await completeTasksUploadEvidenceAndPassQc({
      baseUrl: srvPending.baseUrl,
      techCookie: techPending.cookie,
      qcCookie: qcPending.cookie,
      initialDetail: consumableJob,
      actualCause: 'Degraded engine oil and clogged filter cartridge',
      repairSummary: 'Completed synthetic 5W-30 oil change and verified no sump leakage.',
    });
    const consInv = await apiJson<JobDetailResponse>(
      srvPending.baseUrl,
      'POST',
      `/api/jobs/${consumableQcPassed.job.id}/invoice`,
      billingPending.cookie,
      { expectedRevision: consumableQcPassed.job.revision },
    );
    assert.equal(consInv.status, 201);
    const consPay = await apiJson<JobDetailResponse>(
      srvPending.baseUrl,
      'POST',
      `/api/jobs/${consumableQcPassed.job.id}/payment`,
      billingPending.cookie,
      {
        expectedRevision: consInv.data.job.revision,
        amountPaise: consInv.data.invoice!.totalPaise,
        paymentMethod: 'MANUAL_DEMO_CARD',
        paymentReference: 'DEMO-CARD-OIL-01',
      },
    );
    assert.equal(consPay.status, 200);

    const consRelease = await apiJson<
      JobDetailResponse & { indexingResult?: { indexed: boolean; error?: string } }
    >(
      srvPending.baseUrl,
      'POST',
      `/api/jobs/${consumableQcPassed.job.id}/release`,
      advisorPending.cookie,
      { expectedRevision: consPay.data.job.revision },
    );
    assert.equal(consRelease.status, 200);
    assert.equal(consRelease.data.job.stage, 'DELIVERED');
    assert.equal(consRelease.data.indexingResult?.indexed, false);
    assert.equal(consRelease.data.publishedCase?.indexStatus, 'PENDING');
    assert.equal(consRelease.data.publishedCase?.embeddingMetadata, null);

    await srvPending.close();

    // Restart with real BGE embedder on SAME DATA_DIR, verify persistence & retry indexing
    const srv2 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv2);

    const advisorRestored = await loginAs(srv2.baseUrl, 'advisor.chn', 'ZAutoDemo#2026');
    const techRestored = await loginAs(srv2.baseUrl, 'tech.chn', 'ZAutoDemo#2026');

    const persistedJob1 = await apiJson<JobDetailResponse>(
      srv2.baseUrl,
      'GET',
      `/api/jobs/${job1QcPassed.job.id}`,
      advisorRestored.cookie,
    );
    assert.equal(persistedJob1.status, 200);
    assert.equal(persistedJob1.data.job.stage, 'DELIVERED');
    assert.equal(persistedJob1.data.invoice?.paymentStatus, 'PAID');
    assert.equal(persistedJob1.data.delivery?.id, releaseRes.data.delivery.id);
    assert.equal(persistedJob1.data.feedback.length, 1);
    assert.equal(persistedJob1.data.publishedCase?.qualityStatus, 'UNDER_REVIEW');

    // Retry indexing for consumableJob whose case stayed PENDING
    const retryRes = await apiJson<
      JobDetailResponse & { indexingResult: { indexed: boolean } }
    >(
      srv2.baseUrl,
      'POST',
      `/api/jobs/${consumableQcPassed.job.id}/retry-index`,
      advisorRestored.cookie,
      {},
    );
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.data.indexingResult.indexed, true);
    assert.equal(retryRes.data.publishedCase?.indexStatus, 'INDEXED');
    assert.equal(retryRes.data.publishedCase?.embeddingMetadata?.dimensions, 384);

    // Dashboard reflects delivered jobs & expanded repair case counts accurately
    const dash = await apiJson<DashboardSummaryResponse>(
      srv2.baseUrl,
      'GET',
      '/api/dashboard?branchId=chennai',
      techRestored.cookie,
    );
    assert.equal(dash.status, 200);
    assert.equal(dash.data.phase, 5);
    assert.equal(dash.data.counts.delivered, 2);
    assert.equal(dash.data.counts.repairCasesTotal, 38); // 36 Chennai seed + 2 delivered Chennai jobs

    const mgrRestored = await loginAs(srv2.baseUrl, 'manager.demo', 'ZAutoDemo#2026');
    const mgrDash = await apiJson<DashboardSummaryResponse>(
      srv2.baseUrl,
      'GET',
      '/api/dashboard',
      mgrRestored.cookie,
    );
    assert.equal(mgrDash.status, 200);
    assert.equal(mgrDash.data.counts.delivered, 2);
    assert.equal(mgrDash.data.counts.repairCasesTotal, 78); // 76 seed + 2 delivered jobs

    await srv2.close();
  } finally {
    await Promise.allSettled(openServers.map((s) => s.close()));
    await fsp.rm(tmpDataDir, { recursive: true, force: true });
  }
});
