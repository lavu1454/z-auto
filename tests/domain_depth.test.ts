import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Jimp } from 'jimp';
import { createApiServer } from '../src/server/app.ts';
import type {
  Booking,
  Customer,
  EvidenceRecord,
  JobDetailResponse,
  JobRequirementSnapshot,
  PublicUser,
  Vehicle,
  VehicleServiceHistoryResponse,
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

test('Domain Depth 1: legacy schemaVersion 1 migration preserves timestamps without fabricating workLogs', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-v1-mig-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const openServers: Array<{ close: () => Promise<void> }> = [];

  try {
    // 1. Seed a clean store first to obtain valid seeded branches/users/inventory/templates/cases,
    // then rewrite state.json as a strict schemaVersion: 1 payload containing a legacy job.
    const srvInit = await startTestHttpServer(tmpDataDir, cacheDir);
    await srvInit.close();

    const statePath = path.join(tmpDataDir, 'state.json');
    const rawCurrent = JSON.parse(await fsp.readFile(statePath, 'utf8')) as Record<string, unknown>;

    const legacyTimestamp = '2025-11-15T10:00:00.000Z';
    const legacyCustomerId = 'cust-legacy-v1-001';
    const legacyVehicleId = 'veh-legacy-v1-001';
    const legacyBookingId = 'bkg-legacy-v1-001';
    const legacyJobId = 'job-legacy-v1-001';
    const legacyTaskId = 'task-legacy-v1-001';
    const advisorId = (rawCurrent.users as Array<{ id: string; username: string }>).find(
      (u) => u.username === 'advisor.chn',
    )!.id;

    const v1State: Record<string, unknown> = {
      ...rawCurrent,
      schemaVersion: 1,
      customers: [
        {
          id: legacyCustomerId,
          branchId: 'chennai',
          name: 'Legacy Customer One',
          contact: '+91-9000011111',
          demo: false,
          createdAt: legacyTimestamp,
          createdBy: advisorId,
          updatedAt: legacyTimestamp,
          updatedBy: advisorId,
        },
      ],
      vehicles: [
        {
          id: legacyVehicleId,
          customerId: legacyCustomerId,
          branchId: 'chennai',
          registration: 'TN09V10001',
          make: 'Hyundai',
          model: 'i20',
          year: 2020,
          engineVariant: '1.2L Kappa Petrol',
          fuel: 'Petrol',
          demo: false,
          createdAt: legacyTimestamp,
          createdBy: advisorId,
          updatedAt: legacyTimestamp,
          updatedBy: advisorId,
        },
      ],
      bookings: [
        {
          id: legacyBookingId,
          branchId: 'chennai',
          customerId: legacyCustomerId,
          vehicleId: legacyVehicleId,
          appointmentAt: legacyTimestamp,
          complaint: 'Legacy v1 clutch noise complaint',
          walkIn: false,
          status: 'JOB_CREATED',
          checkedInAt: legacyTimestamp,
          checkedInBy: advisorId,
          inspection: {
            odometerKm: 41200,
            fuelLevel: 'Half',
            notes: 'Legacy walkaround check',
            inspectedAt: legacyTimestamp,
            inspectedBy: advisorId,
          },
          jobId: legacyJobId,
          repeatOfJobId: null,
          demo: false,
          createdAt: legacyTimestamp,
          createdBy: advisorId,
          updatedAt: legacyTimestamp,
          updatedBy: advisorId,
        },
      ],
      jobs: [
        {
          id: legacyJobId,
          displayNumber: 'JC-CHN-V1-001',
          branchId: 'chennai',
          bookingId: legacyBookingId,
          customerId: legacyCustomerId,
          vehicleId: legacyVehicleId,
          stage: 'JOB_CREATED',
          complaint: 'Legacy v1 clutch noise complaint',
          dtc: [],
          diagnosis: 'Initial legacy check',
          actualCause: '',
          repairSummary: '',
          estimateVersion: 0,
          estimate: null,
          estimateHistory: [],
          assignedTechnicianId: null,
          bay: null,
          partsMode: 'UNSET',
          taskIds: [legacyTaskId],
          approval: null,
          approvalHistory: [],
          qcReviewId: null,
          invoiceId: null,
          deliveredAt: null,
          repeatOfJobId: null,
          revision: 1,
          demo: false,
          createdAt: legacyTimestamp,
          createdBy: advisorId,
          updatedAt: legacyTimestamp,
          updatedBy: advisorId,
        },
      ],
      tasks: [
        {
          id: legacyTaskId,
          jobId: legacyJobId,
          repairType: 'GENERAL_INSPECTION',
          description: 'Legacy clutch inspection',
          requiredPartSku: [],
          requiredParts: [],
          status: 'PENDING',
          actualWork: '',
          completedAt: null,
          completedBy: null,
          templateVersion: 1,
          approvedEstimateVersion: 1,
        },
      ],
    };
    delete v1State.workLogs;

    await fsp.writeFile(statePath, JSON.stringify(v1State, null, 2), 'utf8');

    // 2. Restart server over schemaVersion: 1 file
    const srvMigrated = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srvMigrated);

    const healthRes = await fetch(`${srvMigrated.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      status: string;
      store: { schemaVersion: number };
    };
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.store.schemaVersion, 2);

    const advisorChn = await loginAs(srvMigrated.baseUrl, 'advisor.chn', 'ZAutoDemo#2026');
    const detailRes = await apiJson<JobDetailResponse>(
      srvMigrated.baseUrl,
      'GET',
      `/api/jobs/${legacyJobId}`,
      advisorChn.cookie,
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.job.createdAt, legacyTimestamp);
    assert.equal(detailRes.data.job.updatedAt, legacyTimestamp);
    assert.equal(detailRes.data.workLogs.length, 0, 'Migration must not fabricate historical workLogs');
    assert.equal(detailRes.data.booking.inspection?.odometerKm, 41200);
    assert.equal(detailRes.data.booking.inspection?.fuelLevel, 'Half');

    // 3. Verify subsequent mutation succeeds cleanly and writes schemaVersion: 2
    const patchRes = await apiJson<JobDetailResponse>(
      srvMigrated.baseUrl,
      'PATCH',
      `/api/jobs/${legacyJobId}`,
      advisorChn.cookie,
      {
        expectedRevision: detailRes.data.job.revision,
        affectedSystem: 'Transmission / Clutch',
        actualCause: 'Worn release bearing inspected',
      },
    );
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.job.affectedSystem, 'Transmission / Clutch');

    const savedAfterMutation = JSON.parse(await fsp.readFile(statePath, 'utf8')) as {
      schemaVersion: number;
      workLogs: unknown[];
    };
    assert.equal(savedAfterMutation.schemaVersion, 2);
    assert.ok(Array.isArray(savedAfterMutation.workLogs));
  } finally {
    for (const s of openServers) {
      await s.close().catch(() => undefined);
    }
    await fsp.rm(tmpDataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Domain Depth 2: full workshop lifecycle persistence, attachments, work logs, history & routine workflow', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-depth-full-'));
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
    // A. Customer & Vehicle Registration
    // =========================================================================
    const custRes = await apiJson<{ customer: Customer }>(
      srv1.baseUrl,
      'POST',
      '/api/customers',
      advisorChn.cookie,
      {
        name: 'Deep Domain Customer',
        contact: '+91-9840012345',
        branchId: 'chennai',
      },
    );
    assert.equal(custRes.status, 201);
    const customerId = custRes.data.customer.id;

    const vehRes = await apiJson<{ vehicle: Vehicle }>(
      srv1.baseUrl,
      'POST',
      '/api/vehicles',
      advisorChn.cookie,
      {
        customerId,
        branchId: 'chennai',
        registration: 'TN09DD2026',
        make: 'Hyundai',
        model: 'i20',
        year: 2021,
        engineVariant: '1.2L Kappa Petrol',
        fuel: 'Petrol',
      },
    );
    assert.equal(vehRes.status, 201);
    const vehicleId = vehRes.data.vehicle.id;

    // =========================================================================
    // B. Booking, Intake Attachment (PNG + SHA-256), Walkaround Checklist
    // =========================================================================
    const preferredDeliveryIso = new Date(Date.now() + 8 * 3600_000).toISOString();
    const bkgRes = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn.cookie,
      {
        customerId,
        vehicleId,
        branchId: 'chennai',
        serviceType: 'AC_COOLING',
        complaint: 'AC cooling weak in afternoon city traffic',
        complaintDetails: 'Cabin vent temperature stays warm at idle; compressor cycles rapidly.',
        symptomDuration: '2 weeks',
        preferredDeliveryAt: preferredDeliveryIso,
        walkIn: false,
      },
    );
    assert.equal(bkgRes.status, 201);
    assert.equal(bkgRes.data.booking.serviceType, 'AC_COOLING');
    assert.equal(bkgRes.data.booking.symptomDuration, '2 weeks');
    const bookingId = bkgRes.data.booking.id;

    const checkInRes = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${bookingId}/check-in`,
      advisorChn.cookie,
      {},
    );
    assert.equal(checkInRes.status, 200);

    // Upload real PNG intake photo
    const intakeImg = new Jimp({ width: 320, height: 240, color: 0x225588ff });
    const intakePng = await intakeImg.getBuffer('image/png');
    const expectedIntakeSha = crypto.createHash('sha256').update(intakePng).digest('hex');

    const attForm = new FormData();
    attForm.append('file', new Blob([new Uint8Array(intakePng)], { type: 'image/png' }), 'intake-bumper.png');
    attForm.append('caption', 'Front bumper & cluster check');
    const attUploadRes = await fetch(
      `${srv1.baseUrl}/api/bookings/${bookingId}/attachments`,
      {
        method: 'POST',
        headers: {
          Cookie: advisorChn.cookie,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: attForm,
      },
    );
    assert.equal(attUploadRes.status, 201);
    const attJson = (await attUploadRes.json()) as {
      attachment: { id: string; sha256: string; caption?: string };
    };
    assert.equal(attJson.attachment.sha256, expectedIntakeSha);
    assert.equal(attJson.attachment.caption, 'Front bumper & cluster check');

    // Cross-branch user cannot download intake attachment
    const crossAttRes = await fetch(
      `${srv1.baseUrl}/api/bookings/${bookingId}/attachments/${attJson.attachment.id}/file`,
      { headers: { Cookie: advisorCbe.cookie } },
    );
    assert.equal(crossAttRes.status, 403);

    // Authorized branch user downloads valid PNG matching SHA-256
    const authAttRes = await fetch(
      `${srv1.baseUrl}/api/bookings/${bookingId}/attachments/${attJson.attachment.id}/file`,
      { headers: { Cookie: advisorChn.cookie } },
    );
    assert.equal(authAttRes.status, 200);
    assert.equal(authAttRes.headers.get('content-type'), 'image/png');
    const downloadedBuf = Buffer.from(await authAttRes.arrayBuffer());
    assert.equal(crypto.createHash('sha256').update(downloadedBuf).digest('hex'), expectedIntakeSha);

    const inspectRes = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${bookingId}/inspect`,
      advisorChn.cookie,
      {
        odometerKm: 48320,
        fuelLevel: 'Three-Quarters',
        notes: 'Vehicle clean overall, minor scuff on left rear door.',
        existingCondition: 'Good - Minor Scuffs',
        damageNotes: 'Light scuff on rear left door lower edge',
        checklist: [
          { item: 'Exterior Body & Glass', status: 'ATTENTION', note: 'Rear door scuff' },
          { item: 'Tyres & Wheels', status: 'OK' },
          { item: 'Interior & Controls', status: 'OK' },
          { item: 'Instrument Warning Lights', status: 'OK' },
          { item: 'Under-Hood Fluid Levels', status: 'OK' },
        ],
      },
    );
    assert.equal(inspectRes.status, 200);
    assert.equal(inspectRes.data.booking.inspection?.attachments?.length, 1);

    const createJobRes = await apiJson<{ job: { id: string; revision: number } }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${bookingId}/job-card`,
      advisorChn.cookie,
      {},
    );
    assert.equal(createJobRes.status, 201);
    const jobId = createJobRes.data.job.id;

    // =========================================================================
    // C. Structured Diagnosis & Diagnostic Tests
    // =========================================================================
    const diagRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${jobId}`,
      advisorChn.cookie,
      {
        expectedRevision: createJobRes.data.job.revision,
        affectedSystem: 'HVAC / A/C Refrigerant Circuit',
        structuredSymptoms: ['Warm air at idle', 'Frequent clutch cycling'],
        symptomConditions: 'Occurs at idle in ambient temperature above 32C',
        dtc: ['P0532'],
        diagnosticTests: [
          {
            testName: 'A/C High/Low Manifold Pressure Test',
            observedResult: 'Low static and operating pressure observed',
            measuredValue: '195',
            unit: 'kPa',
            notes: 'Confirmed trace dye leak at condenser coupling',
          },
        ],
        ruledOutCauses: ['Cabin blower motor fault', 'Compressor relay failure'],
        diagnosis: 'Refrigerant loss via condenser coupling O-ring',
        actualCause: 'Aged condenser O-ring caused refrigerant pressure drop (P0532)',
      },
    );
    assert.equal(diagRes.status, 200);
    assert.equal(diagRes.data.job.serviceType, 'AC_COOLING');
    assert.equal(diagRes.data.job.affectedSystem, 'HVAC / A/C Refrigerant Circuit');
    assert.equal(diagRes.data.job.diagnosticTests?.length, 1);
    assert.equal(diagRes.data.job.diagnosticTests?.[0].measuredValue, '195');
    assert.equal(diagRes.data.job.ruledOutCauses?.length, 2);
    assert.equal(diagRes.data.booking.inspection?.attachments?.length, 1);

    // =========================================================================
    // D. Estimate with Duration + Approval History
    // =========================================================================
    const estRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/estimate`,
      advisorChn.cookie,
      {
        expectedRevision: diagRes.data.job.revision,
        diagnosis: 'Replace refrigerant & verify AC compressor clutch sensor circuit',
        dtc: ['P0532'],
        notes: 'Includes nitrogen leak check and vacuum recharge',
        items: [
          {
            repairType: 'AC_SYSTEM_REPAIR',
            description: 'Evacuate, replace condenser O-ring and recharge R134a refrigerant',
            labourPaise: 95000,
            estimatedDurationMinutes: 75,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-AC-PART-A', qty: 1, unitPricePaise: 120000 }],
          },
          {
            repairType: 'GENERAL_INSPECTION',
            description: 'Verify vent cooling performance at idle',
            labourPaise: 35000,
            estimatedDurationMinutes: 25,
            noPartsRequired: true,
            parts: [],
          },
        ],
      },
    );
    assert.equal(estRes.status, 200);
    assert.equal(estRes.data.job.estimate?.totalEstimatedDurationMinutes, 100);

    const appRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/approve`,
      advisorChn.cookie,
      {
        expectedRevision: estRes.data.job.revision,
        decision: 'APPROVED',
        customerName: 'Deep Domain Customer',
        note: 'Approved over phone at 11:15 AM',
      },
    );
    assert.equal(appRes.status, 200);
    assert.equal(appRes.data.job.approvalHistory?.length, 1);
    assert.equal(appRes.data.job.approvalHistory?.[0].decision, 'APPROVED');

    const assignRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/assign`,
      advisorChn.cookie,
      {
        expectedRevision: appRes.data.job.revision,
        assignedTechnicianId: techChn.user.id,
        bay: 'Bay-2',
      },
    );
    assert.equal(assignRes.status, 200);

    const allocRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/allocate-parts`,
      partsChn.cookie,
      {
        expectedRevision: assignRes.data.job.revision,
        noPartsRequired: false,
      },
    );
    assert.equal(allocRes.status, 200);

    const startRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/start`,
      techChn.cookie,
      { expectedRevision: allocRes.data.job.revision },
    );
    assert.equal(startRes.status, 200);
    assert.ok(startRes.data.tasks[0].startedAt, 'Task startedAt timestamp must be set when repair starts');

    // =========================================================================
    // E. Task Work Logs (append-only, cross-branch blocked) & Task Completion
    // =========================================================================
    const techCbe = await loginAs(srv1.baseUrl, 'tech.cbe', 'ZAutoDemo#2026');
    const forbiddenLog = await apiJson(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/work-logs`,
      techCbe.cookie,
      {
        taskId: startRes.data.tasks[0].id,
        action: 'TASK_PROGRESS_LOG',
        note: 'Cross branch attempt should fail',
      },
    );
    assert.equal(forbiddenLog.status, 403);

    const logRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/work-logs`,
      techChn.cookie,
      {
        expectedRevision: startRes.data.job.revision,
        taskId: startRes.data.tasks[0].id,
        action: 'TASK_PROGRESS_LOG',
        note: 'Vacuum held 25 minutes with zero pressure rise before R134a fill',
        partsConsumed: [{ sku: 'DEMO-AC-PART-A', qty: 1 }],
      },
    );
    assert.equal(logRes.status, 201);
    assert.ok(
      logRes.data.workLogs.some((w) => w.action === 'TASK_PROGRESS_LOG'),
      'Appended work log must be recorded',
    );

    let detail = logRes.data;
    // Complete tasks with partsConsumed
    for (const task of detail.tasks) {
      const done = await apiJson<JobDetailResponse>(
        srv1.baseUrl,
        'POST',
        `/api/jobs/${jobId}/complete-task`,
        techChn.cookie,
        {
          expectedRevision: detail.job.revision,
          taskId: task.id,
          actualWork: `Executed ${task.repairType} and logged pressure stability`,
          partsConsumed: task.requiredParts.map((p) => ({ sku: p.sku, qty: p.qty })),
          actualCause: 'Aged condenser O-ring caused refrigerant pressure drop (P0532)',
          repairSummary: 'Replaced condenser O-ring, recharged R134a refrigerant and verified vent temperature.',
        },
      );
      assert.equal(done.status, 200);
      detail = done.data;
    }
    assert.ok(detail.tasks.every((t) => Boolean(t.completedAt)), 'All tasks must record completedAt');

    // Upload valid evidence for all requirements
    const uploadedEvidenceIds: string[] = [];
    for (const reqItem of detail.requirements) {
      if (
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
        detail.job.revision,
      );
      assert.equal(up.status, 201, `Evidence upload failed for ${reqItem.type}: ${up.data.message}`);
      assert.equal(up.data.requirement?.validationStatus, 'PASSED');
      if (up.data.evidence?.id) uploadedEvidenceIds.push(up.data.evidence.id);
      detail = up.data.jobDetail!;
    }

    const submitQcRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/submit-qc`,
      techChn.cookie,
      { expectedRevision: detail.job.revision },
    );
    assert.equal(submitQcRes.status, 200);
    detail = submitQcRes.data;

    // =========================================================================
    // F. QC Review with taskChecks, beforeAfterFindings & evidenceResults
    // =========================================================================
    const qcPassRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/qc-review`,
      qcDemo.cookie,
      {
        expectedRevision: detail.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Vent air cold and condenser joint dry.',
        beforeAfterFindings: 'Before: 24C vent air & low pressure; After: 7.5C vent air & steady clutch cycle.',
        taskChecks: detail.tasks.map((t) => ({
          taskId: t.id,
          repairType: t.repairType,
          passed: true,
          beforeFinding: 'Low static refrigerant pressure',
          afterFinding: 'Normal operating pressure & cold cabin airflow',
        })),
      },
    );
    assert.equal(qcPassRes.status, 200);
    assert.equal(qcPassRes.data.job.stage, 'QC_PASSED');
    assert.equal(
      qcPassRes.data.qcReviews[0].beforeAfterFindings,
      'Before: 24C vent air & low pressure; After: 7.5C vent air & steady clutch cycle.',
    );
    assert.equal(qcPassRes.data.qcReviews[0].taskChecks?.length, detail.tasks.length);
    assert.ok((qcPassRes.data.qcReviews[0].evidenceResults?.length ?? 0) >= 1);

    // =========================================================================
    // G. Invoice, Payment & Release with Handover Checklist & Recommendations
    // =========================================================================
    const invRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/invoice`,
      billingChn.cookie,
      { expectedRevision: qcPassRes.data.job.revision },
    );
    assert.equal(invRes.status, 201);
    const invoice = invRes.data.invoice!;

    const payRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/payment`,
      billingChn.cookie,
      {
        expectedRevision: invRes.data.job.revision,
        invoiceId: invoice.id,
        amountPaise: invoice.totalPaise,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: 'UPI-DD-2026-01',
        syntheticManualPayment: true,
      },
    );
    assert.equal(payRes.status, 200);

    const releaseRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/release`,
      advisorChn.cookie,
      {
        expectedRevision: payRes.data.job.revision,
        outcomeSummary: 'AC cooling restored to specification; condenser joint dry after test run.',
        handoverChecklist: [
          { item: 'Keys & Spare Fob Returned', checked: true },
          { item: 'Removed / Replaced Parts Shown or Returned', checked: true },
          { item: 'Invoice & Warranty Terms Explained', checked: true },
          { item: 'Vehicle Exterior & Cabin Clean Check', checked: true },
        ],
        serviceRecommendations: [
          'Re-check cabin air filter in 10,000 km',
          'Schedule periodic AC sanitization before next summer',
        ],
      },
    );
    assert.equal(releaseRes.status, 200);
    assert.equal(releaseRes.data.job.stage, 'DELIVERED');
    assert.equal(
      releaseRes.data.delivery?.outcomeSummary,
      'AC cooling restored to specification; condenser joint dry after test run.',
    );
    assert.equal(releaseRes.data.delivery?.handoverChecklist?.length, 4);
    assert.equal(releaseRes.data.delivery?.serviceRecommendations?.length, 2);

    // =========================================================================
    // H. Follow-up Feedback & RBAC on CONFIRMED_REPEAT
    // =========================================================================
    const nonManagerConfirm = await apiJson(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/feedback`,
      advisorChn.cookie,
      {
        expectedRevision: releaseRes.data.job.revision,
        comment: 'Attempting repeat flag as advisor',
        rating: 2,
        recurringComplaintStatus: 'CONFIRMED_REPEAT',
      },
    );
    assert.equal(nonManagerConfirm.status, 403);

    const followUpDate = new Date(Date.now() + 7 * 86400_000).toISOString();
    const fbRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${jobId}/feedback`,
      advisorChn.cookie,
      {
        expectedRevision: releaseRes.data.job.revision,
        comment: 'Customer reports crisp cooling; scheduled 7-day courtesy follow-up.',
        rating: 5,
        followUpDate,
        recurringComplaintStatus: 'MONITORING',
      },
    );
    assert.equal(fbRes.status, 201);
    assert.equal(fbRes.data.feedback[0].recurringComplaintStatus, 'MONITORING');
    assert.equal(fbRes.data.feedback[0].followUpDate, followUpDate);

    // =========================================================================
    // I. Vehicle Service History + Routine Servicing Progressive Flow
    // =========================================================================
    const crossHistoryRes = await apiJson(
      srv1.baseUrl,
      'GET',
      `/api/vehicles/${vehicleId}/history`,
      advisorCbe.cookie,
    );
    assert.equal(crossHistoryRes.status, 403);

    const histRes = await apiJson<VehicleServiceHistoryResponse>(
      srv1.baseUrl,
      'GET',
      `/api/vehicles/${vehicleId}/history`,
      advisorChn.cookie,
    );
    assert.equal(histRes.status, 200);
    assert.equal(histRes.data.jobs.length, 1);
    assert.equal(histRes.data.jobs[0].jobId, jobId);
    assert.equal(histRes.data.jobs[0].odometerKm, 48320);
    assert.equal(histRes.data.jobs[0].serviceRecommendations.length, 2);
    assert.equal(histRes.data.jobs[0].latestFeedback?.recurringComplaintStatus, 'MONITORING');
    assert.ok(histRes.data.jobs[0].tasks.some((t) => t.partsUsed.some((p) => p.sku === 'DEMO-AC-PART-A')));

    // Routine service booking on same vehicle (NO DTCs, NO diagnosticTests, NO ruledOutCauses)
    const routineBkg = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn.cookie,
      {
        customerId,
        vehicleId,
        branchId: 'chennai',
        serviceType: 'ROUTINE_SERVICE',
        complaint: 'Scheduled 50,000 km periodic oil and filter check',
        walkIn: true,
      },
    );
    assert.equal(routineBkg.status, 201);
    await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${routineBkg.data.booking.id}/check-in`, advisorChn.cookie, {});
    await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${routineBkg.data.booking.id}/inspect`, advisorChn.cookie, {
      odometerKm: 50040,
      fuelLevel: 'Full',
      notes: 'Routine service check-in, no warning lamps.',
    });
    const routineJobRes = await apiJson<{ job: { id: string; revision: number } }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${routineBkg.data.booking.id}/job-card`,
      advisorChn.cookie,
      {},
    );
    assert.equal(routineJobRes.status, 201);
    const routineJobId = routineJobRes.data.job.id;

    // Verify JobDetail automatically exposes prior delivered job in vehicleHistory
    const routineDetailRes = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'GET',
      `/api/jobs/${routineJobId}`,
      advisorChn.cookie,
    );
    assert.equal(routineDetailRes.status, 200);
    assert.equal(routineDetailRes.data.vehicleHistory?.length, 1);
    assert.equal(routineDetailRes.data.vehicleHistory?.[0].jobId, jobId);

    // Complete routine estimate/approval/parts/repair without fault-specific fields
    const routineEst = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${routineJobId}/estimate`,
      advisorChn.cookie,
      {
        expectedRevision: routineDetailRes.data.job.revision,
        notes: 'Standard periodic oil service',
        items: [
          {
            repairType: 'ENGINE_OIL_REPLACEMENT',
            description: 'Synthetic engine oil & filter change',
            labourPaise: 65000,
            estimatedDurationMinutes: 45,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-OIL-A', qty: 1, unitPricePaise: 145000 }],
          },
        ],
      },
    );
    assert.equal(routineEst.status, 200);
    const routineApp = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${routineJobId}/approve`,
      advisorChn.cookie,
      {
        expectedRevision: routineEst.data.job.revision,
        decision: 'APPROVED',
        customerName: 'Deep Domain Customer',
      },
    );
    assert.equal(routineApp.status, 200);
    const routineAssign = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${routineJobId}/assign`,
      advisorChn.cookie,
      {
        expectedRevision: routineApp.data.job.revision,
        assignedTechnicianId: techChn.user.id,
        bay: 'Bay-1',
      },
    );
    assert.equal(routineAssign.status, 200);
    const routineAlloc = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${routineJobId}/allocate-parts`,
      partsChn.cookie,
      {
        expectedRevision: routineAssign.data.job.revision,
        noPartsRequired: false,
      },
    );
    assert.equal(routineAlloc.status, 200);
    const routineStart = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${routineJobId}/start`,
      techChn.cookie,
      { expectedRevision: routineAlloc.data.job.revision },
    );
    assert.equal(routineStart.status, 200);

    // =========================================================================
    // J. Restart Persistence Verification
    // =========================================================================
    await srv1.close();
    const srv2 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv2);

    const manager2 = await loginAs(srv2.baseUrl, manager.user.username, 'ZAutoDemo#2026');
    const persistedJob = await apiJson<JobDetailResponse>(
      srv2.baseUrl,
      'GET',
      `/api/jobs/${jobId}`,
      manager2.cookie,
    );
    assert.equal(persistedJob.status, 200);
    assert.equal(persistedJob.data.job.serviceType, 'AC_COOLING');
    assert.equal(persistedJob.data.job.diagnosticTests?.length, 1);
    assert.equal(persistedJob.data.job.estimate?.totalEstimatedDurationMinutes, 100);
    assert.ok(persistedJob.data.workLogs.length >= 2);
    assert.equal(persistedJob.data.qcReviews[0].taskChecks?.length, 2);
    assert.equal(persistedJob.data.delivery?.handoverChecklist?.length, 4);
    assert.equal(persistedJob.data.feedback[0].recurringComplaintStatus, 'MONITORING');
  } finally {
    for (const s of openServers) {
      await s.close().catch(() => undefined);
    }
    await fsp.rm(tmpDataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
