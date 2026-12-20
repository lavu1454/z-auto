import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { EMBEDDING_STRATEGY_VERSION } from '../src/server/knowledge.ts';
import type {
  Booking,
  Customer,
  EvidenceRecord,
  Invoice,
  JobDetailResponse,
  JobRequirementSnapshot,
  PublicUser,
  RepairCase,
  RepairCaseListResponse,
  RepairCasesIndexResponse,
  SimilarCasesSearchResponse,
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
): Promise<{ status: number; data: T & { code?: string; message?: string } }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Cookie: cookie,
      'X-Requested-With': 'XMLHttpRequest',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    data: (text ? JSON.parse(text) : {}) as T & { code?: string; message?: string },
  };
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

test('Innovation 1 v2: enriched 76 seed cases, idempotent migration preserving WORKSHOP_JOB & exclusions, structured BGE matchExplanation, full delivery publication & follow-up sync', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-ci-v2-'));
  const migrationDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-ci-migrate-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const demoPassword = process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026';
  const openServers: Array<{ close: () => Promise<void> }> = [];

  try {
    // =========================================================================
    // 1. Fresh boot -> inspect enriched 76 seed repair cases & real BGE indexing
    // =========================================================================
    const srv1 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv1);

    const admin = await loginAs(srv1.baseUrl, 'admin.demo', demoPassword);
    const manager = await loginAs(srv1.baseUrl, 'manager.demo', demoPassword);
    const advisorChn = await loginAs(srv1.baseUrl, 'advisor.chn', demoPassword);
    const partsChn = await loginAs(srv1.baseUrl, 'parts.chn', demoPassword);
    const techChn = await loginAs(srv1.baseUrl, 'tech.chn', demoPassword);
    const qcChn = await loginAs(srv1.baseUrl, 'qc.demo', demoPassword);
    const billingChn = await loginAs(srv1.baseUrl, 'billing.chn', demoPassword);

    const listRes = await apiJson<RepairCaseListResponse>(
      srv1.baseUrl,
      'GET',
      '/api/repair-cases',
      techChn.cookie,
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.status.total, 76);
    assert.equal(listRes.data.status.eligible, 68);

    // Every seed case should carry structured enrichment fields and authentic nulls (no invented OEM specs)
    const nullOdometerCount = listRes.data.cases.filter((c) => c.odometerKm === null).length;
    const nullCostCount = listRes.data.cases.filter((c) => c.historicalCostPaise === null).length;
    assert.ok(nullOdometerCount > 0, 'Expected unrecorded odometerKm nulls to be preserved accurately');
    assert.ok(nullCostCount > 0, 'Expected unrecorded historicalCostPaise nulls to be preserved accurately');

    const case208 = listRes.data.cases.find((c) => c.id === 'CASE-208');
    assert.ok(case208);
    assert.equal(case208.enrichmentVersion, 2);
    assert.ok(case208.affectedSystem && case208.affectedSystem.length > 0);
    assert.ok(case208.complaintCategory && case208.complaintCategory.length > 0);
    assert.ok(case208.symptomDuration);
    assert.ok(case208.occurrenceConditions);
    assert.ok(case208.diagnosticInvestigations && case208.diagnosticInvestigations.length > 0);
    assert.ok(case208.ruledOutCauses && case208.ruledOutCauses.length > 0);
    assert.ok(case208.tasksPerformed && case208.tasksPerformed.length > 0);
    assert.ok(case208.partsConsumed && case208.partsConsumed.length > 0);
    assert.ok(case208.qcOutcome && (case208.qcOutcome.evidenceSummary?.length ?? 0) > 0);
    assert.ok(case208.technicianRef && case208.technicianRef.startsWith('TECH-'));
    assert.ok(case208.followUpStatus);
    assert.ok(case208.timeline && case208.timeline.length >= 4);

    // Index with real BGE-small using v2-structured-context strategy
    const indexRes = await apiJson<RepairCasesIndexResponse>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      admin.cookie,
      { batchSize: 8 },
    );
    assert.equal(indexRes.status, 200);
    assert.equal(indexRes.data.newlyIndexed, 68);
    assert.equal(indexRes.data.status.strategyVersion, EMBEDDING_STRATEGY_VERSION);

    // =========================================================================
    // 2. Full real job workflow -> delivered -> enriched PII-free publication
    // =========================================================================
    const custRes = await apiJson<{ customer: Customer }>(
      srv1.baseUrl,
      'POST',
      '/api/customers',
      advisorChn.cookie,
      { name: 'Priya Subramanian', contact: '+91-98401-77889', branchId: 'chennai' },
    );
    assert.equal(custRes.status, 201);

    const vehRes = await apiJson<{ vehicle: Vehicle }>(
      srv1.baseUrl,
      'POST',
      '/api/vehicles',
      advisorChn.cookie,
      {
        customerId: custRes.data.customer.id,
        branchId: 'chennai',
        registration: 'TN09CI2026',
        make: 'Tata',
        model: 'Nexon',
        year: 2022,
        engineVariant: '1.2L Revotron Turbo',
        fuel: 'Petrol',
      },
    );
    assert.equal(vehRes.status, 201);

    const bookRes = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn.cookie,
      {
        customerId: custRes.data.customer.id,
        vehicleId: vehRes.data.vehicle.id,
        branchId: 'chennai',
        serviceType: 'MINOR_REPAIR',
        complaint: 'Engine oil leak smell and oil warning flicker after highway run',
        complaintDetails: 'Subtle oil weep noticed near filter housing base.',
        symptomDuration: '5 days',
        walkIn: true,
      },
    );
    assert.equal(bookRes.status, 201);
    const bookingId = bookRes.data.booking.id;

    assert.equal(
      (await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${bookingId}/check-in`, advisorChn.cookie, {})).status,
      200,
    );
    assert.equal(
      (
        await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${bookingId}/inspect`, advisorChn.cookie, {
          odometerKm: 41850,
          fuelLevel: '3/4',
          notes: 'Underbody shield oil dampness around spin-on oil filter.',
        })
      ).status,
      200,
    );

    const jobCreate = await apiJson<{ job: { id: string; revision: number } }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${bookingId}/job-card`,
      advisorChn.cookie,
      {},
    );
    assert.equal(jobCreate.status, 201);
    const jobId = jobCreate.data.job.id;
    let rev = jobCreate.data.job.revision;

    // Structured Diagnosis entry
    const diagPatch = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${jobId}`,
      techChn.cookie,
      {
        expectedRevision: rev,
        affectedSystem: 'Engine Lubrication & Oil Filter Seal',
        structuredSymptoms: ['oil pressure lamp flicker at hot idle', 'oil weep at filter base'],
        symptomConditions: 'Occurs at hot idle immediately after highway cruising',
        dtc: ['P0524'],
        diagnosticTests: [
          {
            testName: 'Hot Idle Oil Pressure Gauge Check',
            observedResult: 'Pressure fluctuated at filter bypass seam',
            measuredValue: '1.1',
            unit: 'bar',
            notes: 'Pinched filter O-ring gasket confirmed under UV inspection',
          },
        ],
        ruledOutCauses: ['Oil pressure switch wiring open circuit'],
        diagnosis: 'Verified gasket weep on spin-on oil filter causing hot-idle oil pressure drop.',
        actualCause: 'Deformed spin-on oil filter seal gasket',
      },
    );
    assert.equal(diagPatch.status, 200);
    rev = diagPatch.data.job.revision;

    // Estimate -> Approve -> Assign -> Parts Issue -> Evidence -> QC -> Invoice -> Payment -> Release
    const est = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/estimate`,
      advisorChn.cookie,
      {
        expectedRevision: rev,
        notes: 'Spin-on oil filter & gasket replacement with oil top-up',
        items: [
          {
            repairType: 'OIL_FILTER_REPLACEMENT',
            description: 'Replace spin-on engine oil filter and flush gasket seat',
            labourPaise: 90000,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1, unitPricePaise: 45000 }],
          },
        ],
      },
    );
    assert.equal(est.status, 200);
    rev = est.data.job.revision;

    const appRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/approve`,
      advisorChn.cookie,
      { expectedRevision: rev, decision: 'APPROVED', customerName: 'Priya Subramanian' },
    );
    assert.equal(appRes.status, 200);
    rev = appRes.data.job.revision;

    const assignRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/assign`,
      advisorChn.cookie,
      { expectedRevision: rev, assignedTechnicianId: techChn.user.id, bay: 'Bay-2' },
    );
    assert.equal(assignRes.status, 200);
    rev = assignRes.data.job.revision;

    const allocRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/allocate-parts`,
      partsChn.cookie,
      { expectedRevision: rev, noPartsRequired: false },
    );
    assert.equal(allocRes.status, 200);
    rev = allocRes.data.job.revision;

    const startRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/start`,
      techChn.cookie,
      { expectedRevision: rev },
    );
    assert.equal(startRes.status, 200);
    rev = startRes.data.job.revision;

    let latestDetail = startRes.data;
    for (const task of latestDetail.tasks) {
      const compRes = await apiJson<JobDetailResponse>(
        srv1.baseUrl,
        'POST',
        `/api/jobs/${jobId}/complete-task`,
        techChn.cookie,
        {
          expectedRevision: rev,
          taskId: task.id,
          actualWork: 'Replaced spin-on filter DEMO-FILTER-I20-A, torqued to spec, verified hot-idle pressure',
          actualCause: 'Deformed spin-on oil filter seal gasket',
          repairSummary: 'Replaced spin-on oil filter and verified zero leaks at hot idle',
          partsConsumed: [{ sku: 'DEMO-FILTER-I20-A', description: 'Engine Oil Filter Spin-on', qty: 1 }],
        },
      );
      assert.equal(compRes.status, 200);
      rev = compRes.data.job.revision;
      latestDetail = compRes.data;
    }

    // Upload required evidence
    for (const reqItem of latestDetail.requirements) {
      if (
        reqItem.validationStatus === 'PASSED' ||
        reqItem.type === 'QC_SUPERVISOR' ||
        reqItem.type === 'MATERIAL_ISSUE' ||
        reqItem.type === 'TECHNICIAN_CONFIRMATION'
      ) {
        continue;
      }
      const buf = await fetchFixtureBuffer(srv1.baseUrl, techChn.cookie, jobId, reqItem.id, 'valid');
      const up = await uploadEvidenceBuffer(
        srv1.baseUrl,
        techChn.cookie,
        jobId,
        reqItem.id,
        buf,
        `${reqItem.requirementKey.toLowerCase()}.png`,
        rev,
      );
      assert.equal(up.status, 201, `Evidence upload failed for ${reqItem.type}: ${up.data.message}`);
      rev = up.data.jobDetail!.job.revision;
    }

    // Submit QC -> APPROVED -> Invoice -> Payment -> Release
    const submitQc = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/submit-qc`,
      techChn.cookie,
      { expectedRevision: rev },
    );
    assert.equal(submitQc.status, 200);
    rev = submitQc.data.job.revision;

    const qcPass = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/qc-review`,
      qcChn.cookie,
      {
        expectedRevision: rev,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'No leaks at filter housing after 15-min road & idle pressure verification.',
        beforeAfterFindings: 'Before: hot-idle oil pressure 1.1 bar -> After: steady 2.4 bar without seep',
        taskChecks: submitQc.data.tasks.map((t) => ({
          taskId: t.id,
          repairType: t.repairType,
          passed: true,
        })),
      },
    );
    assert.equal(qcPass.status, 200);
    rev = qcPass.data.job.revision;

    const invRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/invoice`,
      billingChn.cookie,
      { expectedRevision: rev, estimateVersion: qcPass.data.job.estimate!.version },
    );
    assert.equal(invRes.status, 201);
    assert.ok(invRes.data.invoice);
    const createdInvoice: Invoice = invRes.data.invoice;
    rev = invRes.data.job.revision;

    const payRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/payment`,
      billingChn.cookie,
      {
        expectedRevision: rev,
        invoiceId: createdInvoice.id,
        estimateVersion: createdInvoice.estimateVersion,
        amountPaise: createdInvoice.totalPaise,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: 'UPI-CI-V2-001',
      },
    );
    assert.equal(payRes.status, 200);
    rev = payRes.data.job.revision;

    const relRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/release`,
      advisorChn.cookie,
      {
        expectedRevision: rev,
        confirmation: 'Released vehicle to customer after oil pressure verification',
        outcomeSummary: 'Spin-on oil filter leak sealed and verified at hot idle',
        handoverChecklist: [{ item: 'Filter leak check explained & key handed over', checked: true }],
      },
    );
    assert.equal(relRes.status, 200);
    const pubCaseId = relRes.data.delivery?.publishedCaseId;
    assert.ok(pubCaseId, 'Expected publishedCaseId on delivery record');

    // Inspect published WORKSHOP_JOB RepairCase
    const pubCaseRes = await apiJson<{ repairCase: RepairCase }>(
      srv1.baseUrl,
      'GET',
      `/api/repair-cases/${pubCaseId}`,
      manager.cookie,
    );
    assert.equal(pubCaseRes.status, 200);
    const pc = pubCaseRes.data.repairCase;
    assert.equal(pc.source, 'WORKSHOP_JOB');
    assert.equal(pc.sourceJobId, jobId);
    assert.equal(pc.odometerKm, 41850);
    assert.equal(pc.affectedSystem, 'Engine Lubrication & Oil Filter Seal');
    assert.deepEqual(pc.dtc, ['P0524']);
    assert.deepEqual(pc.ruledOutCauses, ['Oil pressure switch wiring open circuit']);
    assert.ok(pc.diagnosticInvestigations && pc.diagnosticInvestigations.length === 1);
    assert.equal(pc.diagnosticInvestigations[0].measuredValue, '1.1');
    assert.equal(pc.partsConsumed?.[0]?.sku, 'DEMO-FILTER-I20-A');
    assert.equal(pc.historicalCostPaise, createdInvoice.totalPaise);
    assert.equal(pc.qualityStatus, 'QC_PASSED');
    assert.equal(pc.qcOutcome?.decision, 'APPROVED');
    assert.match(pc.beforeAfterFindings ?? '', /2\.4 bar/);
    assert.ok(pc.technicianRef && pc.technicianRef.startsWith('TECH-'));
    assert.ok(pc.timeline && pc.timeline.length >= 4);

    // Zero customer PII in published case payload
    const rawJson = JSON.stringify(pc);
    assert.equal(rawJson.includes('Priya Subramanian'), false);
    assert.equal(rawJson.includes('98401-77889'), false);
    assert.equal(rawJson.includes('TN09CI2026'), false);

    // Post-delivery follow-up sync -> reflected on RepairCase followUpStatus without PII
    const fbRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/feedback`,
      advisorChn.cookie,
      {
        comment: 'Follow-up call scheduled 7 days post-delivery.',
        recurringComplaintStatus: 'MONITORING',
        followUpDate: '2026-12-28',
      },
    );
    assert.equal(fbRes.status, 201);

    const pcAfterFb = await apiJson<{ repairCase: RepairCase }>(
      srv1.baseUrl,
      'GET',
      `/api/repair-cases/${pubCaseId}`,
      manager.cookie,
    );
    assert.equal(pcAfterFb.data.repairCase.followUpStatus?.status, 'MONITORING');
    assert.equal(pcAfterFb.data.repairCase.followUpStatus?.followUpDate, '2026-12-28');

    // Index pending newly published case
    await apiJson<RepairCasesIndexResponse>(
      srv1.baseUrl,
      'POST',
      '/api/repair-cases/index-pending',
      admin.cookie,
      {},
    );

    // Second compatible Tata Nexon job (in Coimbatore) retrieves Chennai published case WITH matchExplanation
    const advisorCbe = await loginAs(srv1.baseUrl, 'advisor.cbe', demoPassword);
    const techCbe = await loginAs(srv1.baseUrl, 'tech.cbe', demoPassword);

    const secondCust = await apiJson<{ customer: Customer }>(
      srv1.baseUrl,
      'POST',
      '/api/customers',
      advisorCbe.cookie,
      { name: 'Rohan Iyer', contact: '+91-98401-00998', branchId: 'coimbatore' },
    );
    assert.equal(secondCust.status, 201);
    const secondVeh = await apiJson<{ vehicle: Vehicle }>(
      srv1.baseUrl,
      'POST',
      '/api/vehicles',
      advisorCbe.cookie,
      {
        customerId: secondCust.data.customer.id,
        branchId: 'coimbatore',
        registration: 'TN37NX4402',
        make: 'Tata',
        model: 'Nexon',
        year: 2023,
        engineVariant: '1.2L Revotron Turbo',
        fuel: 'Petrol',
      },
    );
    assert.equal(secondVeh.status, 201);
    const secondBook = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      '/api/bookings',
      advisorCbe.cookie,
      {
        customerId: secondCust.data.customer.id,
        vehicleId: secondVeh.data.vehicle.id,
        branchId: 'coimbatore',
        complaint: 'Oil pressure flicker and oil weep near filter housing after highway drive',
        walkIn: true,
      },
    );
    assert.equal(secondBook.status, 201);
    const b2Id = secondBook.data.booking.id;
    assert.equal(
      (await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${b2Id}/check-in`, advisorCbe.cookie, {})).status,
      200,
    );
    assert.equal(
      (
        await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${b2Id}/inspect`, advisorCbe.cookie, {
          odometerKm: 28900,
          fuelLevel: 'Half',
          notes: 'Intake inspection completed.',
        })
      ).status,
      200,
    );
    const j2 = await apiJson<{ job: { id: string; revision: number } }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${b2Id}/job-card`,
      advisorCbe.cookie,
      {},
    );
    assert.equal(j2.status, 201);
    const j2Patch = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${j2.data.job.id}`,
      techCbe.cookie,
      {
        expectedRevision: j2.data.job.revision,
        affectedSystem: 'Engine Lubrication & Oil Filter Seal',
        dtc: ['P0524'],
      },
    );
    assert.equal(j2Patch.status, 200);
    const simRes = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${j2.data.job.id}/similar-cases`,
      techCbe.cookie,
      { expectedRevision: j2Patch.data.job.revision },
    );
    assert.equal(simRes.status, 200);
    const foundMatch = simRes.data.matches.find((m) => m.caseId === pubCaseId);
    assert.ok(foundMatch, 'Coimbatore job should match cross-branch Chennai published WORKSHOP_JOB case');
    assert.ok(foundMatch.matchExplanation);
    assert.equal(foundMatch.matchExplanation.yearDelta, 1);
    assert.deepEqual(foundMatch.matchedDtc, ['P0524']);
    assert.ok(foundMatch.matchExplanation.reasons.length >= 2);
    const fetchedSecondDetail = await apiJson<{ repairCase: RepairCase }>(
      srv1.baseUrl,
      'GET',
      `/api/repair-cases/${foundMatch.caseId}`,
      techChn.cookie,
    );
    assert.equal(fetchedSecondDetail.status, 200);
    assert.ok(
      fetchedSecondDetail.data.repairCase.partsConsumed &&
        fetchedSecondDetail.data.repairCase.partsConsumed.length === 1,
    );

    // Flag repeat excludes published case immediately and persists across restart
    const flagRes = await apiJson<{ repairCase: RepairCase }>(
      srv1.baseUrl,
      'POST',
      `/api/repair-cases/${pubCaseId}/flag-repeat`,
      manager.cookie,
      { reason: 'Repeat hot-idle oil leak reported within 10 days' },
    );
    assert.equal(flagRes.status, 200);
    assert.equal(flagRes.data.repairCase.followUpStatus?.status, 'CONFIRMED_REPEAT');

    const simAfterFlag = await apiJson<SimilarCasesSearchResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${j2.data.job.id}/similar-cases`,
      techCbe.cookie,
      {},
    );
    assert.equal(simAfterFlag.data.matches.some((m) => m.caseId === pubCaseId), false);
    await srv1.close();

    // Restart verification
    const srv1Restart = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv1Restart);
    const postRestartManager = await loginAs(srv1Restart.baseUrl, 'manager.demo', demoPassword);
    const pcRestart = await apiJson<{ repairCase: RepairCase }>(
      srv1Restart.baseUrl,
      'GET',
      `/api/repair-cases/${pubCaseId}`,
      postRestartManager.cookie,
    );
    assert.equal(pcRestart.data.repairCase.eligibleForRetrieval, false);
    assert.equal(pcRestart.data.repairCase.followUpStatus?.status, 'CONFIRMED_REPEAT');
    await srv1Restart.close();

    // =========================================================================
    // 3. Seed v1 -> v2 upgrade migration preserves WORKSHOP_JOB & exclusions
    // =========================================================================
    const srvSeed = await startTestHttpServer(migrationDir, cacheDir);
    openServers.push(srvSeed);
    await srvSeed.ctx.store.mutate((draft) => {
      draft.seedMeta.repairCasesEnrichmentVersion = 1;
      // Downgrade CASE-093 back to v1 shape to simulate pre-enrichment persisted state
      const c93 = draft.repairCases.find((c) => c.id === 'CASE-093')!;
      delete c93.affectedSystem;
      delete c93.diagnosticInvestigations;
      delete c93.qcOutcome;
      c93.enrichmentVersion = 1;

      // Mark CASE-208 excluded by manager at runtime
      const c208 = draft.repairCases.find((c) => c.id === 'CASE-208')!;
      c208.repeatComplaint = true;
      c208.qualityStatus = 'UNDER_REVIEW';
      c208.eligibleForRetrieval = false;
      c208.indexStatus = 'EXCLUDED';

      // Add a pre-existing WORKSHOP_JOB repair case that MUST NOT be overwritten
      draft.repairCases.push({
        id: 'CASE-WORKSHOP-CUSTOM-1',
        source: 'WORKSHOP_JOB',
        synthetic: false,
        provenance: 'User custom workshop case',
        branchId: 'chennai',
        tenantId: draft.tenantId,
        vehicle: {
          make: 'Tata',
          model: 'Nexon',
          year: 2022,
          engineVariant: '1.2L Revotron Turbo',
          fuel: 'Petrol',
        },
        complaint: 'Custom user complaint preserved across migration',
        dtc: [],
        symptomTags: ['custom'],
        testsPerformed: ['Custom user test'],
        rootCause: 'Custom root cause',
        repairSummary: 'Custom repair summary',
        qualityStatus: 'QC_PASSED',
        repeatComplaint: false,
        completedAt: '2026-06-15T10:00:00.000Z',
        sourceJobId: 'custom-job-1',
        eligibleForRetrieval: true,
        embeddingMetadata: null,
        indexStatus: 'PENDING',
      });
    });
    await srvSeed.close();

    const srvMigrated = await startTestHttpServer(migrationDir, cacheDir);
    openServers.push(srvMigrated);
    const migSnap = srvMigrated.ctx.store.getSnapshot();
    assert.equal(migSnap.seedMeta.repairCasesEnrichmentVersion, 2);

    const migC93 = migSnap.repairCases.find((c) => c.id === 'CASE-093')!;
    assert.equal(migC93.enrichmentVersion, 2);
    assert.ok(migC93.affectedSystem && migC93.diagnosticInvestigations);

    const migC208 = migSnap.repairCases.find((c) => c.id === 'CASE-208')!;
    assert.equal(migC208.enrichmentVersion, 2);
    assert.equal(migC208.repeatComplaint, true, 'Runtime repeat exclusion must survive seed migration');
    assert.equal(migC208.eligibleForRetrieval, false);
    assert.equal(migC208.indexStatus, 'EXCLUDED');

    const customCase = migSnap.repairCases.find((c) => c.id === 'CASE-WORKSHOP-CUSTOM-1');
    assert.ok(customCase, 'Pre-existing WORKSHOP_JOB record must not be deleted or overwritten');
    assert.equal(customCase.complaint, 'Custom user complaint preserved across migration');
    await srvMigrated.close();
  } finally {
    await Promise.allSettled(openServers.map((s) => s.close()));
    await fsp.rm(tmpDataDir, { recursive: true, force: true });
    await fsp.rm(migrationDir, { recursive: true, force: true });
  }
});
