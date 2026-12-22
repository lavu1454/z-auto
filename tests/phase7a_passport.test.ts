import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';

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

test('Phase 7A P01–P05 & P12: Service history, Digital Repair Passport, integrity failures, authorization, and backup round-trip', async () => {
  const srcBackup = preferLocalBackupOrNull(findLatestDeliveredBackup());
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zauto-p7a-'));
  const dataDir = path.join(tempRoot, 'data');
  let expectedPublishedCaseId = 'CASE-JOB-EA11D3B6';
  if (srcBackup) {
    copyDirRecursive(srcBackup, dataDir);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p7a-syn-' });
    copyDirRecursive(syn.dataDir, dataDir);
    expectedPublishedCaseId = syn.publishedCaseId;
  }

  let srv = await startTempServer(dataDir);
  try {
    const snap = srv.ctx.store.getSnapshot();
    const job = snap.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(job, 'JOB-2026-0001 must exist in cloned delivered backup');
    const vehicleId = job.vehicleId;

    // P05: Anonymous requests must return 401
    for (const p of [
      `/api/jobs/${job.id}/passport`,
      `/api/vehicles/${vehicleId}/history`,
    ]) {
      const r = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(r.status, 401, `Anonymous access to ${p} must return 401`);
    }

    // P05: Cross-branch Coimbatore-only user must receive 403
    const cbeCookie = await demoLogin(srv.baseUrl, 'tech.cbe');
    const cbePassport = await fetch(`${srv.baseUrl}/api/jobs/${job.id}/passport`, {
      headers: { Cookie: cbeCookie },
    });
    assert.equal(cbePassport.status, 403, 'Coimbatore user must be denied Chennai job passport');
    const cbeHistory = await fetch(`${srv.baseUrl}/api/vehicles/${vehicleId}/history`, {
      headers: { Cookie: cbeCookie },
    });
    assert.equal(cbeHistory.status, 403, 'Coimbatore user must be denied Chennai vehicle history');

    // Authorized Chennai advisor
    const advCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const histRes = await fetch(`${srv.baseUrl}/api/vehicles/${vehicleId}/history`, {
      headers: { Cookie: advCookie },
    });
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as {
      vehicle: { id: string; registration: string };
      jobs: Array<{
        jobId: string;
        displayNumber: string;
        isDelivered: boolean;
        qcDecisionAtDelivery: string | null;
      }>;
    };
    assert.equal(histJson.jobs.length, 1);
    assert.equal(histJson.jobs[0].jobId, job.id);
    assert.equal(histJson.jobs[0].isDelivered, true);
    assert.equal(histJson.jobs[0].qcDecisionAtDelivery, 'APPROVED');

    // P01 & P02: Repair Passport matches live persisted delivery data
    const passRes = await fetch(`${srv.baseUrl}/api/jobs/${job.id}/passport`, {
      headers: { Cookie: advCookie },
    });
    assert.equal(passRes.status, 200);
    const rawPassportText = await passRes.text();
    const passport = JSON.parse(rawPassportText) as {
      jobId: string;
      displayNumber: string;
      isDelivered: boolean;
      summary: {
        acceptedMandatoryCount: number;
        totalMandatoryCount: number;
        acceptedTaskProofCount: number;
        totalTaskProofRequired: number;
        qcSignOffPassedCount: number;
        qcSignOffRequiredCount: number;
        qcDecisionAtDelivery: string;
        totalPaidPaise: number;
        missingOrTamperedFileCount: number;
        snapshotComplete: boolean;
      };
      intake: { odometerKm: number | null; complaintDetails: string | null };
      billing: { invoiceNumber: string; totalPaise: number; paymentStatus: string };
      delivery: { id: string; publishedCaseId: string };
      tasks: Array<{
        id: string;
        acceptedEvidence: Array<{
          id: string;
          hasFile: boolean;
          integrity: { status: string };
          fileUrl: string | null;
        }>;
        attemptHistory: Array<{ id: string; validationStatus: string }>;
      }>;
      missingDataFields: string[];
      integrityIssues: Array<{ status: string }>;
    };

    assert.equal(passport.jobId, job.id);
    assert.equal(passport.displayNumber, 'JOB-2026-0001');
    assert.equal(passport.isDelivered, true);
    assert.equal(passport.summary.qcDecisionAtDelivery, 'APPROVED');
    assert.equal(passport.summary.totalPaidPaise, 200000);
    assert.equal(passport.summary.acceptedTaskProofCount, 5);
    assert.equal(passport.summary.totalTaskProofRequired, 5);
    assert.equal(passport.summary.qcSignOffPassedCount, 2);
    assert.equal(passport.summary.qcSignOffRequiredCount, 2);
    assert.equal(passport.summary.missingOrTamperedFileCount, 0);
    assert.equal(passport.summary.snapshotComplete, true);
    assert.equal(passport.billing.invoiceNumber, 'INV-2026-0001');
    assert.equal(passport.billing.paymentStatus, 'PAID');
    assert.equal(passport.delivery.publishedCaseId, expectedPublishedCaseId);

    // Real recorded odometer + no fabricated missing fields
    assert.equal(passport.intake.odometerKm, 32500);
    assert.equal(passport.intake.complaintDetails, null);
    assert.ok(passport.missingDataFields.includes('Detailed complaint notes'));

    // No private secrets / paths leaked
    assert.equal(rawPassportText.includes(dataDir), false, 'Must not leak DATA_DIR');
    assert.equal(rawPassportText.includes('passwordHash'), false, 'Must not leak passwordHash');
    assert.equal(rawPassportText.includes('storedFilename'), false, 'Must not leak storedFilename');
    assert.equal(rawPassportText.includes('DEMO-PAY-'), false, 'Must not leak internal paymentReference');

    // P03: Accepted evidence files load with nosniff/no-store; rejected v1 attempt is in attemptHistory
    const allAccepted = passport.tasks.flatMap((t) => t.acceptedEvidence);
    const allHistory = passport.tasks.flatMap((t) => t.attemptHistory);
    assert.equal(allAccepted.length, 5);
    assert.equal(allHistory.length, 1);
    assert.equal(allHistory[0].validationStatus, 'FAILED');

    const firstFileEv = allAccepted.find((e) => e.hasFile && e.fileUrl);
    assert.ok(firstFileEv, 'Expected at least one accepted binary evidence item');
    assert.equal(firstFileEv.integrity.status, 'VERIFIED');

    // Anonymous and cross-branch denied on evidence file
    assert.equal((await fetch(`${srv.baseUrl}${firstFileEv.fileUrl}`)).status, 401);
    assert.equal(
      (await fetch(`${srv.baseUrl}${firstFileEv.fileUrl}`, { headers: { Cookie: cbeCookie } })).status,
      403,
    );

    const fileRes = await fetch(`${srv.baseUrl}${firstFileEv.fileUrl}`, {
      headers: { Cookie: advCookie },
    });
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('cache-control'), 'no-store');
    assert.equal(fileRes.headers.get('x-content-type-options'), 'nosniff');
    const fileBytes = Buffer.from(await fileRes.arrayBuffer());
    assert.ok(fileBytes.length > 1000);

    // P12: Full backup export & corrupt checksum rejection
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const expRes = await fetch(`${srv.baseUrl}/api/admin/backup/export`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(expRes.status, 200);
    const bundle = (await expRes.json()) as {
      format: string;
      files: Array<{ storedFilename: string; sha256: string; contentBase64: string }>;
    };
    assert.equal(bundle.format, 'zauto-backup-v1');
    assert.equal(bundle.files.length, 4);

    const badBundle = structuredClone(bundle);
    badBundle.files[0].contentBase64 = Buffer.from('corrupt').toString('base64');
    const badRestore = await fetch(`${srv.baseUrl}/api/admin/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify(badBundle),
    });
    assert.equal(badRestore.status, 422);

    // P04: Tamper one accepted evidence file on disk -> passport flags INTEGRITY_MISMATCH, file route returns 409
    const evRecord = snap.evidence.find((e) => e.id === firstFileEv.id)!;
    const evDiskPath = path.join(dataDir, 'evidence', evRecord.storedFilename!);
    const originalBytes = fs.readFileSync(evDiskPath);
    fs.writeFileSync(evDiskPath, Buffer.concat([originalBytes, Buffer.from('TAMPER')]));

    const tamperedPassRes = await fetch(`${srv.baseUrl}/api/jobs/${job.id}/passport`, {
      headers: { Cookie: advCookie },
    });
    assert.equal(tamperedPassRes.status, 200);
    const tamperedPass = (await tamperedPassRes.json()) as typeof passport;
    assert.equal(tamperedPass.summary.missingOrTamperedFileCount, 1);
    assert.equal(tamperedPass.summary.snapshotComplete, false);
    assert.equal(tamperedPass.integrityIssues[0].status, 'INTEGRITY_MISMATCH');
    const tamperedEvItem = tamperedPass.tasks
      .flatMap((t) => t.acceptedEvidence)
      .find((e) => e.id === firstFileEv.id)!;
    assert.equal(tamperedEvItem.fileUrl, null, 'Must not expose broken file URL');

    const tamperedFileRes = await fetch(`${srv.baseUrl}${firstFileEv.fileUrl}`, {
      headers: { Cookie: advCookie },
    });
    assert.equal(tamperedFileRes.status, 409);

    // P04: Delete the file -> passport flags MISSING while preserving delivery record
    fs.unlinkSync(evDiskPath);
    const missingPassRes = await fetch(`${srv.baseUrl}/api/jobs/${job.id}/passport`, {
      headers: { Cookie: advCookie },
    });
    assert.equal(missingPassRes.status, 200);
    const missingPass = (await missingPassRes.json()) as typeof passport;
    assert.equal(missingPass.integrityIssues[0].status, 'MISSING');
    assert.equal(missingPass.isDelivered, true);
    assert.equal(missingPass.delivery.publishedCaseId, expectedPublishedCaseId);

    // P12: Restore valid backup -> verifies all 4 SHA-256 files restored cleanly and persist across server restart
    const restoreRes = await fetch(`${srv.baseUrl}/api/admin/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify(bundle),
    });
    assert.equal(restoreRes.status, 200);
    const restoreBody = (await restoreRes.json()) as { verifiedSha256Files: number };
    assert.equal(restoreBody.verifiedSha256Files, 4);

    await srv.close();
    srv = await startTempServer(dataDir);
    const postRestartCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const postRestartPass = await fetch(`${srv.baseUrl}/api/jobs/${job.id}/passport`, {
      headers: { Cookie: postRestartCookie },
    });
    assert.equal(postRestartPass.status, 200);
    const postJson = (await postRestartPass.json()) as typeof passport;
    assert.equal(postJson.summary.snapshotComplete, true);
    assert.equal(postJson.summary.missingOrTamperedFileCount, 0);

    // Extra double-check on disk SHA-256
    const diskBuf = fs.readFileSync(evDiskPath);
    assert.equal(
      crypto.createHash('sha256').update(diskBuf).digest('hex'),
      evRecord.sha256,
    );
  } finally {
    await srv.close().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
