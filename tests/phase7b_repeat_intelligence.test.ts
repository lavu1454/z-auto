import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import type {
  JobDetailResponse,
  RepairCase,
  RepairPassportResponse,
  SimilarCasesSearchResponse,
} from '../src/shared/types.ts';

function findLatestDeliveredBackup(): string | null {
  const backupsDir = path.resolve('backups');
  if (!fs.existsSync(backupsDir)) return null;
  const entries = fs
    .readdirSync(backupsDir)
    .filter((d) => d.startsWith('data-backup-delivered-'))
    .sort()
    .reverse();
  return entries.length > 0 ? path.join(backupsDir, entries[0]) : null;
}

function copyDirRecursive(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

async function startTempServer(dataDir: string) {
  const ctx = await createApiServer({ dataDir, demoMode: true });
  const server = http.createServer(ctx.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    ctx,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function demoLogin(baseUrl: string, username: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  assert.equal(res.status, 200, `Login failed for ${username}: ${res.status}`);
  const sc = res.headers.get('set-cookie');
  assert.ok(sc, 'Expected session cookie');
  return sc.split(';')[0];
}

async function apiJson<T>(
  baseUrl: string,
  method: string,
  urlPath: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      Cookie: cookie,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

test('Phase 7B P07–P10 & P12: Linked follow-up validation, manager assessment outcomes, real BGE exclusion, and restart persistence', async () => {
  const srcBackup = preferLocalBackupOrNull(findLatestDeliveredBackup());
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zauto-p7b-'));
  const dataDir = path.join(tempRoot, 'data');
  let targetCaseId = 'CASE-JOB-EA11D3B6';
  if (srcBackup) {
    copyDirRecursive(srcBackup, dataDir);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p7b-syn-' });
    copyDirRecursive(syn.dataDir, dataDir);
    targetCaseId = syn.publishedCaseId;
  }

  let srv = await startTempServer(dataDir);
  try {
    const advisorChn = await demoLogin(srv.baseUrl, 'advisor.chn');
    const techChn = await demoLogin(srv.baseUrl, 'tech.chn');
    const managerCookie = await demoLogin(srv.baseUrl, 'manager.demo');

    // Load live delivered JOB-2026-0001 context from isolated copy
    const jobsRes = await apiJson<{ jobs: Array<{ id: string; displayNumber: string; customerId: string; vehicleId: string; branchId: string; stage: string }> }>(
      srv.baseUrl,
      'GET',
      '/api/jobs',
      advisorChn,
    );
    assert.equal(jobsRes.status, 200);
    const prevJob = jobsRes.data.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(prevJob, 'Expected JOB-2026-0001 in delivered backup');
    assert.equal(prevJob.stage, 'DELIVERED');

    const prevCaseBeforeRes = await apiJson<{ repairCase: RepairCase }>(
      srv.baseUrl,
      'GET',
      `/api/repair-cases/${targetCaseId}`,
      managerCookie,
    );
    assert.equal(prevCaseBeforeRes.status, 200);
    const prevCaseBefore = prevCaseBeforeRes.data.repairCase;
    assert.equal(prevCaseBefore.qualityStatus, 'QC_PASSED');
    assert.equal(prevCaseBefore.eligibleForRetrieval, true);
    assert.equal(prevCaseBefore.repeatComplaint, false);

    // P07 negative: non-existent prior job rejected (404)
    const missingPrev = await apiJson<{ code: string }>(
      srv.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn,
      {
        customerId: prevJob.customerId,
        vehicleId: prevJob.vehicleId,
        branchId: prevJob.branchId,
        complaint: 'AC still weak',
        repeatOfJobId: 'non-existent-job-id',
      },
    );
    assert.equal(missingPrev.status, 404);

    // P07 negative: create another customer + vehicle in same branch -> mismatch rejected (422)
    const otherCust = await apiJson<{ customer: { id: string } }>(
      srv.baseUrl,
      'POST',
      '/api/customers',
      advisorChn,
      { name: 'Other Customer', contact: '90000-00099', branchId: 'chennai' },
    );
    assert.equal(otherCust.status, 201);
    const otherVeh = await apiJson<{ vehicle: { id: string } }>(
      srv.baseUrl,
      'POST',
      '/api/vehicles',
      advisorChn,
      {
        customerId: otherCust.data.customer.id,
        branchId: 'chennai',
        registration: 'TN09TEST9999',
        make: 'Hyundai',
        model: 'i20',
        year: 2020,
        engineVariant: '1.2L Petrol',
        fuel: 'Petrol',
      },
    );
    assert.equal(otherVeh.status, 201);

    const mismatchLink = await apiJson<{ code: string }>(
      srv.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn,
      {
        customerId: otherCust.data.customer.id,
        vehicleId: otherVeh.data.vehicle.id,
        branchId: 'chennai',
        complaint: 'Spoofed repeat link attempt',
        repeatOfJobId: prevJob.id,
      },
    );
    assert.equal(mismatchLink.status, 422);
    assert.equal(mismatchLink.data.code, 'REPEAT_VEHICLE_MISMATCH');

    // P07 positive: valid linked follow-up booking on same customer/vehicle/branch
    const followUpBookingRes = await apiJson<{ booking: { id: string; repeatOfJobId: string | null } }>(
      srv.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn,
      {
        customerId: prevJob.customerId,
        vehicleId: prevJob.vehicleId,
        branchId: prevJob.branchId,
        serviceType: 'AC_SYSTEM_REPAIR',
        complaint: prevCaseBefore.complaint, // compatible complaint for real BGE retrieval pre-check
        walkIn: true,
        repeatOfJobId: prevJob.id,
      },
    );
    assert.equal(followUpBookingRes.status, 201);
    assert.equal(followUpBookingRes.data.booking.repeatOfJobId, prevJob.id);
    const newBookingId = followUpBookingRes.data.booking.id;

    // Check-in, inspect, create new job card (no stage skipping!)
    const checkIn = await apiJson(srv.baseUrl, 'POST', `/api/bookings/${newBookingId}/check-in`, advisorChn, {});
    assert.equal(checkIn.status, 200);
    const inspect = await apiJson(srv.baseUrl, 'POST', `/api/bookings/${newBookingId}/inspect`, advisorChn, {
      odometerKm: 32950,
      fuelLevel: 'Half',
      notes: 'Return visit 1 week after delivery; weak AC airflow observed.',
    });
    assert.equal(inspect.status, 200);
    const createJob = await apiJson<{ job: JobDetailResponse['job'] }>(
      srv.baseUrl,
      'POST',
      `/api/bookings/${newBookingId}/job-card`,
      advisorChn,
      {},
    );
    assert.equal(createJob.status, 201);
    const newJob = createJob.data.job;
    assert.notEqual(newJob.id, prevJob.id);
    assert.equal(newJob.repeatOfJobId, prevJob.id);
    assert.equal(newJob.stage, 'JOB_CREATED');

    // P07 negative: non-delivered job cannot be linked as repeatOfJobId (422)
    const nonDeliveredLink = await apiJson<{ code: string }>(
      srv.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn,
      {
        customerId: prevJob.customerId,
        vehicleId: prevJob.vehicleId,
        branchId: prevJob.branchId,
        complaint: 'Attempt link to open job',
        repeatOfJobId: newJob.id,
      },
    );
    assert.equal(nonDeliveredLink.status, 422);
    assert.equal(nonDeliveredLink.data.code, 'PREVIOUS_JOB_NOT_DELIVERED');

    // P07 check: linking alone must NOT modify prior case eligibility!
    const prevCaseAfterLink = await apiJson<{ repairCase: RepairCase }>(
      srv.baseUrl,
      'GET',
      `/api/repair-cases/${targetCaseId}`,
      managerCookie,
    );
    assert.equal(prevCaseAfterLink.data.repairCase.eligibleForRetrieval, true);
    assert.equal(prevCaseAfterLink.data.repairCase.qualityStatus, 'QC_PASSED');

    // P08: Passport shows linked follow-up job as Pending / Unassessed
    const passportBefore = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      'GET',
      `/api/jobs/${prevJob.id}/passport`,
      advisorChn,
    );
    assert.equal(passportBefore.status, 200);
    const linkedEntry = passportBefore.data.followUp.linkedFollowUpJobs.find((j) => j.jobId === newJob.id);
    assert.ok(linkedEntry, 'Expected new linked job in original passport followUp list');
    assert.equal(linkedEntry.repeatAssessment, null);

    // Save real diagnosis & numeric test reading on follow-up job
    const patchDiag = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'PATCH',
      `/api/jobs/${newJob.id}`,
      techChn,
      {
        expectedRevision: newJob.revision,
        diagnosis: prevCaseBefore.rootCause || 'Low AC static pressure observed on return check.',
        actualCause: prevCaseBefore.rootCause || 'Suction line O-ring leak recurring',
        dtc: prevCaseBefore.dtc,
        diagnosticTests: [
          {
            testName: 'Low-side AC Pressure',
            observedResult: 'Below specification',
            measuredValue: '18',
            unit: 'psi',
          },
        ],
      },
    );
    assert.equal(patchDiag.status, 200);
    let currRev = patchDiag.data.job.revision;

    // P10 pre-test: real BGE-small similarity retrieval
    const simBefore = await apiJson<SimilarCasesSearchResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/similar-cases`,
      techChn,
      { expectedRevision: currRev, threshold: 0.4, maxResults: 3 },
    );
    assert.equal(simBefore.status, 200);
    const preTestFoundCase = simBefore.data.matches.some((m) => m.caseId === targetCaseId);
    console.log(
      'P10_PRE_TEST_MATCHES',
      JSON.stringify(
        simBefore.data.matches.map((m) => ({ id: m.caseId, score: Number(m.similarityScore.toFixed(4)) })),
      ),
      'FOUND_PRIOR_CASE=',
      preTestFoundCase,
    );

    // P09 negative: advisor & technician cannot record manager assessment (403)
    const techDenied = await apiJson(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      techChn,
      {
        expectedRevision: currRev,
        previousJobId: prevJob.id,
        outcome: 'CONFIRMED_REPEAT',
        reason: 'Unauthorized tech attempt',
      },
    );
    assert.equal(techDenied.status, 403);

    const advisorDenied = await apiJson(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      advisorChn,
      {
        expectedRevision: currRev,
        previousJobId: prevJob.id,
        outcome: 'CONFIRMED_REPEAT',
        reason: 'Unauthorized advisor attempt',
      },
    );
    assert.equal(advisorDenied.status, 403);

    // P09 negative: stale revision rejected (409)
    const staleRev = await apiJson<{ code: string }>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      managerCookie,
      {
        expectedRevision: 1,
        previousJobId: prevJob.id,
        outcome: 'INCONCLUSIVE',
        reason: 'Stale revision check',
      },
    );
    assert.equal(staleRev.status, 409);
    assert.equal(staleRev.data.code, 'REVISION_CONFLICT');

    // P09 positive: INCONCLUSIVE does NOT exclude prior case
    const inconclusive = await apiJson<JobDetailResponse & { flaggedCase: RepairCase | null; assessment: { outcome: string } }>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      managerCookie,
      {
        expectedRevision: currRev,
        previousJobId: prevJob.id,
        outcome: 'INCONCLUSIVE',
        investigationRef: 'Initial intake check pending dye trace',
        reason: 'Symptom wording similar, awaiting full pressure hold test.',
      },
    );
    assert.equal(inconclusive.status, 200);
    assert.equal(inconclusive.data.assessment.outcome, 'INCONCLUSIVE');
    assert.equal(inconclusive.data.flaggedCase, null);
    currRev = inconclusive.data.job.revision;

    // P09 positive: DIFFERENT_FAULT does NOT exclude prior case
    const diffFault = await apiJson<JobDetailResponse & { flaggedCase: RepairCase | null; assessment: { outcome: string } }>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      managerCookie,
      {
        expectedRevision: currRev,
        previousJobId: prevJob.id,
        outcome: 'DIFFERENT_FAULT',
        investigationRef: 'Temp electrical check',
        reason: 'Unrelated blower relay issue initially suspected.',
      },
    );
    assert.equal(diffFault.status, 200);
    assert.equal(diffFault.data.assessment.outcome, 'DIFFERENT_FAULT');
    assert.equal(diffFault.data.flaggedCase, null);
    currRev = diffFault.data.job.revision;

    const caseStillEligible = await apiJson<{ repairCase: RepairCase }>(
      srv.baseUrl,
      'GET',
      `/api/repair-cases/${targetCaseId}`,
      managerCookie,
    );
    assert.equal(caseStillEligible.data.repairCase.eligibleForRetrieval, true);
    assert.equal(caseStillEligible.data.repairCase.qualityStatus, 'QC_PASSED');

    // P10 positive: Manager records CONFIRMED_REPEAT -> excludes CASE-JOB-EA11D3B6 immediately!
    const confirmReason = 'Confirmed recurring suction-line leak at previously serviced joint (synthetic demo).';
    const confirmed = await apiJson<
      JobDetailResponse & {
        flaggedCase: RepairCase | null;
        assessment: { outcome: string; flaggedCaseId: string | null };
        idempotentReplay?: boolean;
      }
    >(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      managerCookie,
      {
        expectedRevision: currRev,
        previousJobId: prevJob.id,
        outcome: 'CONFIRMED_REPEAT',
        investigationRef: 'Low-side AC Pressure: 18 psi',
        reason: confirmReason,
      },
    );
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.idempotentReplay, false);
    assert.equal(confirmed.data.assessment.outcome, 'CONFIRMED_REPEAT');
    assert.equal(confirmed.data.flaggedCase?.id, targetCaseId);
    assert.equal(confirmed.data.flaggedCase?.qualityStatus, 'UNDER_REVIEW');
    assert.equal(confirmed.data.flaggedCase?.eligibleForRetrieval, false);
    assert.equal(confirmed.data.flaggedCase?.indexStatus, 'EXCLUDED');
    currRev = confirmed.data.job.revision;

    // P09 idempotency: exact same payload replays without duplicating audit / revision bump
    const replay = await apiJson<JobDetailResponse & { idempotentReplay?: boolean }>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      managerCookie,
      {
        expectedRevision: currRev,
        previousJobId: prevJob.id,
        outcome: 'CONFIRMED_REPEAT',
        investigationRef: 'Low-side AC Pressure: 18 psi',
        reason: confirmReason,
      },
    );
    assert.equal(replay.status, 200);
    assert.equal(replay.data.idempotentReplay, true);
    assert.equal(replay.data.job.revision, currRev);

    // P10 post-test: actual BGE retrieval must NOT return excluded CASE-JOB-EA11D3B6
    const simAfter = await apiJson<SimilarCasesSearchResponse>(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/similar-cases`,
      techChn,
      { expectedRevision: currRev, threshold: 0.4, maxResults: 3 },
    );
    assert.equal(simAfter.status, 200);
    assert.equal(
      simAfter.data.matches.some((m) => m.caseId === targetCaseId),
      false,
      `Flagged case ${targetCaseId} must be excluded from actual BGE retrieval results`,
    );
    assert.ok(simAfter.data.excludedNonEligibleCount >= simBefore.data.excludedNonEligibleCount + 1);

    // P10 safety: revising assessment to DIFFERENT_FAULT afterwards must NOT silently unflag case!
    const revisedAfterFlag = await apiJson<
      JobDetailResponse & { reinstatementRequired?: boolean; flaggedCase: RepairCase | null }
    >(
      srv.baseUrl,
      'POST',
      `/api/jobs/${newJob.id}/confirm-repeat`,
      managerCookie,
      {
        expectedRevision: currRev,
        previousJobId: prevJob.id,
        outcome: 'DIFFERENT_FAULT',
        investigationRef: 'Follow-up recheck',
        reason: 'Revising note; verifying old case stays excluded pending explicit re-verification.',
      },
    );
    assert.equal(revisedAfterFlag.status, 200);
    assert.equal(revisedAfterFlag.data.reinstatementRequired, true);
    assert.equal(revisedAfterFlag.data.flaggedCase?.qualityStatus, 'UNDER_REVIEW');
    assert.equal(revisedAfterFlag.data.flaggedCase?.eligibleForRetrieval, false);
    assert.equal(revisedAfterFlag.data.job.repeatAssessmentHistory?.length, 4);

    // Original passport still serves history & displays exclusion reason
    const passportAfter = await apiJson<RepairPassportResponse>(
      srv.baseUrl,
      'GET',
      `/api/jobs/${prevJob.id}/passport`,
      advisorChn,
    );
    assert.equal(passportAfter.status, 200);
    assert.equal(passportAfter.data.followUp.repeatCaseStatus?.repeatComplaint, true);
    assert.equal(passportAfter.data.followUp.repeatCaseStatus?.repeatFlagReason, confirmReason);
    assert.equal(passportAfter.data.summary.qcDecisionAtDelivery, 'APPROVED');

    // P12: restart server against same temp dataDir and verify persistence
    await srv.close();
    srv = await startTempServer(dataDir);
    const mgrAfterRestart = await demoLogin(srv.baseUrl, 'manager.demo');

    const persistedJob = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      'GET',
      `/api/jobs/${newJob.id}`,
      mgrAfterRestart,
    );
    assert.equal(persistedJob.status, 200);
    assert.equal(persistedJob.data.job.repeatOfJobId, prevJob.id);
    assert.equal(persistedJob.data.job.repeatAssessmentHistory?.length, 4);
    assert.equal(persistedJob.data.job.repeatAssessment?.reinstatementRequired, true);

    const persistedCase = await apiJson<{ repairCase: RepairCase }>(
      srv.baseUrl,
      'GET',
      `/api/repair-cases/${targetCaseId}`,
      mgrAfterRestart,
    );
    assert.equal(persistedCase.data.repairCase.qualityStatus, 'UNDER_REVIEW');
    assert.equal(persistedCase.data.repairCase.eligibleForRetrieval, false);
    assert.equal(persistedCase.data.repairCase.indexStatus, 'EXCLUDED');
  } finally {
    await srv.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
