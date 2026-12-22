import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../../src/server/app.ts';
import type {
  Booking,
  Customer,
  JobDetailResponse,
  Vehicle,
} from '../../src/shared/types.ts';

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

interface SyntheticBaseSnapshot {
  rootDir: string;
  dataDir: string;
  deliveredJobId: string;
  publishedCaseId: string;
  sha256: string;
}

const baseCache = new Map<string, Promise<SyntheticBaseSnapshot>>();
const createdRoots: string[] = [];

process.on('exit', () => {
  for (const dir of createdRoots) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on process exit
    }
  }
});

function resolveTempRoot(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdRoots.push(dir);
  return dir;
}

async function demoLogin(baseUrl: string, username: string): Promise<{ cookie: string; userId: string }> {
  const res = await fetch(`${baseUrl}/api/auth/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  assert.equal(res.status, 200, `Synthetic fixture login failed for ${username}: ${res.status}`);
  const sc = res.headers.get('set-cookie');
  assert.ok(sc, `Expected session cookie for ${username}`);
  const body = (await res.json()) as { user: { id: string } };
  return { cookie: sc.split(';')[0], userId: body.user.id };
}

async function apiJson<T>(
  baseUrl: string,
  method: string,
  route: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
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
  return { status: res.status, data: (text ? JSON.parse(text) : {}) as T };
}

async function fetchFixturePng(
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
  assert.equal(res.status, 200, `Demo fixture ${variant} failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function uploadEvidencePng(
  baseUrl: string,
  cookie: string,
  jobId: string,
  requirementId: string,
  buffer: Buffer,
  filename: string,
  expectedRevision: number,
): Promise<{ jobDetail: JobDetailResponse; uploadedEvidence?: { validationStatus: string } }> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), filename);
  form.append('syntheticFixture', 'true');
  form.append('expectedRevision', String(expectedRevision));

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
  assert.equal(res.status, 201, `Evidence upload ${filename} failed (${res.status}): ${text}`);
  const parsed = JSON.parse(text) as {
    evidence?: { validationStatus: string };
    jobDetail: JobDetailResponse;
  };
  return { jobDetail: parsed.jobDetail, uploadedEvidence: parsed.evidence };
}

/**
 * Generates an isolated, 100% synthetic legacy workshop snapshot via real APIs:
 * - Delivered JOB-2026-0001 (AC_SYSTEM_REPAIR + GENERAL_INSPECTION, no custom setup pinned)
 * - 5 accepted task proofs, 4 binary PNG evidence files (including 1 rejected blurry v1 attempt)
 * - 2 independent QC sign-offs, INV-2026-0001 (200000 paise, PAID), real BGE-indexed repair case
 * - Legacy pre-Phase-7 state (no issuedReports row -> LEGACY_RECONSTRUCTED)
 * - Optional unpublished "Chennai Main AC Setup" draft (activePublishedVersionId: null)
 */
async function buildSyntheticBaseSnapshot(includeUnpublishedAcDraft: boolean): Promise<SyntheticBaseSnapshot> {
  const rootDir = resolveTempRoot('zauto-syn-base-');
  const dataDir = path.join(rootDir, 'data');
  const cacheDir = path.resolve(process.cwd(), '.cache');
  fs.mkdirSync(dataDir, { recursive: true });

  const ctx = await createApiServer({ dataDir, cacheDir, demoMode: true });
  const server = http.createServer(ctx.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const advisor = await demoLogin(baseUrl, 'advisor.chn');
    const parts = await demoLogin(baseUrl, 'parts.chn');
    const tech = await demoLogin(baseUrl, 'tech.chn');
    const qc = await demoLogin(baseUrl, 'qc.demo');
    const billing = await demoLogin(baseUrl, 'billing.chn');
    const admin = await demoLogin(baseUrl, 'admin.demo');

    const cust = await apiJson<{ customer: Customer }>(baseUrl, 'POST', '/api/customers', advisor.cookie, {
      name: 'Synthetic Test Owner',
      contact: '90000-00001',
      branchId: 'chennai',
    });
    assert.equal(cust.status, 201);

    const veh = await apiJson<{ vehicle: Vehicle }>(baseUrl, 'POST', '/api/vehicles', advisor.cookie, {
      customerId: cust.data.customer.id,
      branchId: 'chennai',
      registration: 'TN01SYN0001',
      make: 'Hyundai',
      model: 'i20',
      year: 2021,
      engineVariant: '1.2L Kappa Petrol',
      fuel: 'Petrol',
    });
    assert.equal(veh.status, 201);

    const booking = await apiJson<{ booking: Booking }>(baseUrl, 'POST', '/api/bookings', advisor.cookie, {
      customerId: cust.data.customer.id,
      vehicleId: veh.data.vehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'AC not cooling effectively at idle',
      walkIn: true,
    });
    assert.equal(booking.status, 201);

    const checkIn = await apiJson(
      baseUrl,
      'POST',
      `/api/bookings/${booking.data.booking.id}/check-in`,
      advisor.cookie,
      {},
    );
    assert.equal(checkIn.status, 200);

    // Deliberately omit complaintDetails so missingDataFields includes 'Detailed complaint notes'
    const inspect = await apiJson(
      baseUrl,
      'POST',
      `/api/bookings/${booking.data.booking.id}/inspect`,
      advisor.cookie,
      { odometerKm: 32500, fuelLevel: 'Half', notes: 'Synthetic intake check' },
    );
    assert.equal(inspect.status, 200);

    const jobCreated = await apiJson<{ job: { id: string; revision: number; displayNumber: string } }>(
      baseUrl,
      'POST',
      `/api/bookings/${booking.data.booking.id}/job-card`,
      advisor.cookie,
      {},
    );
    assert.equal(jobCreated.status, 201);
    assert.equal(jobCreated.data.job.displayNumber, 'JOB-2026-0001');
    const jobId = jobCreated.data.job.id;

    // Task 1: AC_SYSTEM_REPAIR (3 task proofs, 2 valid PNGs + 1 failed blurry attempt, 1 QC)
    // Task 2: GENERAL_INSPECTION (2 task proofs, 1 valid PNG, 1 QC)
    // Totals: 5 accepted task proofs, 4 binary PNGs on disk, 2 QC sign-offs, 200000 paise
    const est = await apiJson<JobDetailResponse>(baseUrl, 'POST', `/api/jobs/${jobId}/estimate`, advisor.cookie, {
      expectedRevision: jobCreated.data.job.revision,
      diagnosis: 'Weak AC cooling with low refrigerant pressure and routine cabin inspection.',
      notes: 'Synthetic baseline estimate',
      items: [
        {
          repairType: 'AC_SYSTEM_REPAIR',
          description: 'Diagnose and service AC cooling circuit',
          labourPaise: 120000,
          noPartsRequired: true,
          parts: [],
        },
        {
          repairType: 'GENERAL_INSPECTION',
          description: 'Post-repair general safety and cooling inspection',
          labourPaise: 80000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });
    assert.equal(est.status, 200);

    const appr = await apiJson<JobDetailResponse>(baseUrl, 'POST', `/api/jobs/${jobId}/approve`, advisor.cookie, {
      expectedRevision: est.data.job.revision,
      decision: 'APPROVED',
      customerName: cust.data.customer.name,
      note: 'Synthetic customer approval',
    });
    assert.equal(appr.status, 200);

    const assign = await apiJson<JobDetailResponse>(baseUrl, 'POST', `/api/jobs/${jobId}/assign`, advisor.cookie, {
      expectedRevision: appr.data.job.revision,
      assignedTechnicianId: tech.userId,
      bay: 'Bay-1',
    });
    assert.equal(assign.status, 200);

    const alloc = await apiJson<JobDetailResponse>(
      baseUrl,
      'POST',
      `/api/jobs/${jobId}/allocate-parts`,
      parts.cookie,
      { expectedRevision: assign.data.job.revision, noPartsRequired: true },
    );
    assert.equal(alloc.status, 200);

    let current = (
      await apiJson<JobDetailResponse>(baseUrl, 'POST', `/api/jobs/${jobId}/start`, tech.cookie, {
        expectedRevision: alloc.data.job.revision,
      })
    ).data;

    for (const task of current.tasks) {
      const done = await apiJson<JobDetailResponse>(
        baseUrl,
        'POST',
        `/api/jobs/${jobId}/complete-task`,
        tech.cookie,
        {
          expectedRevision: current.job.revision,
          taskId: task.id,
          actualWork: `Completed ${task.repairType} in synthetic baseline fixture.`,
          actualCause: 'Low refrigerant charge at condenser service port.',
          repairSummary: 'Evacuated, leak-checked, recharged AC circuit, and verified cooling output.',
        },
      );
      assert.equal(done.status, 200);
      current = done.data;
    }

    const acTask = current.tasks.find((t) => t.repairType === 'AC_SYSTEM_REPAIR')!;
    const acImgReq = current.requirements.find((r) => r.taskId === acTask.id && r.type === 'IMAGE_QUALITY')!;
    const acOcrReq = current.requirements.find((r) => r.taskId === acTask.id && r.type === 'REPORT_OCR')!;
    const genTask = current.tasks.find((t) => t.repairType === 'GENERAL_INSPECTION')!;
    const genOcrReq = current.requirements.find((r) => r.taskId === genTask.id && r.type === 'REPORT_OCR')!;

    // Upload 1 rejected v1 blurry attempt (preserved in attemptHistory and as PNG #4 on disk)
    const blurryBuf = await fetchFixturePng(baseUrl, tech.cookie, jobId, acImgReq.id, 'blurry');
    const badUp = await uploadEvidencePng(
      baseUrl,
      tech.cookie,
      jobId,
      acImgReq.id,
      blurryBuf,
      'ac-work-v1-blurry.png',
      current.job.revision,
    );
    assert.equal(badUp.uploadedEvidence?.validationStatus, 'FAILED');
    current = badUp.jobDetail;

    const validImgBuf = await fetchFixturePng(baseUrl, tech.cookie, jobId, acImgReq.id, 'valid');
    const goodImgUp = await uploadEvidencePng(
      baseUrl,
      tech.cookie,
      jobId,
      acImgReq.id,
      validImgBuf,
      'ac-work-v2-valid.png',
      current.job.revision,
    );
    assert.equal(goodImgUp.uploadedEvidence?.validationStatus, 'PASSED');
    current = goodImgUp.jobDetail;

    const acOcrBuf = await fetchFixturePng(baseUrl, tech.cookie, jobId, acOcrReq.id, 'valid');
    const acOcrUp = await uploadEvidencePng(
      baseUrl,
      tech.cookie,
      jobId,
      acOcrReq.id,
      acOcrBuf,
      'ac-report-pass.png',
      current.job.revision,
    );
    assert.equal(acOcrUp.uploadedEvidence?.validationStatus, 'PASSED');
    current = acOcrUp.jobDetail;

    const genOcrBuf = await fetchFixturePng(baseUrl, tech.cookie, jobId, genOcrReq.id, 'valid');
    const genOcrUp = await uploadEvidencePng(
      baseUrl,
      tech.cookie,
      jobId,
      genOcrReq.id,
      genOcrBuf,
      'general-inspection-pass.png',
      current.job.revision,
    );
    assert.equal(genOcrUp.uploadedEvidence?.validationStatus, 'PASSED');
    current = genOcrUp.jobDetail;

    const submitQc = await apiJson<JobDetailResponse>(
      baseUrl,
      'POST',
      `/api/jobs/${jobId}/submit-qc`,
      tech.cookie,
      { expectedRevision: current.job.revision },
    );
    assert.equal(submitQc.status, 200);
    current = submitQc.data;

    const qcPass = await apiJson<JobDetailResponse>(
      baseUrl,
      'POST',
      `/api/jobs/${jobId}/qc-review`,
      qc.cookie,
      {
        expectedRevision: current.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Synthetic independent QC approved.',
      },
    );
    assert.equal(qcPass.status, 200);
    current = qcPass.data;

    const invRes = await apiJson<JobDetailResponse & { invoice: { id: string; estimateVersion: number; totalPaise: number } }>(
      baseUrl,
      'POST',
      `/api/jobs/${jobId}/invoice`,
      billing.cookie,
      { expectedRevision: current.job.revision },
    );
    assert.equal(invRes.status, 201);
    assert.equal(invRes.data.invoice.totalPaise, 200000);
    current = invRes.data;

    const payRes = await apiJson<JobDetailResponse>(
      baseUrl,
      'POST',
      `/api/jobs/${jobId}/payment`,
      billing.cookie,
      {
        expectedRevision: current.job.revision,
        invoiceId: invRes.data.invoice.id,
        estimateVersion: invRes.data.invoice.estimateVersion,
        amountPaise: 200000,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: 'SYNTH-UPI-2026-0001',
      },
    );
    assert.equal(payRes.status, 200);
    current = payRes.data;

    const releaseRes = await apiJson<JobDetailResponse & { publishedCase?: { id: string } }>(
      baseUrl,
      'POST',
      `/api/jobs/${jobId}/release`,
      advisor.cookie,
      {
        expectedRevision: current.job.revision,
        confirmation: 'Synthetic fixture vehicle delivered.',
      },
    );
    assert.equal(releaseRes.status, 200);
    assert.equal(releaseRes.data.job.stage, 'DELIVERED');
    const publishedCaseId = releaseRes.data.publishedCase?.id;
    assert.ok(publishedCaseId, 'Expected real BGE-indexed publishedCase ID');

    if (includeUnpublishedAcDraft) {
      const draftRes = await apiJson<{ series: { id: string; activePublishedVersionId: string | null } }>(
        baseUrl,
        'POST',
        '/api/workshop-setup/series',
        admin.cookie,
        {
          name: 'Chennai Main AC Setup',
          scopeType: 'BRANCH',
          branchId: 'chennai',
          serviceType: 'AC_SYSTEM_REPAIR',
          cloneFromEffective: false,
          fields: [
            {
              id: 'ac_refrigerant_status',
              label: 'AC Refrigerant Status',
              section: 'INTAKE',
              type: 'SINGLE_CHOICE',
              options: [
                { id: 'normal', label: 'Normal' },
                { id: 'low', label: 'Low' },
              ],
              requiredAtIntake: false,
              allowNotApplicable: true,
              customerDisplayAllowed: false,
              order: 0,
              active: true,
            },
          ],
          checklistItems: [],
          servicePresets: [],
        },
      );
      assert.equal(draftRes.status, 201);
      assert.equal(draftRes.data.series.activePublishedVersionId, null);
    }

    // Model a pre-Phase-1 / pre-Phase-2 / pre-Phase-7 legacy snapshot
    await ctx.store.mutate((draft) => {
      draft.issuedReports = [];
      draft.reportAmendments = [];
      draft.configManifests = [];
      for (const b of draft.bookings) {
        delete b.configManifestId;
        delete b.setupVersionId;
        delete b.setupVersionNumber;
        delete b.setupSeriesName;
        delete b.setupSnapshot;
      }
      for (const j of draft.jobs) {
        delete j.configManifestId;
        delete j.setupVersionId;
        delete j.setupVersionNumber;
        delete j.setupSeriesName;
        delete j.setupSnapshot;
      }
      for (const t of draft.tasks) {
        delete t.taskConfigSnapshot;
      }
    });

    // Clear ephemeral sessions so clones start cleanly unauthenticated
    const sessionsPath = path.join(dataDir, 'sessions.json');
    if (fs.existsSync(sessionsPath)) fs.unlinkSync(sessionsPath);

    const sha256 = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(dataDir, 'state.json')))
      .digest('hex');

    return { rootDir, dataDir, deliveredJobId: jobId, publishedCaseId, sha256 };
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

export async function getSyntheticLegacyFixtureCopy(options?: {
  prefix?: string;
  includeUnpublishedAcDraft?: boolean;
}): Promise<{
  dataDir: string;
  deliveredJobId: string;
  publishedCaseId: string;
  sourceSha256: string;
  sourceStateFile: string;
}> {
  const includeDraft = options?.includeUnpublishedAcDraft ?? true;
  const cacheKey = includeDraft ? 'with-draft' : 'no-draft';
  let pending = baseCache.get(cacheKey);
  if (!pending) {
    pending = buildSyntheticBaseSnapshot(includeDraft);
    baseCache.set(cacheKey, pending);
  }
  const base = await pending;
  const copyRoot = resolveTempRoot(options?.prefix ?? 'zauto-syn-copy-');
  const dataDir = path.join(copyRoot, 'data');
  copyDirRecursive(base.dataDir, dataDir);
  return {
    dataDir,
    deliveredJobId: base.deliveredJobId,
    publishedCaseId: base.publishedCaseId,
    sourceSha256: base.sha256,
    sourceStateFile: path.join(base.dataDir, 'state.json'),
  };
}

export function preferLocalBackupOrNull(backupPath: string | null): string | null {
  if (process.env.ZAUTO_USE_SYNTHETIC_FIXTURES === '1') {
    return null;
  }
  if (backupPath && fs.existsSync(backupPath)) {
    return backupPath;
  }
  return null;
}
