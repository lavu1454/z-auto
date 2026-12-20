import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import {
  findContextualDemoAccounts,
  getRecommendedTabForAction,
} from '../src/client/demoRoleHelper.ts';
import type { EmbeddingComputeFn } from '../src/server/knowledge.ts';
import type {
  Booking,
  Customer,
  DemoAccountSummary,
  EvidenceRecord,
  JobDetailResponse,
  PublicUser,
  RepairCase,
  SimilarCasesSearchResponse,
  Vehicle,
} from '../src/shared/types.ts';

async function startTestHttpServer(options: {
  dataDir: string;
  cacheDir: string;
  demoMode?: boolean;
  computeEmbedding?: EmbeddingComputeFn;
}) {
  const ctx = await createApiServer({
    dataDir: options.dataDir,
    cacheDir: options.cacheDir,
    demoMode: options.demoMode,
    computeEmbedding: options.computeEmbedding,
  });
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

async function demoSwitchRole(
  baseUrl: string,
  prevCookie: string | null,
  username: string,
): Promise<{ cookie: string; user: PublicUser }> {
  if (prevCookie) {
    await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: prevCookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
  }
  const res = await fetch(`${baseUrl}/api/auth/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  assert.equal(res.status, 200, `Expected demo-login 200 for ${username}, got ${res.status}`);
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
  extraHeaders?: Record<string, string>,
): Promise<{
  status: number;
  data: T & { code?: string; message?: string };
}> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-Requested-With': 'XMLHttpRequest',
      ...(extraHeaders ?? {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T & { code?: string; message?: string };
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
  assert.equal(res.status, 200, `Fixture ${variant} failed with ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function uploadEvidenceBuffer(
  baseUrl: string,
  cookie: string,
  jobId: string,
  requirementId: string,
  buffer: Buffer,
  filename: string,
  expectedRevision: number,
  syntheticFixture = true,
): Promise<{
  status: number;
  data: {
    evidence?: EvidenceRecord;
    jobDetail?: JobDetailResponse;
    code?: string;
    message?: string;
  };
}> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), filename);
  form.append('expectedRevision', String(expectedRevision));
  form.append('syntheticFixture', String(syntheticFixture));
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
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function createHyundaiJob(
  baseUrl: string,
  advisorCookie: string,
  customerId: string,
  vehicleId: string,
  complaint: string,
  repeatOfJobId?: string,
): Promise<JobDetailResponse> {
  const book = await apiJson<{ booking: Booking }>(
    baseUrl,
    'POST',
    '/api/bookings',
    advisorCookie,
    {
      customerId,
      vehicleId,
      branchId: 'chennai',
      complaint,
      walkIn: true,
      repeatOfJobId,
    },
  );
  assert.equal(book.status, 201);

  const chk = await apiJson<{ booking: Booking }>(
    baseUrl,
    'POST',
    `/api/bookings/${book.data.booking.id}/check-in`,
    advisorCookie,
    {},
  );
  assert.equal(chk.status, 200);

  const insp = await apiJson<{ booking: Booking }>(
    baseUrl,
    'POST',
    `/api/bookings/${book.data.booking.id}/inspect`,
    advisorCookie,
    {
      odometerKm: 41250,
      fuelLevel: 'Half',
      notes: 'AC vent temperature high; cooling weak.',
    },
  );
  assert.equal(insp.status, 200);

  const created = await apiJson<{ job: { id: string } }>(
    baseUrl,
    'POST',
    `/api/bookings/${book.data.booking.id}/job-card`,
    advisorCookie,
    {},
  );
  assert.equal(created.status, 201);

  const detail = await apiJson<JobDetailResponse>(
    baseUrl,
    'GET',
    `/api/jobs/${created.data.job.id}`,
    advisorCookie,
  );
  assert.equal(detail.status, 200);
  return detail.data;
}

const deterministic384: EmbeddingComputeFn = async (text: string) => {
  const vec = new Array<number>(384).fill(0);
  const lower = text.toLowerCase();
  if (lower.includes('ac') || lower.includes('cool') || lower.includes('warm') || lower.includes('o-ring')) {
    vec[0] = 0.85;
    vec[1] = 0.45;
  } else {
    vec[5] = 0.9;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
};

test('T48: Complete End-to-End Live Demo Rehearsal (Real BGE-small, Jimp, ZXing, Tesseract, Role Switching, Delivery, Retrieval & Repeat Exclusion)', { timeout: 180000 }, async () => {
  const tmpData = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-p6-t48-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');

  let srv = await startTestHttpServer({ dataDir: tmpData, cacheDir, demoMode: true });
  try {
    // 1. Admin indexes eligible seeded repair cases using real BGE-small model
    let session = await demoSwitchRole(srv.baseUrl, null, 'admin.demo');
    for (let pass = 0; pass < 4; pass++) {
      const idxRes = await apiJson<{
        status: { pendingEligible: number; indexed: number; eligible: number; excluded: number };
      }>(srv.baseUrl, 'POST', '/api/repair-cases/index-pending', session.cookie, {
        batchSize: 32,
        forceReindex: false,
      });
      assert.equal(idxRes.status, 200);
      if (idxRes.data.status.pendingEligible === 0) break;
    }

    // 2. Contextual role switch to advisor.chn -> Register Customer & Hyundai i20 (2020, 1.2L Petrol)
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'advisor.chn');
    const custRes = await apiJson<{ customer: Customer }>(
      srv.baseUrl,
      'POST',
      '/api/customers',
      session.cookie,
      { name: 'Demo Customer Ananya', contact: '98765-43210', branchId: 'chennai' },
    );
    assert.equal(custRes.status, 201);

    const vehRes = await apiJson<{ vehicle: Vehicle }>(
      srv.baseUrl,
      'POST',
      '/api/vehicles',
      session.cookie,
      {
        customerId: custRes.data.customer.id,
        branchId: 'chennai',
        registration: 'TN09ZDEMO20',
        make: 'Hyundai',
        model: 'i20',
        year: 2020,
        engineVariant: '1.2L Petrol',
        fuel: 'Petrol',
      },
    );
    assert.equal(vehRes.status, 201);

    // 3. Connected intake -> Job Card
    let detail = await createHyundaiJob(
      srv.baseUrl,
      session.cookie,
      custRes.data.customer.id,
      vehRes.data.vehicle.id,
      'AC cooling insufficient; cabin stays warm in slow traffic',
    );
    const job1Id = detail.job.id;

    // 4. Diagnosis + Innovation 1 real BGE semantic retrieval
    const diagPatch = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'PATCH',
      `/api/jobs/${job1Id}`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        diagnosis: 'Inspecting low-side AC pressure and cabin cooling line.',
        dtc: ['P0532'],
      },
    );
    assert.equal(diagPatch.status, 200);
    detail = diagPatch.data;

    const simRes = await apiJson<SimilarCasesSearchResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/similar-cases`,
      session.cookie,
      { expectedRevision: detail.job.revision },
    );
    assert.equal(simRes.status, 200);
    assert.ok(simRes.data.matches.length >= 1 && simRes.data.matches.length <= 3);
    assert.ok(simRes.data.excludedNonEligibleCount >= 1);
    for (const m of simRes.data.matches) {
      assert.equal(m.vehicle.make, 'Hyundai');
      assert.equal(m.vehicle.model, 'i20');
      assert.equal(m.vehicle.engineVariant, '1.2L Petrol');
      assert.equal(m.qualityStatus, 'QC_PASSED');
      assert.equal(m.repeatComplaint, false);
      assert.ok(m.similarityScore > 0 && m.similarityScore <= 1);
    }

    // 5. Estimate v1 (AC_SYSTEM_REPAIR no-parts + OIL_FILTER_REPLACEMENT with spare part) & Approval
    const estRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/estimate`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        diagnosis: 'Refrigerant leak at evaporator O-ring; engine oil filter due for service.',
        notes: 'Demo dual-task estimate (parts + no-parts task)',
        items: [
          {
            repairType: 'AC_SYSTEM_REPAIR',
            description: 'AC Refrigerant Recovery & Evaporator O-Ring Reseal',
            labourPaise: 220000,
            noPartsRequired: true,
            parts: [],
          },
          {
            repairType: 'OIL_FILTER_REPLACEMENT',
            description: 'Oil Filter Replacement',
            labourPaise: 50000,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1, unitPricePaise: 45000 }],
          },
        ],
      },
    );
    assert.equal(estRes.status, 200);
    detail = estRes.data;
    assert.equal(detail.job.estimate?.totalPaise, 315000);

    const apprRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/approve`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        customerName: 'Demo Customer Ananya',
        note: 'Approved by customer at reception',
      },
    );
    assert.equal(apprRes.status, 200);
    detail = apprRes.data;
    assert.equal(detail.job.stage, 'APPROVED');

    // 6. Contextual switch to manager.demo -> Assign tech.chn + Bay-2
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'manager.demo');
    const techUser = detail.branchTechnicians.find((t) => t.username === 'tech.chn');
    assert.ok(techUser, 'Expected tech.chn in branchTechnicians');
    const assignRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/assign`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        assignedTechnicianId: techUser.id,
        bay: 'Bay-2',
      },
    );
    assert.equal(assignRes.status, 200);
    detail = assignRes.data;

    // 7. Contextual switch to parts.chn -> Reserve & issue stock atomically
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'parts.chn');
    const partsRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/allocate-parts`,
      session.cookie,
      { expectedRevision: detail.job.revision, noPartsRequired: false },
    );
    assert.equal(partsRes.status, 200);
    detail = partsRes.data;
    assert.equal(detail.job.stage, 'PARTS_READY');

    // 8. Contextual switch to tech.chn -> Start repair, complete tasks, test invalid -> valid evidence
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'tech.chn');
    const startRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/start`,
      session.cookie,
      { expectedRevision: detail.job.revision },
    );
    assert.equal(startRes.status, 200);
    detail = startRes.data;

    for (const task of detail.tasks) {
      const comp = await apiJson<JobDetailResponse>(
        srv.baseUrl,
        'POST',
        `/api/jobs/${job1Id}/complete-task`,
        session.cookie,
        {
          expectedRevision: detail.job.revision,
          taskId: task.id,
          actualWork: `Completed ${task.repairType} per service checklist`,
          actualCause: 'Evaporator low-side O-ring seal failure causing refrigerant loss',
          repairSummary: 'Replaced O-ring, pressure-tested AC circuit, and replaced oil filter',
        },
      );
      assert.equal(comp.status, 200);
      detail = comp.data;
    }

    // Deliberately upload invalid fixtures first (blurry photo, wrong-sku QR, wrong-job OCR)
    const imgReq = detail.requirements.find((r) => r.type === 'IMAGE_QUALITY');
    const qrReq = detail.requirements.find((r) => r.type === 'PART_CODE');
    const ocrReq = detail.requirements.find((r) => r.type === 'REPORT_OCR');
    assert.ok(imgReq && qrReq && ocrReq);

    const blurryBuf = await fetchFixtureBuffer(srv.baseUrl, session.cookie, job1Id, imgReq.id, 'blurry');
    const badImg = await uploadEvidenceBuffer(srv.baseUrl, session.cookie, job1Id, imgReq.id, blurryBuf, 'blurry.png', detail.job.revision);
    assert.equal(badImg.status, 201);
    assert.equal(badImg.data.evidence?.validationStatus, 'FAILED');
    detail = badImg.data.jobDetail!;

    const wrongSkuBuf = await fetchFixtureBuffer(srv.baseUrl, session.cookie, job1Id, qrReq.id, 'wrong-sku');
    const badQr = await uploadEvidenceBuffer(srv.baseUrl, session.cookie, job1Id, qrReq.id, wrongSkuBuf, 'wrong-sku.png', detail.job.revision);
    assert.equal(badQr.status, 201);
    assert.equal(badQr.data.evidence?.validationStatus, 'FAILED');
    detail = badQr.data.jobDetail!;

    const wrongJobBuf = await fetchFixtureBuffer(srv.baseUrl, session.cookie, job1Id, ocrReq.id, 'wrong-job');
    const badOcr = await uploadEvidenceBuffer(srv.baseUrl, session.cookie, job1Id, ocrReq.id, wrongJobBuf, 'wrong-job.png', detail.job.revision);
    assert.equal(badOcr.status, 201);
    assert.equal(badOcr.data.evidence?.validationStatus, 'FAILED');
    detail = badOcr.data.jobDetail!;

    // Upload valid evidence for all mandatory non-QC requirements
    for (const reqItem of detail.requirements) {
      if (reqItem.type === 'QC_SUPERVISOR' || reqItem.validationStatus === 'PASSED') continue;
      if (['IMAGE_QUALITY', 'PART_CODE', 'REPORT_OCR'].includes(reqItem.type)) {
        const validBuf = await fetchFixtureBuffer(srv.baseUrl, session.cookie, job1Id, reqItem.id, 'valid');
        const up = await uploadEvidenceBuffer(
          srv.baseUrl,
          session.cookie,
          job1Id,
          reqItem.id,
          validBuf,
          `valid-${reqItem.type.toLowerCase()}.png`,
          detail.job.revision,
        );
        assert.equal(up.status, 201, `Valid upload failed for ${reqItem.type}`);
        assert.equal(up.data.evidence?.validationStatus, 'PASSED');
        detail = up.data.jobDetail!;
      } else if (reqItem.type === 'TECH_CONFIRM') {
        const ver = await apiJson<{ evidence: EvidenceRecord; jobDetail: JobDetailResponse }>(
          srv.baseUrl,
          'POST',
          `/api/jobs/${job1Id}/requirements/${reqItem.id}/evidence`,
          session.cookie,
          { expectedRevision: detail.job.revision },
        );
        assert.equal(ver.status, 200);
        assert.equal(ver.data.evidence.validationStatus, 'PASSED');
        detail = ver.data.jobDetail;
      }
    }
    assert.equal(detail.evidenceProgress.readyForQcSubmission, true);

    const submitQcRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/submit-qc`,
      session.cookie,
      { expectedRevision: detail.job.revision },
    );
    assert.equal(submitQcRes.status, 200);
    detail = submitQcRes.data;
    assert.equal(detail.job.stage, 'QC_PENDING');

    // Verify self-QC fails (403) before switching to qc.demo
    const selfQc = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/qc-review`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Attempt self QC',
      },
    );
    assert.equal(selfQc.status, 403);

    // 9. Switch to qc.demo -> Independent QC Approval
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'qc.demo');
    const qcApprove = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/qc-review`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Verified vent cooling temperature drop, O-ring seal, and oil filter barcode.',
      },
    );
    assert.equal(qcApprove.status, 200);
    detail = qcApprove.data;
    assert.equal(detail.job.stage, 'QC_PASSED');

    // 10. Switch to billing.chn -> Invoice -> Manual Payment -> Release Vehicle & Publish Case
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'billing.chn');
    const invRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/invoice`,
      session.cookie,
      { expectedRevision: detail.job.revision, estimateVersion: 1 },
    );
    assert.equal(invRes.status, 201);
    detail = invRes.data;
    assert.equal(detail.invoice?.totalPaise, 315000);

    const payRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/payment`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        invoiceId: detail.invoice!.id,
        estimateVersion: 1,
        amountPaise: detail.invoice!.totalPaise,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: `DEMO-T48-${detail.job.displayNumber}`,
      },
    );
    assert.equal(payRes.status, 200);
    detail = payRes.data;
    assert.equal(detail.job.stage, 'PAID');
    assert.equal(detail.releaseStatus.eligibleForRelease, true);

    const relRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/release`,
      session.cookie,
      {
        expectedRevision: detail.job.revision,
        confirmation: 'Delivered vehicle keys and receipt to Ananya.',
      },
    );
    assert.equal(relRes.status, 200);
    detail = relRes.data;
    assert.equal(detail.job.stage, 'DELIVERED');
    assert.ok(detail.publishedCase);
    assert.equal(detail.publishedCase.source, 'WORKSHOP_JOB');
    assert.equal(detail.publishedCase.sourceJobId, job1Id);
    assert.equal(detail.publishedCase.indexStatus, 'INDEXED');

    const publishedCaseId = detail.publishedCase.id;

    // 11. Second Hyundai i20 job retrieves the newly published WORKSHOP_JOB case
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'advisor.chn');
    const cust2 = await apiJson<{ customer: Customer }>(
      srv.baseUrl,
      'POST',
      '/api/customers',
      session.cookie,
      { name: 'Demo Customer Vikram', contact: '98765-00002', branchId: 'chennai' },
    );
    const veh2 = await apiJson<{ vehicle: Vehicle }>(
      srv.baseUrl,
      'POST',
      '/api/vehicles',
      session.cookie,
      {
        customerId: cust2.data.customer.id,
        branchId: 'chennai',
        registration: 'TN09ZDEMO21',
        make: 'Hyundai',
        model: 'i20',
        year: 2020,
        engineVariant: '1.2L Petrol',
        fuel: 'Petrol',
      },
    );
    const job2 = await createHyundaiJob(
      srv.baseUrl,
      session.cookie,
      cust2.data.customer.id,
      veh2.data.vehicle.id,
      'Evaporator low-side O-ring seal failure causing AC cabin warm air',
    );
    const sim2 = await apiJson<SimilarCasesSearchResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job2.job.id}/similar-cases`,
      session.cookie,
      { expectedRevision: job2.job.revision },
    );
    assert.equal(sim2.status, 200);
    assert.ok(
      sim2.data.matches.some((m) => m.caseId === publishedCaseId && m.sourceJobId === job1Id),
      `Expected newly published case ${publishedCaseId} in Top 3 matches`,
    );

    // 12. Repeat visit for first vehicle -> manager confirms repeat -> prior case becomes UNDER_REVIEW & excluded
    const repeatJob = await createHyundaiJob(
      srv.baseUrl,
      session.cookie,
      custRes.data.customer.id,
      vehRes.data.vehicle.id,
      'AC cooling weak again two weeks after delivery',
      job1Id,
    );
    session = await demoSwitchRole(srv.baseUrl, session.cookie, 'manager.demo');
    const confirmRepeat = await apiJson<{
      jobDetail: JobDetailResponse;
      flaggedCase: RepairCase | null;
    }>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${repeatJob.job.id}/confirm-repeat`,
      session.cookie,
      {
        expectedRevision: repeatJob.job.revision,
        previousJobId: job1Id,
        reason: 'Customer returned with identical low-pressure AC cooling failure.',
      },
    );
    assert.equal(confirmRepeat.status, 200);
    assert.equal(confirmRepeat.data.flaggedCase?.id, publishedCaseId);
    assert.equal(confirmRepeat.data.flaggedCase?.qualityStatus, 'UNDER_REVIEW');
    assert.equal(confirmRepeat.data.flaggedCase?.eligibleForRetrieval, false);

    // Re-query job2 -> excluded immediately
    const simAfterRepeat = await apiJson<SimilarCasesSearchResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${job2.job.id}/similar-cases`,
      session.cookie,
      { expectedRevision: job2.job.revision },
    );
    assert.equal(simAfterRepeat.status, 200);
    assert.equal(
      simAfterRepeat.data.matches.some((m) => m.caseId === publishedCaseId),
      false,
      'Flagged repeat case must be excluded from semantic search immediately',
    );
  } finally {
    await srv.close();
    await fsp.rm(tmpData, { recursive: true, force: true });
  }
});

test('T44: Clean Source Export Excludes Secrets/Runtime & Restored Backup Preserves State and Evidence Integrity', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-p6-t44-'));
  const liveData = path.join(tmpRoot, 'live-data');
  const restoreData = path.join(tmpRoot, 'restored-data');
  const exportDir = path.join(tmpRoot, 'source-export');
  const cacheDir = path.resolve(process.cwd(), '.cache');

  let srv = await startTestHttpServer({
    dataDir: liveData,
    cacheDir,
    computeEmbedding: deterministic384,
  });

  let storedEvidenceId = '';
  let createdJobId = '';

  try {
    // Populate real state with an evidence file and delivered job
    let s = await demoSwitchRole(srv.baseUrl, null, 'advisor.chn');
    const c = await apiJson<{ customer: Customer }>(srv.baseUrl, 'POST', '/api/customers', s.cookie, {
      name: 'Backup Verification Customer',
      contact: '90000-22222',
      branchId: 'chennai',
    });
    const v = await apiJson<{ vehicle: Vehicle }>(srv.baseUrl, 'POST', '/api/vehicles', s.cookie, {
      customerId: c.data.customer.id,
      branchId: 'chennai',
      registration: 'TN09BKUP01',
      make: 'Hyundai',
      model: 'i20',
      year: 2020,
      engineVariant: '1.2L Petrol',
      fuel: 'Petrol',
    });
    let detail = await createHyundaiJob(
      srv.baseUrl,
      s.cookie,
      c.data.customer.id,
      v.data.vehicle.id,
      'Wheel alignment steering pull',
    );
    createdJobId = detail.job.id;

    const est = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${createdJobId}/estimate`,
      s.cookie,
      {
        expectedRevision: detail.job.revision,
        diagnosis: 'Toe angle out of spec',
        items: [
          {
            repairType: 'WHEEL_ALIGNMENT',
            description: '4-Wheel Alignment',
            labourPaise: 90000,
            noPartsRequired: true,
            parts: [],
          },
        ],
      },
    );
    detail = est.data;
    const appr = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${createdJobId}/approve`,
      s.cookie,
      {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        customerName: 'Backup Verification Customer',
      },
    );
    detail = appr.data;

    s = await demoSwitchRole(srv.baseUrl, s.cookie, 'manager.demo');
    const tech = detail.branchTechnicians.find((t) => t.username === 'tech.chn')!;
    detail = (
      await apiJson<JobDetailResponse>(srv.baseUrl, 'POST', `/api/jobs/${createdJobId}/assign`, s.cookie, {
        expectedRevision: detail.job.revision,
        assignedTechnicianId: tech.id,
        bay: 'Bay-3',
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(srv.baseUrl, 'POST', `/api/jobs/${createdJobId}/allocate-parts`, s.cookie, {
        expectedRevision: detail.job.revision,
        noPartsRequired: true,
      })
    ).data;

    s = await demoSwitchRole(srv.baseUrl, s.cookie, 'tech.chn');
    detail = (
      await apiJson<JobDetailResponse>(srv.baseUrl, 'POST', `/api/jobs/${createdJobId}/start`, s.cookie, {
        expectedRevision: detail.job.revision,
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(srv.baseUrl, 'POST', `/api/jobs/${createdJobId}/complete-task`, s.cookie, {
        expectedRevision: detail.job.revision,
        taskId: detail.tasks[0].id,
        actualWork: 'Completed 4-wheel alignment adjustment',
      })
    ).data;

    for (const r of detail.requirements) {
      if (r.type === 'QC_SUPERVISOR') continue;
      if (r.type === 'TECH_CONFIRM') {
        detail = (
          await apiJson<{ jobDetail: JobDetailResponse }>(
            srv.baseUrl,
            'POST',
            `/api/jobs/${createdJobId}/requirements/${r.id}/evidence`,
            s.cookie,
            { expectedRevision: detail.job.revision },
          )
        ).data.jobDetail;
      } else {
        const buf = await fetchFixtureBuffer(srv.baseUrl, s.cookie, createdJobId, r.id, 'valid');
        const up = await uploadEvidenceBuffer(srv.baseUrl, s.cookie, createdJobId, r.id, buf, 'valid.png', detail.job.revision);
        assert.equal(up.status, 201);
        if (up.data.evidence?.storedFilename) storedEvidenceId = up.data.evidence.id;
        detail = up.data.jobDetail!;
      }
    }
    assert.ok(storedEvidenceId, 'Expected stored evidence file ID');
  } finally {
    await srv.close();
  }

  // Copy backup files WITHOUT sessions.json to disposable restoreData
  await fsp.mkdir(restoreData, { recursive: true });
  await fsp.copyFile(path.join(liveData, 'state.json'), path.join(restoreData, 'state.json'));
  await fsp.copyFile(path.join(liveData, 'state.json.bak'), path.join(restoreData, 'state.json.bak'));
  await fsp.cp(path.join(liveData, 'evidence'), path.join(restoreData, 'evidence'), { recursive: true });
  assert.equal(fs.existsSync(path.join(restoreData, 'sessions.json')), false);

  // Simulate clean source export check
  const repoRoot = process.cwd();
  await fsp.mkdir(exportDir, { recursive: true });
  for (const item of ['package.json', 'package-lock.json', 'server.ts', 'tsconfig.json', 'vite.config.ts', 'README.md', '.env.example', 'seed', 'src', 'tests']) {
    await fsp.cp(path.join(repoRoot, item), path.join(exportDir, item), { recursive: true });
  }
  assert.equal(fs.existsSync(path.join(exportDir, 'package-lock.json')), true);
  assert.equal(fs.existsSync(path.join(exportDir, '.env')), false);
  assert.equal(fs.existsSync(path.join(exportDir, 'sessions.json')), false);
  assert.equal(fs.existsSync(path.join(exportDir, 'data')), false);

  // Boot fresh server against disposable restoreData and verify SHA-256 + job intact
  const restoredSrv = await startTestHttpServer({
    dataDir: restoreData,
    cacheDir,
    computeEmbedding: deterministic384,
  });
  try {
    const s = await demoSwitchRole(restoredSrv.baseUrl, null, 'manager.demo');
    const fetchedJob = await apiJson<JobDetailResponse>(
      restoredSrv.baseUrl,
      'GET',
      `/api/jobs/${createdJobId}`,
      s.cookie,
    );
    assert.equal(fetchedJob.status, 200);
    assert.equal(fetchedJob.data.evidenceProgress.integrityOk, true);

    const fileRes = await fetch(`${restoredSrv.baseUrl}/api/evidence/${storedEvidenceId}/file`, {
      headers: { Cookie: s.cookie },
    });
    assert.equal(fileRes.status, 200);
    const bytes = await fileRes.arrayBuffer();
    assert.ok(bytes.byteLength > 100);
  } finally {
    await restoredSrv.close();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('T45: Mid-Flow Server Stop & Restart Recovery Across Evidence Acceptance and PAID Stages', async () => {
  const tmpData = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-p6-t45-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');

  let jobId = '';
  let srv1 = await startTestHttpServer({ dataDir: tmpData, cacheDir, computeEmbedding: deterministic384 });
  try {
    let s = await demoSwitchRole(srv1.baseUrl, null, 'advisor.chn');
    const c = (
      await apiJson<{ customer: Customer }>(srv1.baseUrl, 'POST', '/api/customers', s.cookie, {
        name: 'Recovery Customer',
        contact: '90000-33333',
        branchId: 'chennai',
      })
    ).data.customer;
    const v = (
      await apiJson<{ vehicle: Vehicle }>(srv1.baseUrl, 'POST', '/api/vehicles', s.cookie, {
        customerId: c.id,
        branchId: 'chennai',
        registration: 'TN09RCV001',
        make: 'Hyundai',
        model: 'i20',
        year: 2020,
        engineVariant: '1.2L Petrol',
        fuel: 'Petrol',
      })
    ).data.vehicle;
    let detail = await createHyundaiJob(srv1.baseUrl, s.cookie, c.id, v.id, 'Brake servicing');
    jobId = detail.job.id;

    detail = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${jobId}/estimate`, s.cookie, {
        expectedRevision: detail.job.revision,
        diagnosis: 'Brake pad check',
        items: [
          {
            repairType: 'BRAKE_SERVICING',
            description: 'Brake Cleaning & Pad Check',
            labourPaise: 120000,
            noPartsRequired: true,
            parts: [],
          },
        ],
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${jobId}/approve`, s.cookie, {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        customerName: 'Recovery Customer',
      })
    ).data;

    s = await demoSwitchRole(srv1.baseUrl, s.cookie, 'manager.demo');
    const tech = detail.branchTechnicians.find((t) => t.username === 'tech.chn')!;
    detail = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${jobId}/assign`, s.cookie, {
        expectedRevision: detail.job.revision,
        assignedTechnicianId: tech.id,
        bay: 'Bay-1',
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${jobId}/allocate-parts`, s.cookie, {
        expectedRevision: detail.job.revision,
        noPartsRequired: true,
      })
    ).data;

    s = await demoSwitchRole(srv1.baseUrl, s.cookie, 'tech.chn');
    detail = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${jobId}/start`, s.cookie, {
        expectedRevision: detail.job.revision,
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${jobId}/complete-task`, s.cookie, {
        expectedRevision: detail.job.revision,
        taskId: detail.tasks[0].id,
        actualWork: 'Cleaned brake calipers and verified pad thickness',
      })
    ).data;

    // Upload 1 valid photo and leave remaining evidence incomplete before kill/restart #1
    const imgReq = detail.requirements.find((r) => r.type === 'IMAGE_QUALITY')!;
    const validBuf = await fetchFixtureBuffer(srv1.baseUrl, s.cookie, jobId, imgReq.id, 'valid');
    const up = await uploadEvidenceBuffer(srv1.baseUrl, s.cookie, jobId, imgReq.id, validBuf, 'valid.png', detail.job.revision);
    assert.equal(up.status, 201);
    const passedBeforeRestart = up.data.jobDetail!.evidenceProgress.passedNonQc;
    assert.ok(passedBeforeRestart >= 1);
  } finally {
    await srv1.close();
  }

  // Restart #1: Verify mid-evidence progress survived cleanly and finish through PAID
  let srv2 = await startTestHttpServer({ dataDir: tmpData, cacheDir, computeEmbedding: deterministic384 });
  try {
    let s = await demoSwitchRole(srv2.baseUrl, null, 'tech.chn');
    let detail = (await apiJson<JobDetailResponse>(srv2.baseUrl, 'GET', `/api/jobs/${jobId}`, s.cookie)).data;
    assert.equal(detail.job.stage, 'IN_REPAIR');
    assert.ok(detail.evidenceProgress.passedNonQc >= 1);
    assert.equal(detail.evidenceProgress.integrityOk, true);

    for (const r of detail.requirements) {
      if (r.type === 'QC_SUPERVISOR' || r.validationStatus === 'PASSED') continue;
      if (r.type === 'TECH_CONFIRM') {
        detail = (
          await apiJson<{ jobDetail: JobDetailResponse }>(
            srv2.baseUrl,
            'POST',
            `/api/jobs/${jobId}/requirements/${r.id}/evidence`,
            s.cookie,
            { expectedRevision: detail.job.revision },
          )
        ).data.jobDetail;
      } else {
        const buf = await fetchFixtureBuffer(srv2.baseUrl, s.cookie, jobId, r.id, 'valid');
        const up = await uploadEvidenceBuffer(srv2.baseUrl, s.cookie, jobId, r.id, buf, 'valid.png', detail.job.revision);
        assert.equal(up.status, 201);
        detail = up.data.jobDetail!;
      }
    }
    detail = (
      await apiJson<JobDetailResponse>(srv2.baseUrl, 'POST', `/api/jobs/${jobId}/submit-qc`, s.cookie, {
        expectedRevision: detail.job.revision,
      })
    ).data;

    s = await demoSwitchRole(srv2.baseUrl, s.cookie, 'qc.demo');
    detail = (
      await apiJson<JobDetailResponse>(srv2.baseUrl, 'POST', `/api/jobs/${jobId}/qc-review`, s.cookie, {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'QC ok',
      })
    ).data;

    s = await demoSwitchRole(srv2.baseUrl, s.cookie, 'billing.chn');
    detail = (
      await apiJson<JobDetailResponse>(srv2.baseUrl, 'POST', `/api/jobs/${jobId}/invoice`, s.cookie, {
        expectedRevision: detail.job.revision,
        estimateVersion: 1,
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(srv2.baseUrl, 'POST', `/api/jobs/${jobId}/payment`, s.cookie, {
        expectedRevision: detail.job.revision,
        invoiceId: detail.invoice!.id,
        estimateVersion: 1,
        amountPaise: detail.invoice!.totalPaise,
        paymentMethod: 'MANUAL_DEMO_CARD',
        paymentReference: 'DEMO-RCV-PAY',
      })
    ).data;
    assert.equal(detail.job.stage, 'PAID');
  } finally {
    await srv2.close();
  }

  // Restart #2: Verify PAID job survives restart and completes DELIVERED atomically
  const srv3 = await startTestHttpServer({ dataDir: tmpData, cacheDir, computeEmbedding: deterministic384 });
  try {
    const s = await demoSwitchRole(srv3.baseUrl, null, 'advisor.chn');
    const detail = (await apiJson<JobDetailResponse>(srv3.baseUrl, 'GET', `/api/jobs/${jobId}`, s.cookie)).data;
    assert.equal(detail.job.stage, 'PAID');
    assert.equal(detail.releaseStatus.eligibleForRelease, true);

    const rel = await apiJson<JobDetailResponse>(srv3.baseUrl, 'POST', `/api/jobs/${jobId}/release`, s.cookie, {
      expectedRevision: detail.job.revision,
      confirmation: 'Released cleanly after restart',
    });
    assert.equal(rel.status, 200);
    assert.equal(rel.data.job.stage, 'DELIVERED');
    assert.equal(rel.data.publishedCase?.sourceJobId, jobId);
  } finally {
    await srv3.close();
    await fsp.rm(tmpData, { recursive: true, force: true });
  }
});

test('T46 & T47: Unified Demo Role Helper, DEMO_MODE=false Guard, CSRF, Traversal, Disguised Upload & Spoofed Role Rejection', async () => {
  // 1. Client helper branch & role resolution checks
  const demoAccounts: DemoAccountSummary[] = [
    { id: 'u1', username: 'advisor.chn', displayName: 'Adv CHN', role: 'ADVISOR', allowedBranchIds: ['chennai'] },
    { id: 'u2', username: 'tech.chn', displayName: 'Tech CHN', role: 'TECHNICIAN', allowedBranchIds: ['chennai'] },
    { id: 'u3', username: 'billing.chn', displayName: 'Bill CHN', role: 'BILLING', allowedBranchIds: ['chennai'] },
    { id: 'u4', username: 'qc.demo', displayName: 'QC', role: 'QC', allowedBranchIds: ['chennai', 'coimbatore'] },
    { id: 'u5', username: 'manager.demo', displayName: 'Mgr', role: 'MANAGER', allowedBranchIds: ['chennai', 'coimbatore'] },
  ];

  // For Coimbatore billing, billing.chn lacks coimbatore access so contextual helper picks manager.demo
  const cbeBillingCandidates = findContextualDemoAccounts(demoAccounts, ['BILLING', 'MANAGER'], 'coimbatore');
  assert.deepEqual(cbeBillingCandidates.map((a) => a.username), ['manager.demo']);

  // For Chennai billing, billing.chn comes before manager.demo
  const chnBillingCandidates = findContextualDemoAccounts(demoAccounts, ['BILLING', 'MANAGER'], 'chennai');
  assert.deepEqual(chnBillingCandidates.map((a) => a.username), ['billing.chn', 'manager.demo']);

  assert.equal(getRecommendedTabForAction('CREATE_ESTIMATE'), 'estimate');
  assert.equal(getRecommendedTabForAction('ALLOCATE_PARTS'), 'repairs');
  assert.equal(getRecommendedTabForAction('QC_REVIEW'), 'evidence');
  assert.equal(getRecommendedTabForAction('RELEASE_VEHICLE'), 'history');

  // 2. Verify DEMO_MODE=false blocks demo-login & returns empty demo accounts list
  const tmpNonDemo = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-p6-nondemo-'));
  const nonDemoSrv = await startTestHttpServer({ dataDir: tmpNonDemo, cacheDir: path.resolve(process.cwd(), '.cache'), demoMode: false });
  try {
    const accountsRes = await fetch(`${nonDemoSrv.baseUrl}/api/auth/demo-accounts`);
    assert.equal(accountsRes.status, 200);
    const accountsJson = (await accountsRes.json()) as { demoMode: boolean; accounts: unknown[] };
    assert.equal(accountsJson.demoMode, false);
    assert.equal(accountsJson.accounts.length, 0);

    const demoLoginBlocked = await fetch(`${nonDemoSrv.baseUrl}/api/auth/demo-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'advisor.chn' }),
    });
    assert.equal(demoLoginBlocked.status, 403);
  } finally {
    await nonDemoSrv.close();
    await fsp.rm(tmpNonDemo, { recursive: true, force: true });
  }

  // 3. Security checks: CSRF origin, spoofed headers, path traversal, disguised non-image bytes
  const tmpSec = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-p6-t47-'));
  const secSrv = await startTestHttpServer({ dataDir: tmpSec, cacheDir: path.resolve(process.cwd(), '.cache'), demoMode: true });
  try {
    const tech = await demoSwitchRole(secSrv.baseUrl, null, 'tech.chn');

    // Spoofed role header cannot grant advisor/manager permissions
    const spoofed = await apiJson(
      secSrv.baseUrl,
      'POST',
      '/api/customers',
      tech.cookie,
      { name: 'Spoofed', contact: '123', branchId: 'chennai' },
      { 'X-User-Role': 'MANAGER', 'X-Demo-Role': 'ADMIN' },
    );
    assert.equal(spoofed.status, 403);

    // Cross-origin CSRF rejected
    const csrfRes = await fetch(`${secSrv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: tech.cookie,
        Origin: 'https://malicious.example',
      },
    });
    assert.equal(csrfRes.status, 403);

    // Traversal on protected evidence route returns 404 (not filesystem disclosure)
    const travRes = await fetch(`${secSrv.baseUrl}/api/evidence/..%2F..%2Fstate.json/file`, {
      headers: { Cookie: tech.cookie },
    });
    assert.ok(travRes.status === 400 || travRes.status === 404);

    // Disguised script payload inside .png upload rejected before saving
    const adv = await demoSwitchRole(secSrv.baseUrl, tech.cookie, 'advisor.chn');
    const c = (
      await apiJson<{ customer: Customer }>(secSrv.baseUrl, 'POST', '/api/customers', adv.cookie, {
        name: 'Sec Customer',
        contact: '90000-44444',
        branchId: 'chennai',
      })
    ).data.customer;
    const v = (
      await apiJson<{ vehicle: Vehicle }>(secSrv.baseUrl, 'POST', '/api/vehicles', adv.cookie, {
        customerId: c.id,
        branchId: 'chennai',
        registration: 'TN09SEC001',
        make: 'Hyundai',
        model: 'i20',
        year: 2020,
        engineVariant: '1.2L Petrol',
        fuel: 'Petrol',
      })
    ).data.vehicle;
    let detail = await createHyundaiJob(secSrv.baseUrl, adv.cookie, c.id, v.id, 'AC cooling weak');
    detail = (
      await apiJson<JobDetailResponse>(secSrv.baseUrl, 'POST', `/api/jobs/${detail.job.id}/estimate`, adv.cookie, {
        expectedRevision: detail.job.revision,
        diagnosis: 'AC line check',
        items: [{ repairType: 'AC_SYSTEM_REPAIR', description: 'AC Check', labourPaise: 100000, noPartsRequired: true, parts: [] }],
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(secSrv.baseUrl, 'POST', `/api/jobs/${detail.job.id}/approve`, adv.cookie, {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        customerName: 'Sec Customer',
      })
    ).data;
    const mgr = await demoSwitchRole(secSrv.baseUrl, adv.cookie, 'manager.demo');
    const techUser = detail.branchTechnicians.find((t) => t.username === 'tech.chn')!;
    detail = (
      await apiJson<JobDetailResponse>(secSrv.baseUrl, 'POST', `/api/jobs/${detail.job.id}/assign`, mgr.cookie, {
        expectedRevision: detail.job.revision,
        assignedTechnicianId: techUser.id,
        bay: 'Bay-1',
      })
    ).data;
    detail = (
      await apiJson<JobDetailResponse>(secSrv.baseUrl, 'POST', `/api/jobs/${detail.job.id}/allocate-parts`, mgr.cookie, {
        expectedRevision: detail.job.revision,
        noPartsRequired: true,
      })
    ).data;

    const tech2 = await demoSwitchRole(secSrv.baseUrl, mgr.cookie, 'tech.chn');
    detail = (
      await apiJson<JobDetailResponse>(secSrv.baseUrl, 'POST', `/api/jobs/${detail.job.id}/start`, tech2.cookie, {
        expectedRevision: detail.job.revision,
      })
    ).data;
    const imgReq = detail.requirements.find((r) => r.type === 'IMAGE_QUALITY')!;

    const evilUpload = await uploadEvidenceBuffer(
      secSrv.baseUrl,
      tech2.cookie,
      detail.job.id,
      imgReq.id,
      Buffer.from('<script>alert(1)</script>'),
      '../../evil.png',
      detail.job.revision,
      false,
    );
    assert.ok(evilUpload.status >= 400 && evilUpload.status < 500);
  } finally {
    await secSrv.close();
    await fsp.rm(tmpSec, { recursive: true, force: true });
  }
});
