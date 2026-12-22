import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Jimp } from 'jimp';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import { computeIssuedReportSha256, getDefaultBrandingContent, getDefaultReportTemplateContent, verifyIssuedReportIntegrity } from '../src/server/reportDesigner.ts';
import {
  buildEffectiveReportRenderModel,
  isCustomFieldAllowedInReport,
  resolveEffectiveReportLayout,
} from '../src/shared/reportLayout.ts';
import { computePassportPrintReadiness, getVisibleIntakePhotos } from '../src/client/ui/passportPrintReadiness.ts';
import type {
  BackupBundle,
  JobDetailResponse,
  RepairPassportResponse,
  ReportAmendmentRecord,
  ReportDesignerOverviewResponse,
  WorkshopBrandingAsset,
  WorkshopBrandingSeries,
  WorkshopBrandingVersion,
  WorkshopReportTemplateSeries,
  WorkshopReportTemplateVersion,
} from '../src/shared/types.ts';

function copyDirRecursive(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function makeTempDataDir(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

function findLatestBackupDir(prefix: string): string | null {
  const backupsDir = path.resolve('backups');
  if (!fs.existsSync(backupsDir)) return null;
  const matches = fs
    .readdirSync(backupsDir)
    .filter((d) => d.startsWith(prefix))
    .sort()
    .reverse();
  return matches.length > 0 ? path.join(backupsDir, matches[0]) : null;
}

async function startTempServer(dataDir: string, options?: { seedChennaiManager?: boolean }) {
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const ctx = await createApiServer({
    dataDir,
    cacheDir,
    demoMode: true,
  });

  if (options?.seedChennaiManager) {
    await ctx.store.mutate((draft) => {
      if (!draft.users.some((u) => u.username === 'mgr.chn')) {
        const ref = draft.users.find((u) => u.username === 'advisor.chn');
        assert.ok(ref, 'Expected advisor.chn seed user');
        draft.users.push({
          id: 'USR-MGR-CHN-TEST',
          username: 'mgr.chn',
          displayName: 'Chennai Test Manager',
          role: 'MANAGER',
          allowedBranchIds: ['chennai'],
          active: true,
          demo: true,
          passwordHash: ref.passwordHash,
          salt: ref.salt,
        });
      }
    });
  }

  const server = http.createServer(ctx.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    ctx,
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

async function login(baseUrl: string, username: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  assert.equal(res.status, 200, `demo-login failed for ${username}`);
  const data = (await res.json()) as { sessionToken?: string };
  assert.ok(data.sessionToken, `Expected sessionToken for ${username}`);
  return data.sessionToken;
}

async function apiJson<T>(
  baseUrl: string,
  token: string,
  method: string,
  route: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : null) as T;
  return { status: res.status, data };
}

async function makePngBuffer(width = 128, height = 64, color = 0x155eefff): Promise<Buffer> {
  const img = new Jimp({ width, height, color });
  return await img.getBuffer('image/png');
}

async function makeJpegBuffer(width = 128, height = 64, color = 0x0f172aff): Promise<Buffer> {
  const img = new Jimp({ width, height, color });
  return await img.getBuffer('image/jpeg');
}

async function uploadLogoMultipart(
  baseUrl: string,
  token: string,
  fileBuf: Buffer,
  filename: string,
  mime: string,
  scopeType: 'TENANT' | 'BRANCH',
  branchId?: string,
) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(fileBuf)], { type: mime }), filename);
  form.append('scopeType', scopeType);
  if (branchId) form.append('branchId', branchId);
  const res = await fetch(`${baseUrl}/api/workshop-setup/branding/assets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { status: res.status, data };
}

async function driveFreshJobToRelease(
  baseUrl: string,
  advisorToken: string,
  techToken: string,
  qcToken: string,
  techUserId: string,
  registration = 'TN01P70001',
) {
  // 1. Create fresh customer & vehicle in isolated temp data directory
  const custRes = await apiJson<{ customer: { id: string } }>(
    baseUrl,
    advisorToken,
    'POST',
    '/api/customers',
    {
      name: `Phase 7 Test Customer ${registration}`,
      contact: '9876543210',
      branchId: 'chennai',
    },
  );
  assert.equal(custRes.status, 201, `Customer create failed: ${JSON.stringify(custRes.data)}`);
  const customerId = custRes.data.customer.id;

  const vehRes = await apiJson<{ vehicle: { id: string } }>(
    baseUrl,
    advisorToken,
    'POST',
    '/api/vehicles',
    {
      customerId,
      branchId: 'chennai',
      registration,
      make: 'Hyundai',
      model: 'Creta',
      year: 2022,
      engineVariant: '1.5L Petrol',
      fuel: 'Petrol',
    },
  );
  assert.equal(vehRes.status, 201, `Vehicle create failed: ${JSON.stringify(vehRes.data)}`);
  const vehicleId = vehRes.data.vehicle.id;

  const bookingRes = await apiJson<{ booking: { id: string } }>(
    baseUrl,
    advisorToken,
    'POST',
    '/api/bookings',
    {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'AC_COOLING',
      appointmentAt: new Date().toISOString(),
      complaint: 'Phase 7 test AC cooling check',
      walkIn: true,
    },
  );
  assert.equal(bookingRes.status, 201);
  const bookingId = bookingRes.data.booking.id;

  const checkIn = await apiJson(baseUrl, advisorToken, 'POST', `/api/bookings/${bookingId}/check-in`, {});
  assert.equal(checkIn.status, 200);

  const inspect = await apiJson(
    baseUrl,
    advisorToken,
    'POST',
    `/api/bookings/${bookingId}/inspect`,
    {
      odometerKm: 42500,
      fuelLevel: 'Half',
      notes: 'Arrival inspection complete',
      checklist: [{ item: 'Exterior Condition', status: 'OK' }],
    },
  );
  assert.equal(inspect.status, 200);

  const createJob = await apiJson<{ job: { id: string; revision: number } }>(
    baseUrl,
    advisorToken,
    'POST',
    `/api/bookings/${bookingId}/job-card`,
    {},
  );
  assert.equal(createJob.status, 201);
  const jobId = createJob.data.job.id;
  let rev = createJob.data.job.revision;

  // 2. Estimate & customer approval
  const est = await apiJson<JobDetailResponse>(baseUrl, advisorToken, 'POST', `/api/jobs/${jobId}/estimate`, {
    expectedRevision: rev,
    diagnosis: 'Low AC cooling performance due to clogged cabin filter',
    dtc: ['B1001'],
    notes: 'Phase 7 E2E estimate',
    items: [
      {
        repairType: 'AC_SYSTEM_REPAIR',
        description: 'Cabin filter replacement & vent test',
        labourPaise: 50000,
        parts: [],
        noPartsRequired: true,
      },
    ],
  });
  assert.equal(est.status, 200, `Estimate failed: ${JSON.stringify(est.data)}`);
  rev = est.data.job.revision;

  const approve = await apiJson<JobDetailResponse>(baseUrl, advisorToken, 'POST', `/api/jobs/${jobId}/approve`, {
    expectedRevision: rev,
    decision: 'APPROVED',
    customerName: 'Phase 7 Customer',
    note: 'Approved for Phase 7 verification test',
  });
  assert.equal(approve.status, 200, `Approve failed: ${JSON.stringify(approve.data)}`);
  rev = approve.data.job.revision;

  // 3. Assign technician & allocate no parts
  const assign = await apiJson<JobDetailResponse>(baseUrl, advisorToken, 'POST', `/api/jobs/${jobId}/assign`, {
    expectedRevision: rev,
    assignedTechnicianId: techUserId,
    bay: 'Bay-2',
  });
  assert.equal(assign.status, 200, `Assign failed: ${JSON.stringify(assign.data)}`);
  rev = assign.data.job.revision;

  const partsToken = await login(baseUrl, 'parts.chn');
  const alloc = await apiJson<JobDetailResponse>(baseUrl, partsToken, 'POST', `/api/jobs/${jobId}/allocate-parts`, {
    expectedRevision: rev,
    noPartsRequired: true,
  });
  assert.equal(alloc.status, 200, `Allocate parts failed: ${JSON.stringify(alloc.data)}`);
  rev = alloc.data.job.revision;

  // 4. Start job
  const start = await apiJson<JobDetailResponse>(baseUrl, techToken, 'POST', `/api/jobs/${jobId}/start`, {
    expectedRevision: rev,
  });
  assert.equal(start.status, 200);
  rev = start.data.job.revision;

  // 5. Complete tasks & satisfy every task evidence requirement
  let detail = start.data;
  for (const task of detail.tasks) {
    const done = await apiJson<JobDetailResponse>(
      baseUrl,
      techToken,
      'POST',
      `/api/jobs/${jobId}/complete-task`,
      {
        expectedRevision: rev,
        taskId: task.id,
        actualWork: 'Completed task work and verified output',
        actualCause: 'Cabin filter heavily restricted',
        repairSummary: 'Replaced cabin filter and verified vent temperature',
      },
    );
    assert.equal(done.status, 200, `Complete task failed: ${JSON.stringify(done.data)}`);
    detail = done.data;
    rev = detail.job.revision;

    const taskReqs = detail.requirements.filter(
      (r) => r.taskId === task.id && r.required && r.type !== 'QC_SUPERVISOR',
    );
    for (const reqItem of taskReqs) {
      if (reqItem.type === 'IMAGE_QUALITY' || reqItem.type === 'REPORT_OCR' || reqItem.type === 'PART_CODE') {
        const fx = await fetch(
          `${baseUrl}/api/demo/fixtures/${jobId}/${reqItem.id}?variant=valid`,
          { headers: { Authorization: `Bearer ${techToken}` } },
        );
        assert.equal(fx.status, 200, `Expected valid fixture for ${reqItem.type}`);
        const fxBuf = Buffer.from(await fx.arrayBuffer());
        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(fxBuf)], { type: 'image/png' }), 'evidence.png');
        form.append('expectedRevision', String(rev));
        const up = await fetch(`${baseUrl}/api/jobs/${jobId}/requirements/${reqItem.id}/evidence`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${techToken}` },
          body: form,
        });
        assert.equal(up.status, 201, `Evidence upload failed for ${reqItem.type}`);
        const upJson = (await up.json()) as { jobDetail: JobDetailResponse };
        detail = upJson.jobDetail;
        rev = detail.job.revision;
      } else {
        const ack = await apiJson<{ jobDetail: JobDetailResponse }>(
          baseUrl,
          techToken,
          'POST',
          `/api/jobs/${jobId}/requirements/${reqItem.id}/evidence`,
          { expectedRevision: rev, note: 'Verified ok' },
        );
        assert.equal(ack.status, 201, `Action verification failed for ${reqItem.type}`);
        detail = ack.data.jobDetail;
        rev = detail.job.revision;
      }
    }
  }

  // 6. Submit for QC & independent QC approval
  const subQc = await apiJson<JobDetailResponse>(baseUrl, techToken, 'POST', `/api/jobs/${jobId}/submit-qc`, {
    expectedRevision: rev,
  });
  assert.equal(subQc.status, 200, `Submit QC failed: ${JSON.stringify(subQc.data)}`);
  rev = subQc.data.job.revision;

  const qcPass = await apiJson<JobDetailResponse>(baseUrl, qcToken, 'POST', `/api/jobs/${jobId}/qc-review`, {
    expectedRevision: rev,
    decision: 'APPROVED',
    physicalInspectionConfirmed: true,
    notes: 'Independent QC passed physically',
    beforeAfterFindings: 'Before: warm vent output. After: cold vent output verified.',
  });
  assert.equal(qcPass.status, 200, `QC review failed: ${JSON.stringify(qcPass.data)}`);
  rev = qcPass.data.job.revision;

  // 7. Invoice & manual payment (requires BILLING or MANAGER role)
  const billingToken = await login(baseUrl, 'billing.chn');
  const inv = await apiJson<JobDetailResponse>(baseUrl, billingToken, 'POST', `/api/jobs/${jobId}/invoice`, {
    expectedRevision: rev,
  });
  assert.equal(inv.status, 201, `Invoice failed: ${JSON.stringify(inv.data)}`);
  rev = inv.data.job.revision;
  const totalPaise = inv.data.invoice!.totalPaise;

  const pay = await apiJson<JobDetailResponse>(baseUrl, billingToken, 'POST', `/api/jobs/${jobId}/payment`, {
    expectedRevision: rev,
    amountPaise: totalPaise,
    paymentMethod: 'MANUAL_DEMO_UPI',
    paymentReference: 'UPI-PHASE7-TEST',
  });
  assert.equal(pay.status, 200);
  rev = pay.data.job.revision;

  // 9. Release vehicle (should atomically freeze IssuedReportRecord!)
  const rel = await apiJson<
    JobDetailResponse & {
      idempotentReplay?: boolean;
      issuedReport?: {
        id: string;
        reportNumber: string;
        issuedAt: string;
        snapshotSha256: string;
        pinnedReportTemplateVersionId: string;
        pinnedBrandingVersionId: string;
      } | null;
    }
  >(baseUrl, advisorToken, 'POST', `/api/jobs/${jobId}/release`, {
    expectedRevision: rev,
    outcomeSummary: 'Released cleanly for Phase 7 test',
  });
  assert.equal(rel.status, 200);
  return {
    jobId,
    bookingId,
    releaseResponse: rel.data,
    totalPaise,
    qcReviewId: qcPass.data.qcReviews[qcPass.data.qcReviews.length - 1]!.id,
  };
}

test('Phase 7 Scenarios 1-2: branding scope RBAC, valid/invalid logo uploads, and SHA-256 verification', async () => {
  const dataDir = makeTempDataDir('zauto-p7-branding-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const adminToken = await login(srv.baseUrl, 'admin.demo');
    const mgrToken = await login(srv.baseUrl, 'mgr.chn');
    const techToken = await login(srv.baseUrl, 'tech.chn');

    // Technician denied access
    const techDenied = await apiJson(srv.baseUrl, techToken, 'GET', '/api/workshop-setup/report-designer');
    assert.equal(techDenied.status, 403);

    // Branch manager denied tenant-wide branding creation
    const mgrTenantDenied = await apiJson(srv.baseUrl, mgrToken, 'POST', '/api/workshop-setup/branding', {
      ...getDefaultBrandingContent(),
      name: 'Unauthorized Tenant Branding',
      scopeType: 'TENANT',
      branchId: null,
    });
    assert.equal(mgrTenantDenied.status, 403);

    // Branch manager denied Coimbatore branding
    const mgrOtherBranch = await apiJson(srv.baseUrl, mgrToken, 'POST', '/api/workshop-setup/branding', {
      ...getDefaultBrandingContent(),
      name: 'Coimbatore Unauthorized',
      scopeType: 'BRANCH',
      branchId: 'coimbatore',
    });
    assert.equal(mgrOtherBranch.status, 403);

    // Reject SVG upload
    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const svgRes = await uploadLogoMultipart(srv.baseUrl, adminToken, svgBuf, 'evil.svg', 'image/svg+xml', 'TENANT');
    assert.equal(svgRes.status, 422);

    // Reject disguised HTML/SVG inside .png extension
    const fakePng = Buffer.from('<!doctype html><html><script>alert(1)</script></html>');
    const fakeRes = await uploadLogoMultipart(srv.baseUrl, adminToken, fakePng, 'evil.png', 'image/png', 'TENANT');
    assert.equal(fakeRes.status, 422);

    // Reject corrupt PNG bytes
    const corrupt = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);
    const corruptRes = await uploadLogoMultipart(srv.baseUrl, adminToken, corrupt, 'bad.png', 'image/png', 'TENANT');
    assert.equal(corruptRes.status, 422);

    // Reject remote logo URL in branding config
    const remoteRes = await apiJson(srv.baseUrl, adminToken, 'POST', '/api/workshop-setup/branding', {
      ...getDefaultBrandingContent(),
      name: 'Remote Logo Test',
      scopeType: 'TENANT',
      logoAssetId: 'https://evil.example/logo.png',
    });
    assert.equal(remoteRes.status, 422);

    // Accept valid PNG & JPEG logos
    const pngBuf = await makePngBuffer();
    const pngUp = await uploadLogoMultipart(srv.baseUrl, adminToken, pngBuf, 'zauto-logo.png', 'image/png', 'TENANT');
    assert.equal(pngUp.status, 201);
    const asset = pngUp.data.asset as WorkshopBrandingAsset;
    assert.equal(asset.detectedMime, 'image/png');

    const jpgBuf = await makeJpegBuffer();
    const jpgUp = await uploadLogoMultipart(srv.baseUrl, mgrToken, jpgBuf, 'chennai-logo.jpg', 'image/jpeg', 'BRANCH', 'chennai');
    assert.equal(jpgUp.status, 201);

    // Read verified logo works
    const readOk = await fetch(`${srv.baseUrl}/api/workshop-setup/branding/assets/${asset.id}`, {
      headers: { Authorization: `Bearer ${techToken}` },
    });
    assert.equal(readOk.status, 200);
    assert.equal(readOk.headers.get('x-content-type-options'), 'nosniff');

    // Tamper logo file on disk -> live SHA-256 check catches it!
    const logoPath = path.join(dataDir, 'branding', asset.storedFilename);
    fs.writeFileSync(logoPath, Buffer.concat([pngBuf, Buffer.from('TAMPER')]));
    const readTampered = await fetch(`${srv.baseUrl}/api/workshop-setup/branding/assets/${asset.id}`, {
      headers: { Authorization: `Bearer ${techToken}` },
    });
    assert.equal(readTampered.status, 409);

    // Restore file so test cleans up neatly
    fs.writeFileSync(logoPath, pngBuf);
  } finally {
    await srv.close();
  }
});

test('Phase 7 Scenarios 3-5: template lifecycle, concurrency, protected sections, and privacy opt-in', async () => {
  const dataDir = makeTempDataDir('zauto-p7-templates-');
  const srv = await startTempServer(dataDir);
  try {
    const adminToken = await login(srv.baseUrl, 'admin.demo');

    // Cannot disable protected section
    const badTpl = getDefaultReportTemplateContent();
    badTpl.sections = badTpl.sections.map((s) =>
      s.sectionId === 'independent_qc' ? { ...s, enabled: false } : s,
    );
    const hideQc = await apiJson(srv.baseUrl, adminToken, 'POST', '/api/workshop-setup/report-templates', {
      ...badTpl,
      name: 'Invalid Hide QC',
      scopeType: 'TENANT',
    });
    assert.equal(hideQc.status, 422);

    // Cannot select non-opt-in custom field
    const privTpl = getDefaultReportTemplateContent();
    privTpl.selectedCustomFieldIds = ['internal_secret_field_not_allowed'];
    const privRes = await apiJson(srv.baseUrl, adminToken, 'POST', '/api/workshop-setup/report-templates', {
      ...privTpl,
      name: 'Privacy Violation Template',
      scopeType: 'TENANT',
    });
    assert.equal(privRes.status, 422);

    // Create valid template, save draft, test optimistic concurrency 409, publish v1, publish v2, revert v1 as v3
    const createRes = await apiJson<WorkshopReportTemplateSeries>(
      srv.baseUrl,
      adminToken,
      'POST',
      '/api/workshop-setup/report-templates',
      {
        ...getDefaultReportTemplateContent(),
        name: 'Standard Chennai AC Passport',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_COOLING',
      },
    );
    assert.equal(createRes.status, 201);
    const series = createRes.data;
    assert.equal(series.draftRevision, 1);

    // Optimistic concurrency mismatch -> 409
    const staleSave = await apiJson(
      srv.baseUrl,
      adminToken,
      'PUT',
      `/api/workshop-setup/report-templates/${series.id}/draft`,
      {
        ...getDefaultReportTemplateContent(),
        expectedDraftRevision: 99,
        name: 'Stale Write',
        scopeType: 'BRANCH',
        branchId: 'chennai',
      },
    );
    assert.equal(staleSave.status, 409);

    // Publish v1
    const pub1 = await apiJson<{ series: WorkshopReportTemplateSeries; version: WorkshopReportTemplateVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/report-templates/${series.id}/publish`,
      { expectedDraftRevision: 1, changeSummary: 'Initial AC template v1' },
    );
    assert.equal(pub1.status, 201);
    assert.equal(pub1.data.version.versionNumber, 1);

    // Update label & publish v2
    const modified = getDefaultReportTemplateContent();
    modified.sections = modified.sections.map((s) =>
      s.sectionId === 'complaint' ? { ...s, displayLabel: 'Customer Concern v2' } : s,
    );
    const save2 = await apiJson<WorkshopReportTemplateSeries>(
      srv.baseUrl,
      adminToken,
      'PUT',
      `/api/workshop-setup/report-templates/${series.id}/draft`,
      {
        ...modified,
        expectedDraftRevision: pub1.data.series.draftRevision,
        name: 'Standard Chennai AC Passport',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_COOLING',
      },
    );
    assert.equal(save2.status, 200);
    const pub2 = await apiJson<{ series: WorkshopReportTemplateSeries; version: WorkshopReportTemplateVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/report-templates/${series.id}/publish`,
      { expectedDraftRevision: save2.data.draftRevision, changeSummary: 'Renamed complaint v2' },
    );
    assert.equal(pub2.status, 201);
    assert.equal(pub2.data.version.versionNumber, 2);

    // Revert v1 -> creates NEW immutable v3 (does not overwrite v1 or v2)
    const rev3 = await apiJson<{ series: WorkshopReportTemplateSeries; version: WorkshopReportTemplateVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/report-templates/${series.id}/revert`,
      { versionId: pub1.data.version.id },
    );
    assert.equal(rev3.status, 201);
    assert.equal(rev3.data.version.versionNumber, 3);
    assert.equal(rev3.data.version.restoredFromVersionId, pub1.data.version.id);
    assert.equal(rev3.data.series.versionIds.length, 3);

    // Hidden internal-only intake photos excluded from customer preview print readiness
    const hiddenPhotos = [
      {
        fieldId: 'f_internal',
        labelSnapshot: 'Internal Dent Photo',
        attachmentId: 'att_1',
        originalFilename: 'internal.png',
        detectedMime: 'image/png' as const,
        byteSize: 100,
        caption: null,
        uploadedAt: new Date().toISOString(),
        customerDisplayAllowed: false,
        isRepairProof: false as const,
        integrityStatus: 'MISSING' as const,
        integrityMessage: 'Missing internal file',
        fileUrl: null,
      },
    ];
    assert.equal(getVisibleIntakePhotos(hiddenPhotos, true, true).length, 0);
    const mockPassport = {
      tasks: [],
      integrityIssues: [],
      intake: { intakePhotoItems: hiddenPhotos },
    } as unknown as RepairPassportResponse;
    const custReadiness = computePassportPrintReadiness({
      passport: mockPassport,
      customerPreview: true,
      includeApprovedCustomFields: true,
      selectedShareIds: new Set(),
      imageStates: {},
      intakeImageStates: {},
    });
    assert.equal(custReadiness.missingIntakeIntegrityCount, 0);
    assert.equal(custReadiness.hasIncompleteReportWarning, false);
  } finally {
    await srv.close();
  }
});

test('Phase 7 Scenarios 6-8, 10, 13-16: atomic delivery snapshot, idempotency, preservation after new versions, tamper check, addendum, amendments, backup & restart', async () => {
  const dataDir = makeTempDataDir('zauto-p7-e2e-');
  const srv = await startTempServer(dataDir);
  let backupBundle: BackupBundle | null = null;
  let issuedJobId = '';
  let originalSnapshotSha = '';
  let originalBrandingVersionId = '';
  let originalTemplateVersionId = '';
  let logoAssetId = '';
  let logoStoredFilename = '';

  try {
    const adminToken = await login(srv.baseUrl, 'admin.demo');
    const advisorToken = await login(srv.baseUrl, 'advisor.chn');
    const techToken = await login(srv.baseUrl, 'tech.chn');
    const qcToken = await login(srv.baseUrl, 'qc.demo');

    // Upload logo & publish branding v1
    const pngBuf = await makePngBuffer(160, 80, 0x0b1930ff);
    const up = await uploadLogoMultipart(srv.baseUrl, adminToken, pngBuf, 'brand-v1.png', 'image/png', 'BRANCH', 'chennai');
    assert.equal(up.status, 201);
    logoAssetId = up.data.asset.id;
    logoStoredFilename = up.data.asset.storedFilename;

    const bSer = await apiJson<WorkshopBrandingSeries>(srv.baseUrl, adminToken, 'POST', '/api/workshop-setup/branding', {
      ...getDefaultBrandingContent('Chennai Main'),
      name: 'Chennai Report Brand',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      displayWorkshopName: 'Z Auto Chennai — v1 Brand',
      primaryColor: '#155EEF',
      logoAssetId,
    });
    assert.equal(bSer.status, 201);
    const bPub1 = await apiJson<{ series: WorkshopBrandingSeries; version: WorkshopBrandingVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/branding/${bSer.data.id}/publish`,
      { expectedDraftRevision: bSer.data.draftRevision },
    );
    assert.equal(bPub1.status, 201);
    originalBrandingVersionId = bPub1.data.version.id;

    // Publish report template v1
    const tSer = await apiJson<WorkshopReportTemplateSeries>(
      srv.baseUrl,
      adminToken,
      'POST',
      '/api/workshop-setup/report-templates',
      {
        ...getDefaultReportTemplateContent(),
        name: 'Chennai AC Template',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_COOLING',
      },
    );
    assert.equal(tSer.status, 201);
    const tPub1 = await apiJson<{ series: WorkshopReportTemplateSeries; version: WorkshopReportTemplateVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/report-templates/${tSer.data.id}/publish`,
      { expectedDraftRevision: tSer.data.draftRevision },
    );
    assert.equal(tPub1.status, 201);
    originalTemplateVersionId = tPub1.data.version.id;

    // Drive job end-to-end through delivery -> atomic immutable report issued!
    const techUserId = srv.ctx.store.getSnapshot().users.find((u) => u.username === 'tech.chn')!.id;
    const done = await driveFreshJobToRelease(srv.baseUrl, advisorToken, techToken, qcToken, techUserId);
    issuedJobId = done.jobId;
    assert.ok(done.releaseResponse.issuedReport, 'Expected issuedReport returned on release');
    originalSnapshotSha = done.releaseResponse.issuedReport!.snapshotSha256;
    assert.equal(done.releaseResponse.issuedReport!.pinnedBrandingVersionId, originalBrandingVersionId);
    assert.equal(done.releaseResponse.issuedReport!.pinnedReportTemplateVersionId, originalTemplateVersionId);

    // Idempotent release replay does NOT duplicate IssuedReportRecord
    const replay = await apiJson<{
      idempotentReplay: boolean;
      issuedReport: { id: string; snapshotSha256: string };
    }>(srv.baseUrl, advisorToken, 'POST', `/api/jobs/${issuedJobId}/release`, {});
    assert.equal(replay.status, 200);
    assert.equal(replay.data.idempotentReplay, true);
    assert.equal(replay.data.issuedReport.id, done.releaseResponse.issuedReport!.id);
    assert.equal(replay.data.issuedReport.snapshotSha256, originalSnapshotSha);
    assert.equal(srv.ctx.store.getSnapshot().issuedReports?.length, 1);

    // Publish NEW branding v2 & template v2 -> already-issued report MUST remain pinned to v1!
    const bSave2 = await apiJson<WorkshopBrandingSeries>(
      srv.baseUrl,
      adminToken,
      'PUT',
      `/api/workshop-setup/branding/${bSer.data.id}/draft`,
      {
        ...getDefaultBrandingContent('Chennai Main'),
        expectedDraftRevision: bPub1.data.series.draftRevision,
        name: 'Chennai Report Brand',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        displayWorkshopName: 'Z Auto Chennai — BRAND V2 CHANGED',
        primaryColor: '#B91C1C',
        logoAssetId: null,
      },
    );
    assert.equal(bSave2.status, 200);
    const bPub2 = await apiJson(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/branding/${bSer.data.id}/publish`,
      { expectedDraftRevision: bSave2.data.draftRevision },
    );
    assert.equal(bPub2.status, 201);

    const passportAfterV2 = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      advisorToken,
      'GET',
      `/api/jobs/${issuedJobId}/passport`,
    );
    assert.equal(passportAfterV2.status, 200);
    assert.equal(passportAfterV2.data.reportMeta?.issuanceMode, 'FROZEN_ISSUED_SNAPSHOT');
    assert.equal(passportAfterV2.data.reportMeta?.snapshotIntegrityStatus, 'VERIFIED');
    assert.equal(passportAfterV2.data.branding?.versionId, originalBrandingVersionId);
    assert.equal(passportAfterV2.data.branding?.config.displayWorkshopName, 'Z Auto Chennai — v1 Brand');
    assert.equal(passportAfterV2.data.reportTemplate?.versionId, originalTemplateVersionId);
    assert.equal(passportAfterV2.data.billing?.totalPaise, done.totalPaise);
    assert.equal(passportAfterV2.data.qc?.id, done.qcReviewId);

    // Repeat complaint feedback updates currentAddendum WITHOUT mutating frozen snapshot!
    const mgrToken = await login(srv.baseUrl, 'manager.demo');
    const fb = await apiJson(srv.baseUrl, mgrToken, 'POST', `/api/jobs/${issuedJobId}/feedback`, {
      comment: 'Customer reports mild cooling drop after 2 weeks',
      rating: 3,
      recurringComplaintStatus: 'CONFIRMED_REPEAT',
      repeatComplaint: true,
    });
    assert.equal(fb.status, 201);
    const passportWithAddendum = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      advisorToken,
      'GET',
      `/api/jobs/${issuedJobId}/passport`,
    );
    assert.equal(passportWithAddendum.data.currentAddendum?.hasPostDeliveryUpdates, true);
    assert.equal(passportWithAddendum.data.reportMeta?.snapshotSha256, originalSnapshotSha);
    assert.equal(passportWithAddendum.data.reportMeta?.snapshotIntegrityStatus, 'VERIFIED');

    // Audited amendment: TECHNICIAN denied (403); ADMIN succeeds and preserves original snapshot!
    const amdDenied = await apiJson(srv.baseUrl, techToken, 'POST', `/api/jobs/${issuedJobId}/passport/amendments`, {
      amendmentType: 'CLARIFICATION',
      summary: 'Unauthorized edit',
      reason: 'Should fail for technician role',
    });
    assert.equal(amdDenied.status, 403);

    const amdOk = await apiJson<ReportAmendmentRecord>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/jobs/${issuedJobId}/passport/amendments`,
      {
        amendmentType: 'INSTRUCTION_UPDATE',
        summary: 'Added follow-up filter check note',
        reason: 'Customer requested clarified service interval guidance',
      },
    );
    assert.equal(amdOk.status, 201);
    assert.ok(amdOk.data.auditLogId, 'Expected auditLogId on amendment');

    const storedRpt = srv.ctx.store.getSnapshot().issuedReports!.find((r) => r.jobId === issuedJobId)!;
    assert.equal(verifyIssuedReportIntegrity(storedRpt), 'VERIFIED');
    assert.equal(storedRpt.snapshotSha256, originalSnapshotSha);

    // Tamper an accepted evidence file -> live SHA-256 check flags INTEGRITY_MISMATCH on frozen report!
    const firstEv = srv.ctx.store
      .getSnapshot()
      .evidence.find((e) => e.jobId === issuedJobId && e.storedFilename && e.validationStatus === 'PASSED');
    assert.ok(firstEv?.storedFilename);
    const evPath = path.join(dataDir, 'evidence', firstEv.storedFilename);
    const originalEvBytes = fs.readFileSync(evPath);
    fs.writeFileSync(evPath, Buffer.concat([originalEvBytes, Buffer.from('X')]));
    const tamperedPassport = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      advisorToken,
      'GET',
      `/api/jobs/${issuedJobId}/passport`,
    );
    assert.ok(tamperedPassport.data.integrityIssues.length >= 1);
    assert.equal(tamperedPassport.data.integrityIssues[0].status, 'INTEGRITY_MISMATCH');
    // Restore bytes before backup export
    fs.writeFileSync(evPath, originalEvBytes);

    // Export backup bundle containing branding logos, templates, issued reports & amendments
    const expRes = await fetch(`${srv.baseUrl}/api/admin/backup/export`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(expRes.status, 200);
    backupBundle = (await expRes.json()) as BackupBundle;
    assert.equal(backupBundle.counts.issuedReports, 1);
    assert.equal(backupBundle.counts.reportAmendments, 1);
    assert.equal(backupBundle.counts.brandingAssets, 1);
    assert.ok(backupBundle.files.some((f) => f.assetKind === 'BRANDING_LOGO' && f.storedFilename === logoStoredFilename));
  } finally {
    await srv.close();
  }

  // Restore into a brand-new temp dir and verify restart preservation!
  assert.ok(backupBundle);
  const restoreDir = makeTempDataDir('zauto-p7-restore-');
  const srv2 = await startTempServer(restoreDir);
  try {
    const adminToken2 = await login(srv2.baseUrl, 'admin.demo');
    const restRes = await apiJson(srv2.baseUrl, adminToken2, 'POST', '/api/admin/backup/restore', backupBundle);
    assert.equal(restRes.status, 200);

    const overview = await apiJson<ReportDesignerOverviewResponse>(
      srv2.baseUrl,
      adminToken2,
      'GET',
      '/api/workshop-setup/report-designer',
    );
    assert.equal(overview.status, 200);
    assert.equal(overview.data.brandingAssets.length, 1);
    assert.equal(overview.data.brandingVersions.length, 2);
    assert.equal(overview.data.reportTemplateVersions.length, 1);

    const restoredPassport = await apiJson<RepairPassportResponse>(
      srv2.baseUrl,
      adminToken2,
      'GET',
      `/api/jobs/${issuedJobId}/passport`,
    );
    assert.equal(restoredPassport.status, 200);
    assert.equal(restoredPassport.data.reportMeta?.snapshotSha256, originalSnapshotSha);
    assert.equal(restoredPassport.data.reportMeta?.snapshotIntegrityStatus, 'VERIFIED');
    assert.equal(restoredPassport.data.branding?.logoIntegrityStatus, 'VERIFIED');
    assert.equal(restoredPassport.data.amendments?.length, 1);

    const logoRead = await fetch(`${srv2.baseUrl}/api/workshop-setup/branding/assets/${logoAssetId}`, {
      headers: { Authorization: `Bearer ${adminToken2}` },
    });
    assert.equal(logoRead.status, 200);
  } finally {
    await srv2.close();
  }
});

test('Phase 7 Scenario 9: legacy JOB-2026-0001 compatibility without fabricated snapshots', async () => {
  const backupDir = preferLocalBackupOrNull(findLatestBackupDir('data-backup-pre-phase7-'));

  const tempData = makeTempDataDir('zauto-p7-legacy-');
  if (backupDir) {
    copyDirRecursive(backupDir, tempData);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p7-syn-' });
    copyDirRecursive(syn.dataDir, tempData);
  }

  const srv = await startTempServer(tempData);
  try {
    const adminToken = await login(srv.baseUrl, 'admin.demo');
    const jobsRes = await apiJson<{ jobs: Array<{ id: string; displayNumber: string }> }>(
      srv.baseUrl,
      adminToken,
      'GET',
      '/api/jobs',
    );
    assert.equal(jobsRes.status, 200);
    const legacy = jobsRes.data.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(legacy, 'Expected JOB-2026-0001 in pre-Phase-7 backup');

    const passportRes = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      adminToken,
      'GET',
      `/api/jobs/${legacy.id}/passport`,
    );
    assert.equal(passportRes.status, 200);
    assert.equal(passportRes.data.reportMeta?.issuanceMode, 'LEGACY_RECONSTRUCTED');
    assert.equal(passportRes.data.reportMeta?.issuedReportId, null);
    assert.equal(passportRes.data.reportMeta?.issuedAt, null);
    assert.equal(passportRes.data.reportMeta?.snapshotIntegrityStatus, 'NOT_APPLICABLE');
    assert.ok(passportRes.data.reportMeta?.disclosure?.includes('No immutable report snapshot'));

    // Cannot attach amendment to legacy job without frozen report
    const amdRes = await apiJson(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/jobs/${legacy.id}/passport/amendments`,
      {
        amendmentType: 'CLARIFICATION',
        summary: 'Legacy test',
        reason: 'Should reject because no frozen snapshot exists',
      },
    );
    assert.equal(amdRes.status, 409);
  } finally {
    await srv.close();
  }
});

test('Phase 7 Rendering Parity: effective layout honours visibility, ordering, labels, privacy opt-in, presentations, historical isolation & atomic rollback', async () => {
  const dataDir = makeTempDataDir('zauto-p7-render-');
  const srv = await startTempServer(dataDir);
  try {
    const adminToken = await login(srv.baseUrl, 'admin.demo');
    const advisorToken = await login(srv.baseUrl, 'advisor.chn');
    const techToken = await login(srv.baseUrl, 'tech.chn');
    const qcToken = await login(srv.baseUrl, 'qc.demo');
    const techUser = srv.ctx.store.getSnapshot().users.find((u) => u.username === 'tech.chn')!;

    // Seed two opt-in custom fields and one internal-only (non-opt-in) custom field in a published setup version
    const now = new Date().toISOString();
    await srv.ctx.store.mutate((draft) => {
      draft.workshopSetupVersions.push({
        id: 'ws-ver-p7-render-1',
        seriesId: 'ws-ser-p7-render-1',
        versionNumber: 1,
        tenantId: draft.tenantId,
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_COOLING',
        name: 'P7 Render Setup',
        status: 'PUBLISHED',
        changeSummary: 'Seed opt-in and internal-only fields for rendering parity test',
        publishedAt: now,
        publishedBy: techUser.id,
        fields: [
          {
            id: 'cf-optin-a',
            fieldId: 'cf-optin-a',
            label: 'Cabin Vent Temp (Opt-In A)',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: false,
            allowNotApplicable: false,
            customerDisplayAllowed: true,
            order: 0,
            active: true,
          },
          {
            id: 'cf-optin-b',
            fieldId: 'cf-optin-b',
            label: 'Refrigerant Grade (Opt-In B)',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: false,
            allowNotApplicable: false,
            customerDisplayAllowed: true,
            order: 1,
            active: true,
          },
          {
            id: 'cf-internal-only',
            fieldId: 'cf-internal-only',
            label: 'Internal Margin Note (Private)',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: false,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            order: 2,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      });
    });

    // Publish Template v1 (hides measurements & intake_photos, custom order, custom labels, COMPACT_LIST, COMPACT checklists, hides SKUs, selects only cf-optin-a)
    const v1Base = getDefaultReportTemplateContent();
    const v1Sections = v1Base.sections.map((s) => {
      if (s.sectionId === 'measurements') return { ...s, enabled: false, order: 5 };
      if (s.sectionId === 'intake_photos') return { ...s, enabled: false, order: 8 };
      if (s.sectionId === 'diagnosis') return { ...s, displayLabel: 'Tech Diagnosis (v1)', order: 1 };
      if (s.sectionId === 'complaint') return { ...s, displayLabel: 'Customer Concern (v1)', order: 2 };
      if (s.sectionId === 'independent_qc') return { ...s, displayLabel: 'Verified QC Gate (v1)', order: 9 };
      if (s.sectionId === 'billing_summary') return { ...s, displayLabel: 'Final Invoice (v1)', order: 10 };
      if (s.sectionId === 'repair_evidence') return { ...s, order: 11 };
      return s;
    });
    const tplCreate = await apiJson<WorkshopReportTemplateSeries>(
      srv.baseUrl,
      adminToken,
      'POST',
      '/api/workshop-setup/report-templates',
      {
        name: 'Chennai Render Parity Template',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_COOLING',
        sections: v1Sections,
        selectedCustomFieldIds: ['cf-optin-a'],
        includeApprovedIntakePhotos: false,
        photoPresentation: 'COMPACT_LIST',
        checklistPresentation: 'COMPACT',
        showPartSkusToCustomer: false,
      },
    );
    assert.equal(tplCreate.status, 201);
    const tplPub1 = await apiJson<{ series: WorkshopReportTemplateSeries; version: WorkshopReportTemplateVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/report-templates/${tplCreate.data.id}/publish`,
      { expectedDraftRevision: tplCreate.data.draftRevision, changeSummary: 'Publish v1 layout' },
    );
    assert.equal(tplPub1.status, 201);

    // Publish Branding v1 (COMPACT_A4 + CLASSIC_SERIF)
    const brandCreate = await apiJson<WorkshopBrandingSeries>(
      srv.baseUrl,
      adminToken,
      'POST',
      '/api/workshop-setup/branding',
      {
        ...getDefaultBrandingContent('Chennai Main'),
        name: 'Chennai Parity Brand',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        displayWorkshopName: 'Z Auto Parity v1',
        primaryColor: '#155EEF',
        secondaryColor: '#1E293B',
        typographyPreset: 'CLASSIC_SERIF',
        layoutPreset: 'COMPACT_A4',
      },
    );
    assert.equal(brandCreate.status, 201);
    const brandPub1 = await apiJson<{ series: WorkshopBrandingSeries; version: WorkshopBrandingVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/branding/${brandCreate.data.id}/publish`,
      { expectedDraftRevision: brandCreate.data.draftRevision, changeSummary: 'Brand v1' },
    );
    assert.equal(brandPub1.status, 201);

    // Release Job A under Template v1 + Branding v1
    const jobA = await driveFreshJobToRelease(
      srv.baseUrl,
      advisorToken,
      techToken,
      qcToken,
      techUser.id,
      'TN01P7A001',
    );
    // Attach synthetic custom field values (both opt-in and internal-only) onto Job A's booking snapshot in isolated temp store
    await srv.ctx.store.mutate((draft) => {
      const rpt = draft.issuedReports!.find((r) => r.jobId === jobA.jobId)!;
      rpt.frozenFacts.customFieldValues = [
        {
          fieldId: 'cf-optin-a',
          labelSnapshot: 'Cabin Vent Temp (Opt-In A)',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          value: '8.2C',
          customerDisplayAllowedSnapshot: true,
          recordedAt: now,
          recordedBy: techUser.id,
        },
        {
          fieldId: 'cf-optin-b',
          labelSnapshot: 'Refrigerant Grade (Opt-In B)',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          value: 'R134a',
          customerDisplayAllowedSnapshot: true,
          recordedAt: now,
          recordedBy: techUser.id,
        },
        {
          fieldId: 'cf-internal-only',
          labelSnapshot: 'Internal Margin Note (Private)',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          value: 'DO NOT SHARE',
          customerDisplayAllowedSnapshot: false,
          recordedAt: now,
          recordedBy: techUser.id,
        },
      ];
      const { snapshotSha256: _old, ...rest } = rpt;
      void _old;
      rpt.snapshotSha256 = computeIssuedReportSha256(rest);
    });

    const passA1 = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      advisorToken,
      'GET',
      `/api/jobs/${jobA.jobId}/passport`,
    );
    assert.equal(passA1.status, 200);
    const layoutA = passA1.data.effectiveLayout!.customer;
    assert.equal(layoutA.templateVersionId, tplPub1.data.version.id);
    assert.equal(layoutA.layoutPreset, 'COMPACT_A4');
    assert.equal(layoutA.typographyPreset, 'CLASSIC_SERIF');
    assert.equal(layoutA.photoPresentation, 'COMPACT_LIST');
    assert.equal(layoutA.checklistPresentation, 'COMPACT');
    assert.equal(layoutA.showPartSkusToCustomer, false);
    assert.equal(layoutA.intakePhotosIncluded, false);
    assert.equal(layoutA.headerSection.fixedPosition, true);
    assert.equal(layoutA.orderedVisibleSectionIds[0], 'vehicle_details');
    // Hidden optional sections excluded from customer rendering model
    assert.ok(!layoutA.orderedVisibleSectionIds.includes('measurements'));
    assert.ok(!layoutA.orderedVisibleSectionIds.includes('intake_photos'));
    assert.ok(layoutA.hiddenOptionalSectionIds.includes('measurements'));
    // Protected sections still present
    for (const pid of ['vehicle_details', 'repair_evidence', 'independent_qc', 'billing_summary'] as const) {
      assert.ok(layoutA.orderedVisibleSectionIds.includes(pid), `Protected section ${pid} missing`);
    }
    // Custom ordering & labels honoured
    assert.ok(
      layoutA.orderedVisibleSectionIds.indexOf('diagnosis') <
        layoutA.orderedVisibleSectionIds.indexOf('complaint'),
      'Expected diagnosis before complaint in v1',
    );
    assert.ok(
      layoutA.orderedVisibleSectionIds.indexOf('independent_qc') <
        layoutA.orderedVisibleSectionIds.indexOf('repair_evidence'),
      'Expected independent_qc before repair_evidence in v1',
    );
    assert.equal(layoutA.sections.find((s) => s.sectionId === 'diagnosis')?.displayLabel, 'Tech Diagnosis (v1)');
    assert.equal(layoutA.sections.find((s) => s.sectionId === 'complaint')?.displayLabel, 'Customer Concern (v1)');
    assert.equal(layoutA.sections.find((s) => s.sectionId === 'independent_qc')?.displayLabel, 'Verified QC Gate (v1)');
    // Privacy + template opt-in filtering
    assert.deepEqual(layoutA.includedCustomFieldIds, ['cf-optin-a']);
    assert.ok(layoutA.excludedCustomFieldIds.includes('cf-optin-b'));
    assert.ok(layoutA.excludedCustomFieldIds.includes('cf-internal-only'));

    // Staff view retains full visibility of all sections including hidden optional ones
    const staffLayoutA = passA1.data.effectiveLayout!.staff;
    assert.ok(staffLayoutA.orderedVisibleSectionIds.includes('measurements'));
    assert.ok(staffLayoutA.hiddenOptionalSectionIds.includes('measurements'));

    // Now publish Template v2 (shows measurements & intake_photos, reverses order, new labels, GRID_2COL, TABLE, shows SKUs, selects cf-optin-b)
    const v2Sections = v1Base.sections.map((s) => {
      if (s.sectionId === 'measurements') return { ...s, enabled: true, displayLabel: 'Readings (v2)', order: 1 };
      if (s.sectionId === 'complaint') return { ...s, displayLabel: 'Arrival Issue (v2)', order: 2 };
      if (s.sectionId === 'diagnosis') return { ...s, displayLabel: 'Root Cause (v2)', order: 3 };
      if (s.sectionId === 'intake_photos') return { ...s, enabled: true, order: 4 };
      return { ...s, order: s.order + 5 };
    });
    const saveV2 = await apiJson<WorkshopReportTemplateSeries>(
      srv.baseUrl,
      adminToken,
      'PUT',
      `/api/workshop-setup/report-templates/${tplCreate.data.id}/draft`,
      {
        expectedDraftRevision: tplPub1.data.series.draftRevision,
        name: 'Chennai Render Parity Template',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_COOLING',
        sections: v2Sections,
        selectedCustomFieldIds: ['cf-optin-b'],
        includeApprovedIntakePhotos: true,
        photoPresentation: 'GRID_2COL',
        checklistPresentation: 'TABLE',
        showPartSkusToCustomer: true,
      },
    );
    assert.equal(saveV2.status, 200);
    const tplPub2 = await apiJson<{ series: WorkshopReportTemplateSeries; version: WorkshopReportTemplateVersion }>(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/report-templates/${tplCreate.data.id}/publish`,
      { expectedDraftRevision: saveV2.data.draftRevision, changeSummary: 'Publish v2 layout' },
    );
    assert.equal(tplPub2.status, 201);

    // Publish Branding v2 (CLASSIC_BORDERED + INTER)
    const brandSave2 = await apiJson<WorkshopBrandingSeries>(
      srv.baseUrl,
      adminToken,
      'PUT',
      `/api/workshop-setup/branding/${brandCreate.data.id}/draft`,
      {
        ...getDefaultBrandingContent('Chennai Main'),
        expectedDraftRevision: brandPub1.data.series.draftRevision,
        name: 'Chennai Parity Brand',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        displayWorkshopName: 'Z Auto Parity v2',
        primaryColor: '#0B1930',
        secondaryColor: '#0F172A',
        typographyPreset: 'INTER',
        layoutPreset: 'CLASSIC_BORDERED',
      },
    );
    assert.equal(brandSave2.status, 200);
    await apiJson(
      srv.baseUrl,
      adminToken,
      'POST',
      `/api/workshop-setup/branding/${brandCreate.data.id}/publish`,
      { expectedDraftRevision: brandSave2.data.draftRevision, changeSummary: 'Brand v2' },
    );

    // Release Job B under Template v2 + Branding v2
    const jobB = await driveFreshJobToRelease(
      srv.baseUrl,
      advisorToken,
      techToken,
      qcToken,
      techUser.id,
      'TN01P7B002',
    );
    const passB = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      advisorToken,
      'GET',
      `/api/jobs/${jobB.jobId}/passport`,
    );
    assert.equal(passB.status, 200);
    const layoutB = passB.data.effectiveLayout!.customer;
    assert.equal(layoutB.templateVersionId, tplPub2.data.version.id);
    assert.equal(layoutB.layoutPreset, 'CLASSIC_BORDERED');
    assert.equal(layoutB.typographyPreset, 'INTER');
    assert.equal(layoutB.photoPresentation, 'GRID_2COL');
    assert.equal(layoutB.checklistPresentation, 'TABLE');
    assert.equal(layoutB.showPartSkusToCustomer, true);
    assert.equal(layoutB.intakePhotosIncluded, true);
    assert.ok(layoutB.orderedVisibleSectionIds.includes('measurements'));
    assert.ok(layoutB.orderedVisibleSectionIds.includes('intake_photos'));
    assert.ok(
      layoutB.orderedVisibleSectionIds.indexOf('complaint') <
        layoutB.orderedVisibleSectionIds.indexOf('diagnosis'),
      'Expected complaint before diagnosis in v2',
    );
    assert.equal(layoutB.sections.find((s) => s.sectionId === 'measurements')?.displayLabel, 'Readings (v2)');
    assert.equal(layoutB.sections.find((s) => s.sectionId === 'complaint')?.displayLabel, 'Arrival Issue (v2)');
    assert.equal(layoutB.sections.find((s) => s.sectionId === 'diagnosis')?.displayLabel, 'Root Cause (v2)');

    // Confirm publishing v2 did NOT change Job A's effective customer report layout
    const passA2 = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      advisorToken,
      'GET',
      `/api/jobs/${jobA.jobId}/passport`,
    );
    assert.equal(passA2.status, 200);
    assert.deepEqual(passA2.data.effectiveLayout!.customer, layoutA);
    assert.equal(passA2.data.branding?.config.displayWorkshopName, 'Z Auto Parity v1');
    assert.notDeepEqual(passA2.data.effectiveLayout!.customer.orderedVisibleSectionIds, layoutB.orderedVisibleSectionIds);

    // Tamper check on shared layout resolver: even if tampered config tries to disable protected sections or force non-opt-in custom fields, resolver blocks it!
    const tamperedModel = buildEffectiveReportRenderModel({
      audience: 'CUSTOMER',
      template: {
        source: 'FROZEN_SNAPSHOT',
        versionId: 'tampered',
        versionNumber: 99,
        name: 'Tampered',
        config: {
          sections: [
            { sectionId: 'vehicle_details', enabled: false, order: 12, displayLabel: 'Moved' },
            { sectionId: 'repair_evidence', enabled: false, order: 1, displayLabel: 'Hidden' },
            { sectionId: 'independent_qc', enabled: false, order: 2, displayLabel: 'Hidden' },
            { sectionId: 'billing_summary', enabled: false, order: 3, displayLabel: 'Hidden' },
            { sectionId: 'custom_fields', enabled: true, order: 4, displayLabel: 'Custom' },
          ],
          selectedCustomFieldIds: ['cf-optin-a', 'cf-internal-only'],
          includeApprovedIntakePhotos: false,
          photoPresentation: 'GRID_2COL',
          checklistPresentation: 'TABLE',
          showPartSkusToCustomer: false,
        },
      },
      availableCustomFields: [
        { fieldId: 'cf-optin-a', customerDisplayAllowedSnapshot: true },
        { fieldId: 'cf-internal-only', customerDisplayAllowedSnapshot: false },
      ],
      hasMandatoryIntegrityWarning: true,
    });
    assert.equal(tamperedModel.orderedVisibleSectionIds[0], 'vehicle_details');
    assert.ok(tamperedModel.orderedVisibleSectionIds.includes('repair_evidence'));
    assert.ok(tamperedModel.orderedVisibleSectionIds.includes('independent_qc'));
    assert.ok(tamperedModel.orderedVisibleSectionIds.includes('billing_summary'));
    assert.deepEqual(tamperedModel.includedCustomFieldIds, ['cf-optin-a']);
    assert.deepEqual(tamperedModel.excludedCustomFieldIds, ['cf-internal-only']);
    assert.equal(tamperedModel.mandatoryWarningsProtected, true);
    assert.equal(tamperedModel.hasMandatoryIntegrityWarning, true);

    // Client-side helper parity: intake photo hidden by template v1 is excluded from fetch & print-readiness warning counts
    const intakePhotoFixture = {
      fieldId: 'intake-photo-1',
      labelSnapshot: 'Front Bumper',
      attachmentId: 'att-1',
      originalFilename: 'front.png',
      detectedMime: 'image/png' as const,
      byteSize: 1234,
      caption: null,
      uploadedAt: now,
      customerDisplayAllowed: true,
      isRepairProof: false as const,
      integrityStatus: 'MISSING' as const,
      integrityMessage: 'File missing',
      fileUrl: null,
    };
    assert.equal(
      getVisibleIntakePhotos([intakePhotoFixture], true, true, passA1.data.reportTemplate ?? null).length,
      0,
    );
    assert.equal(
      getVisibleIntakePhotos([intakePhotoFixture], true, true, passB.data.reportTemplate ?? null).length,
      1,
    );
    const readinessA = computePassportPrintReadiness({
      passport: {
        tasks: [],
        intake: { ...passA1.data.intake, intakePhotoItems: [intakePhotoFixture] },
        reportTemplate: passA1.data.reportTemplate,
      },
      customerPreview: true,
      includeApprovedCustomFields: true,
      selectedShareIds: new Set(),
      imageStates: {},
      intakeImageStates: {},
    });
    assert.equal(readinessA.missingIntakeIntegrityCount, 0);

    // Direct isCustomFieldAllowedInReport guard: non-opt-in field blocked even if selected
    const layoutResolved = resolveEffectiveReportLayout(
      {
        source: 'FROZEN_SNAPSHOT',
        versionId: 'v-priv',
        versionNumber: 1,
        name: 'Privacy Check',
        config: { ...v1Base, selectedCustomFieldIds: ['cf-internal-only'] },
      },
      null,
    );
    assert.equal(
      isCustomFieldAllowedInReport(
        { fieldId: 'cf-internal-only', customerDisplayAllowedSnapshot: false },
        layoutResolved,
        true,
        true,
      ),
      false,
    );

    // Atomic rollback test: if snapshot creation throws inside store.mutate during release, job stays PAID with zero delivery/report persisted
    const preRev = srv.ctx.store.getSnapshot().revision;
    const preDeliveries = srv.ctx.store.getSnapshot().deliveries.length;
    const preIssued = srv.ctx.store.getSnapshot().issuedReports!.length;
    const beforeStateRaw = fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8');
    await assert.rejects(
      srv.ctx.store.mutate((draft) => {
        const j = draft.jobs.find((x) => x.id === jobB.jobId)!;
        j.stage = 'DELIVERED';
        draft.deliveries.push({
          id: 'should-rollback',
          jobId: j.id,
          branchId: j.branchId,
          invoiceId: 'inv-rollback',
          qcReviewId: 'qc-rollback',
          estimateVersion: 1,
          releaseApprovedBy: techUser.id,
          releaseApprovedRole: 'ADVISOR',
          confirmation: 'rollback test',
          publishedCaseId: 'case-rollback',
          timestamp: now,
        });
        throw new Error('SIMULATED_SNAPSHOT_FAILURE');
      }),
      /SIMULATED_SNAPSHOT_FAILURE/,
    );
    const afterSnap = srv.ctx.store.getSnapshot();
    const afterStateRaw = fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8');
    assert.equal(afterSnap.revision, preRev);
    assert.equal(afterSnap.deliveries.length, preDeliveries);
    assert.equal(afterSnap.issuedReports!.length, preIssued);
    assert.equal(afterStateRaw, beforeStateRaw);
  } finally {
    await srv.close();
  }
});
