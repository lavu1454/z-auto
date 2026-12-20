import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { resolveAppConfig } from '../src/server/config.ts';
import {
  BGE_MODEL_ID,
  runBgeProbe,
  runJimpAndZxingProbe,
  runTesseractProbe,
} from '../src/server/probes.ts';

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

test('T02 & T03 & T04: Persistent store survive restart, idempotent seed, auth/RBAC/branch guards, and corruption protection', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-phase1-data-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const demoPassword = process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026';

  try {
    // --- Boot 1 ---
    const srv1 = await startTestHttpServer(tmpDataDir, cacheDir);

    // Health check (unauthenticated)
    const healthRes = await fetch(`${srv1.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      status: string;
      store: { ready: boolean; evidenceDirReady: boolean; backupExists: boolean; revision: number };
      counts: { repairCases: number; repairCasesEligible: number; evidenceTemplates: number; inventoryItems: number };
    };
    assert.equal(health.status, 'ok');
    assert.equal(health.store.ready, true);
    assert.equal(health.store.evidenceDirReady, true);
    assert.equal(health.store.backupExists, true);
    assert.equal(health.counts.repairCases, 76);
    assert.equal(health.counts.repairCasesEligible, 68);
    assert.equal(health.counts.evidenceTemplates, 8);
    assert.equal(health.counts.inventoryItems, 10);

    // T04: Unauthenticated request rejected with 401
    const unauthDash = await fetch(`${srv1.baseUrl}/api/dashboard`);
    assert.equal(unauthDash.status, 401);

    // T04: Invalid credentials rejected with 401
    const badLogin = await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'advisor.chn', password: 'WrongPassword!' }),
    });
    assert.equal(badLogin.status, 401);

    // T04: Valid login for branch-restricted ADVISOR (forged role in body ignored)
    const advisorLogin = await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'advisor.chn', password: demoPassword, role: 'ADMIN' }),
    });
    assert.equal(advisorLogin.status, 200);
    const advisorCookie = extractCookie(advisorLogin);
    const advisorLoginBody = (await advisorLogin.json()) as {
      user: { role: string; allowedBranchIds: string[] };
    };
    assert.equal(advisorLoginBody.user.role, 'ADVISOR');
    assert.deepEqual(advisorLoginBody.user.allowedBranchIds, ['chennai']);

    // T04: Non-admin blocked from admin endpoint -> 403
    const forbiddenSeed = await fetch(`${srv1.baseUrl}/api/admin/seed-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: advisorCookie },
      body: JSON.stringify({}),
    });
    assert.equal(forbiddenSeed.status, 403);

    // T04: Branch guard blocks cross-branch query -> 403
    const forbiddenBranch = await fetch(`${srv1.baseUrl}/api/dashboard?branchId=coimbatore`, {
      headers: { Cookie: advisorCookie },
    });
    assert.equal(forbiddenBranch.status, 403);

    // T04: CSRF Sec-Fetch-Site cross-site rejected -> 403
    const csrfBlocked = await fetch(`${srv1.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: advisorCookie, 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(csrfBlocked.status, 403);

    // Login as ADMIN for idempotent seed & custom record test
    const adminLogin = await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin.demo', password: demoPassword }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = extractCookie(adminLogin);

    // T03: Run seed import again + verify no duplicates and custom record preservation
    const customCaseId = `CUSTOM-TEST-${Date.now()}`;
    await srv1.ctx.store.mutate((draft) => {
      draft.repairCases.push({
        id: customCaseId,
        source: 'WORKSHOP_JOB',
        synthetic: true,
        provenance: 'Phase 1 persistence test record',
        branchId: 'chennai',
        tenantId: 'tenant-demo',
        vehicle: {
          make: 'Hyundai',
          model: 'i20',
          year: 2020,
          engineVariant: '1.2L Petrol',
          fuel: 'Petrol',
        },
        complaint: 'Phase 1 persistence verification case',
        dtc: [],
        symptomTags: ['test'],
        testsPerformed: ['Persistence check'],
        rootCause: 'Verified atomic write',
        repairSummary: 'Persisted across restart',
        qualityStatus: 'QC_PASSED',
        repeatComplaint: false,
        completedAt: new Date().toISOString(),
        sourceJobId: 'JOB-PERSIST-001',
        eligibleForRetrieval: true,
        embeddingMetadata: null,
        indexStatus: 'PENDING',
      });
    });

    const seedRes1 = await fetch(`${srv1.baseUrl}/api/admin/seed-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({}),
    });
    assert.equal(seedRes1.status, 200);
    const seedBody1 = (await seedRes1.json()) as {
      summary: { addedCases: number; skippedCases: number; totalCases: number };
    };
    assert.equal(seedBody1.summary.addedCases, 0);
    assert.equal(seedBody1.summary.skippedCases, 76);
    assert.equal(seedBody1.summary.totalCases, 77);

    // Capture audit log ID before shutdown
    const auditBeforeRes = await fetch(`${srv1.baseUrl}/api/audit`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(auditBeforeRes.status, 200);
    const auditBefore = (await auditBeforeRes.json()) as { logs: Array<{ id: string }> };
    assert.ok(auditBefore.logs.length >= 3);
    const latestAuditId = auditBefore.logs[0].id;

    await srv1.close();

    // --- Boot 2: Restart with SAME DATA_DIR ---
    const srv2 = await startTestHttpServer(tmpDataDir, cacheDir);

    // Verify session and custom record & audit ID survived restart without reset
    const meAfterRestart = await fetch(`${srv2.baseUrl}/api/auth/me`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(meAfterRestart.status, 200);

    const auditAfterRes = await fetch(`${srv2.baseUrl}/api/audit`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(auditAfterRes.status, 200);
    const auditAfter = (await auditAfterRes.json()) as { logs: Array<{ id: string }> };
    assert.ok(
      auditAfter.logs.some((l) => l.id === latestAuditId),
      'Audit log UUID must survive restart',
    );
    assert.ok(
      srv2.ctx.store.getSnapshot().repairCases.some((c) => c.id === customCaseId),
      'Custom repair case record must survive restart without seed overwrite',
    );

    await srv2.close();

    // --- Boot 3: Corruption detection (must fail visibly, not reset) ---
    await fsp.writeFile(path.join(tmpDataDir, 'state.json'), '{ corrupted json', 'utf8');
    const srv3 = await startTestHttpServer(tmpDataDir, cacheDir);
    const corruptHealth = await fetch(`${srv3.baseUrl}/api/health`);
    assert.equal(corruptHealth.status, 503);
    const corruptBody = (await corruptHealth.json()) as {
      status: string;
      store: { corrupted: boolean; backupExists: boolean };
    };
    assert.equal(corruptBody.status, 'degraded');
    assert.equal(corruptBody.store.corrupted, true);
    assert.equal(corruptBody.store.backupExists, true);
    await srv3.close();
  } finally {
    await fsp.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('T05: Real BGE-small embedding inference produces 384 finite normalized distinct vectors', async () => {
  const config = resolveAppConfig();
  const result = await runBgeProbe(config.transformersCacheDir);
  assert.equal(result.ok, true, `BGE probe failed: ${result.error}`);
  assert.equal(result.modelId, BGE_MODEL_ID);
  assert.equal(result.dimensions, 384);
  assert.equal(result.allFinite, true);
  assert.ok(Math.abs(result.norm - 1) < 1e-3);
  assert.ok(fs.existsSync(config.transformersCacheDir));
});

test('T06: Real Jimp image decode, ZXing QR decode, and Tesseract OCR extraction', async () => {
  const config = resolveAppConfig();
  const { jimpDecode, zxingDecode } = await runJimpAndZxingProbe();
  assert.equal(jimpDecode.ok, true, `Jimp failed: ${jimpDecode.error}`);
  assert.equal(jimpDecode.width, 320);
  assert.equal(jimpDecode.height, 320);

  assert.equal(zxingDecode.ok, true, `ZXing failed: ${zxingDecode.error}`);
  assert.equal(zxingDecode.decodedText, 'DEMO-FILTER-I20-A');
  assert.equal(zxingDecode.matched, true);

  const ocr = await runTesseractProbe(config.tesseractCacheDir);
  assert.equal(ocr.ok, true, `Tesseract OCR failed: ${ocr.error}`);
  assert.ok(ocr.confidence >= 70, `Expected OCR confidence >= 70, got ${ocr.confidence}`);
  assert.equal(ocr.matchedFields, true);
});
