import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Jimp } from 'jimp';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import {
  generateBlankFormFixturePng,
  MAX_BLANK_FORM_BYTES,
  processBlankFormUpload,
  type BlankFormProcessingOptions,
} from '../src/server/workshopSetupAi.ts';
import type {
  BlankFormImportCapabilities,
  BlankFormImportResult,
  WorkshopSetupSeries,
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

async function startTempServer(
  dataDir: string,
  options?: {
    blankFormProcessingOptions?: BlankFormProcessingOptions;
    seedChennaiManager?: boolean;
  },
) {
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const ctx = await createApiServer({
    dataDir,
    cacheDir,
    demoMode: true,
    ...(options?.blankFormProcessingOptions
      ? { blankFormProcessingOptions: options.blankFormProcessingOptions }
      : {}),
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
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    ctx,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeAllConnections?.();
      }),
  };
}

async function demoLogin(baseUrl: string, username: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  assert.equal(res.status, 200, `demoLogin failed for ${username}`);
  const cookie = res.headers.get('set-cookie');
  assert.ok(cookie, 'Expected auth cookie');
  return cookie.split(';')[0];
}

async function uploadForm(
  baseUrl: string,
  cookie: string,
  buffer: Buffer,
  filename: string,
  contentType = 'image/png',
) {
  const fd = new FormData();
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  fd.append('file', new Blob([ab], { type: contentType }), filename);
  return fetch(`${baseUrl}/api/workshop-setup/import-blank-form`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: fd,
  });
}

test('Phase 6: verified import capabilities disclosure and RBAC enforcement', async () => {
  const dataDir = makeTempDataDir('zauto-p6-caps-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const mgrCookie = await demoLogin(srv.baseUrl, 'mgr.chn');
    const advCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const techCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    // Authorized roles succeed with accurate runtime capability disclosure
    const capRes = await fetch(`${srv.baseUrl}/api/workshop-setup/import-capabilities`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(capRes.status, 200);
    assert.equal(capRes.headers.get('cache-control'), 'no-store');
    const caps = (await capRes.json()) as BlankFormImportCapabilities;
    assert.deepEqual(caps.supportedFormats, ['PNG', 'JPEG']);
    assert.equal(caps.doclingAvailable, false);
    assert.equal(caps.pdfToolsAvailable.pdftoppm, false);
    assert.equal(caps.pdfToolsAvailable.pdftotext, false);
    assert.equal(caps.ocrEngine.structuredRegions, true);
    assert.equal(caps.ocrEngine.handwritingSupport, false);
    assert.equal(caps.maxFileBytes, MAX_BLANK_FORM_BYTES);
    assert.ok(
      caps.unsupportedFormats.some((f) => f.format === 'PDF' && f.supported === false && /pdftoppm/i.test(f.reason)),
    );

    const mgrCapRes = await fetch(`${srv.baseUrl}/api/workshop-setup/import-capabilities`, {
      headers: { Cookie: mgrCookie },
    });
    assert.equal(mgrCapRes.status, 200);

    // Unauthorized roles rejected
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/workshop-setup/import-capabilities`, {
          headers: { Cookie: advCookie },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/workshop-setup/import-capabilities`, {
          headers: { Cookie: techCookie },
        })
      ).status,
      403,
    );

    const fixture = await generateBlankFormFixturePng('ac-blank');
    assert.equal((await uploadForm(srv.baseUrl, advCookie, fixture.buffer, fixture.filename)).status, 403);
    assert.equal((await uploadForm(srv.baseUrl, techCookie, fixture.buffer, fixture.filename)).status, 403);

    // Demo fixture endpoint supports new synthetic kinds and rejects unknown
    const tblRes = await fetch(`${srv.baseUrl}/api/workshop-setup/demo-fixtures/table-checklist`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(tblRes.status, 200);
    assert.equal(tblRes.headers.get('content-type'), 'image/png');
    const badRes = await fetch(`${srv.baseUrl}/api/workshop-setup/demo-fixtures/unknown-kind`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(badRes.status, 404);
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 6: file validation, PDF/encrypted PDF rejection, dimension & traversal guards', async () => {
  const dataDir = makeTempDataDir('zauto-p6-val-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');

    // Normal PDF rejected with 422 matching /PNG or JPEG/i
    const pdfRes = await uploadForm(
      srv.baseUrl,
      adminCookie,
      Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF'),
      'workshop-form.pdf',
      'application/pdf',
    );
    assert.equal(pdfRes.status, 422);
    const pdfBody = (await pdfRes.json()) as { code: string; message: string };
    assert.equal(pdfBody.code, 'PDF_NOT_SUPPORTED');
    assert.match(pdfBody.message, /PNG or JPEG/i);

    // Encrypted PDF rejected safely without parsing
    const encPdfRes = await uploadForm(
      srv.baseUrl,
      adminCookie,
      Buffer.from('%PDF-1.7\n1 0 obj<</Encrypt 2 0 R>>endobj\n%%EOF'),
      'locked.pdf',
      'application/pdf',
    );
    assert.equal(encPdfRes.status, 422);
    const encBody = (await encPdfRes.json()) as { code: string; message: string };
    assert.equal(encBody.code, 'PDF_NOT_SUPPORTED');
    assert.match(encBody.message, /Encrypted/i);
    assert.match(encBody.message, /PNG or JPEG/i);

    // Unsupported extension (.docx)
    const docxRes = await uploadForm(
      srv.baseUrl,
      adminCookie,
      Buffer.from('PK\x03\x04fake-docx'),
      'intake.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    assert.equal(docxRes.status, 422);
    assert.equal(((await docxRes.json()) as { code: string }).code, 'INVALID_FILE_EXTENSION');

    // Disguised non-image (.png with text bytes)
    const fakeRes = await uploadForm(
      srv.baseUrl,
      adminCookie,
      Buffer.from('<html><script>alert(1)</script></html>'),
      'evil.png',
      'image/png',
    );
    assert.equal(fakeRes.status, 422);
    assert.equal(((await fakeRes.json()) as { code: string }).code, 'INVALID_IMAGE_MAGIC');

    // Corrupt PNG with valid header signature only
    const corruptPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);
    const corruptRes = await uploadForm(srv.baseUrl, adminCookie, corruptPng, 'corrupt.png');
    assert.equal(corruptRes.status, 422);
    assert.equal(((await corruptRes.json()) as { code: string }).code, 'CORRUPT_IMAGE');

    // Empty file
    const emptyRes = await uploadForm(srv.baseUrl, adminCookie, Buffer.alloc(0), 'empty.png');
    assert.equal(emptyRes.status, 422);
    assert.equal(((await emptyRes.json()) as { code: string }).code, 'EMPTY_FILE');

    // Oversized file (>5 MiB)
    const bigRes = await uploadForm(
      srv.baseUrl,
      adminCookie,
      Buffer.alloc(MAX_BLANK_FORM_BYTES + 128, 0),
      'too-big.png',
    );
    assert.equal(bigRes.status, 422);
    assert.equal(((await bigRes.json()) as { code: string }).code, 'FILE_TOO_LARGE');

    // Filename path traversal rejected cleanly
    const validFixture = await generateBlankFormFixturePng('blank-white');
    await assert.rejects(
      () => processBlankFormUpload(srv.ctx.config, validFixture.buffer, '../../etc/evil.png'),
      /disallowed characters/i,
    );

    // Oversized dimensions (>12 MP) rejected cleanly before OCR
    const hugeImg = new Jimp({ width: 4000, height: 3200, color: 0xffffffff });
    const hugeBuf = await hugeImg.getBuffer('image/png');
    const hugeRes = await uploadForm(srv.baseUrl, adminCookie, hugeBuf, 'huge-12mp.png');
    assert.equal(hugeRes.status, 422);
    assert.equal(((await hugeRes.json()) as { code: string }).code, 'IMAGE_TOO_MANY_PIXELS');
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 6: synthetic benchmark suite (real Tesseract.js v7 structured OCR + real BGE-small)', async () => {
  const dataDir = makeTempDataDir('zauto-p6-bench-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const dataFilesBefore = fs.readdirSync(dataDir).sort();

    const acPng = await generateBlankFormFixturePng('ac-blank');
    const acJimp = await Jimp.read(acPng.buffer);
    const acJpegBuf = await acJimp.getBuffer('image/jpeg', { quality: 92 });
    const generalPng = await generateBlankFormFixturePng('general-blank');
    const tablePng = await generateBlankFormFixturePng('table-checklist');
    const taskPng = await generateBlankFormFixturePng('task-card');
    const lowContrastPng = await generateBlankFormFixturePng('low-contrast');
    const filledPiiPng = await generateBlankFormFixturePng('filled-pii');
    const blankWhitePng = await generateBlankFormFixturePng('blank-white');

    const cases: Array<{
      id: string;
      buffer: Buffer;
      filename: string;
      contentType: string;
      expectedMinCandidates: number;
      expectedMaxCandidates?: number;
      expectFilledWarning?: boolean;
      expectSections?: string[];
    }> = [
      {
        id: 'ac-blank-png',
        buffer: acPng.buffer,
        filename: acPng.filename,
        contentType: 'image/png',
        expectedMinCandidates: 5,
      },
      {
        id: 'ac-blank-jpeg',
        buffer: acJpegBuf,
        filename: 'synthetic-blank-ac-service-form.jpg',
        contentType: 'image/jpeg',
        expectedMinCandidates: 5,
      },
      {
        id: 'general-blank-png',
        buffer: generalPng.buffer,
        filename: generalPng.filename,
        contentType: 'image/png',
        expectedMinCandidates: 5,
      },
      {
        id: 'table-checklist-png',
        buffer: tablePng.buffer,
        filename: tablePng.filename,
        contentType: 'image/png',
        expectedMinCandidates: 4,
        expectSections: ['INTAKE', 'DIAGNOSIS', 'TASK'],
      },
      {
        id: 'task-card-png',
        buffer: taskPng.buffer,
        filename: taskPng.filename,
        contentType: 'image/png',
        expectedMinCandidates: 3,
      },
      {
        id: 'low-contrast-png',
        buffer: lowContrastPng.buffer,
        filename: lowContrastPng.filename,
        contentType: 'image/png',
        expectedMinCandidates: 3,
      },
      {
        id: 'filled-pii-png',
        buffer: filledPiiPng.buffer,
        filename: filledPiiPng.filename,
        contentType: 'image/png',
        expectedMinCandidates: 3,
        expectFilledWarning: true,
      },
      {
        id: 'blank-white-png',
        buffer: blankWhitePng.buffer,
        filename: blankWhitePng.filename,
        contentType: 'image/png',
        expectedMinCandidates: 0,
        expectedMaxCandidates: 0,
      },
    ];

    const benchRows: Array<Record<string, unknown>> = [];

    for (const c of cases) {
      const res = await uploadForm(srv.baseUrl, adminCookie, c.buffer, c.filename, c.contentType);
      assert.equal(res.status, 200, `${c.id} expected 200`);
      const body = (await res.json()) as BlankFormImportResult;
      assert.equal(body.ocrStatus, 'OK', `${c.id} OCR should succeed`);
      assert.ok(
        body.candidates.length >= c.expectedMinCandidates,
        `${c.id} expected >=${c.expectedMinCandidates} candidates, got ${body.candidates.length}`,
      );
      if (typeof c.expectedMaxCandidates === 'number') {
        assert.ok(
          body.candidates.length <= c.expectedMaxCandidates,
          `${c.id} expected <=${c.expectedMaxCandidates} candidates, got ${body.candidates.length}`,
        );
      }

      if (c.id === 'ac-blank-png' || c.id === 'ac-blank-jpeg') {
        // Structured bounding boxes & normalized coordinates present
        const withRegion = body.candidates.filter((x) => x.sourceRegion !== null && x.sourceRegion !== undefined);
        assert.ok(withRegion.length >= 4, `${c.id} should return structured bounding boxes`);
        for (const cand of withRegion) {
          assert.ok(cand.sourceRegion!.x >= 0 && cand.sourceRegion!.x <= 1);
          assert.ok(cand.sourceRegion!.y >= 0 && cand.sourceRegion!.y <= 1);
          assert.ok(cand.sourceRegion!.width > 0 && cand.sourceRegion!.height > 0);
        }
        // Locked canonical fields must be flagged protectedMatch: true
        const protectedMatches = body.candidates.filter((x) => x.protectedMatch === true);
        assert.ok(protectedMatches.length >= 2, `${c.id} should mark locked canonical matches as protected`);
        // Choice options detected for Filter Condition
        assert.ok(
          body.candidates.some(
            (x) => x.suggestedType === 'SINGLE_CHOICE' && (x.suggestedOptions?.length ?? 0) >= 2,
          ),
          `${c.id} should detect choice options`,
        );
        // Unit detected for AC Vent Temp
        assert.ok(
          body.candidates.some((x) => x.suggestedType === 'NUMBER' && Boolean(x.suggestedUnit)),
          `${c.id} should detect numeric unit`,
        );
      }

      if (c.id === 'table-checklist-png') {
        assert.ok(
          body.candidates.some((x) => x.suggestedSection === 'TASK'),
          'table-checklist should classify Repair Task candidates into TASK section',
        );
        assert.ok(
          body.candidates.some((x) => x.suggestedExtensionPointId?.startsWith('task.')),
          'table-checklist should suggest task.* extension point',
        );
      }

      if (c.id === 'task-card-png') {
        assert.ok(
          body.candidates.some((x) => x.suggestedSection === 'TASK'),
          'task-card should classify items under REPAIR TASK into TASK section',
        );
      }

      if (c.expectFilledWarning) {
        assert.equal(body.potentialFilledDocument, true, `${c.id} must flag filled document`);
        assert.ok(body.filledDocumentWarning, `${c.id} must return filledDocumentWarning`);
        assert.ok(body.candidates.some((x) => Boolean(x.piiWarning)), `${c.id} must flag PII lines`);
      }

      // Verify zero raw OCR text leakage in audit log and zero auto-publish
      const snap = srv.ctx.store.getSnapshot();
      assert.equal(snap.workshopSetupSeries.length, 0);
      assert.equal(snap.workshopSetupVersions.length, 0);
      const scanAudits = snap.auditLogs.filter((a) => a.action === 'WORKSHOP_BLANK_FORM_SCANNED');
      for (const a of scanAudits) {
        assert.doesNotMatch(a.reason, /Ramesh|9876543210|TN01AB1234|AC Vent Temp|Battery Voltage/i);
      }

      benchRows.push({
        id: c.id,
        format: body.sourceKind,
        ocrConfidence: body.ocrConfidence,
        semanticStatus: body.semanticStatus,
        candidates: body.candidates.length,
        withBbox: body.candidates.filter((x) => Boolean(x.sourceRegion)).length,
        exactMatches: body.candidates.filter((x) => x.matchMethod === 'EXACT_ALIAS').length,
        bgeMatches: body.candidates.filter((x) => x.matchMethod === 'BGE_SEMANTIC').length,
        protectedMatches: body.candidates.filter((x) => x.protectedMatch).length,
        sections: [...new Set(body.candidates.map((x) => x.suggestedSection))],
        potentialFilled: Boolean(body.potentialFilledDocument),
        processingTimeMs: body.processingTimeMs,
        rssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
      });
    }

    // Zero transient files left behind in data/
    const dataFilesAfter = fs.readdirSync(dataDir).sort();
    assert.deepEqual(dataFilesAfter, dataFilesBefore);

    console.log('PHASE6_SYNTHETIC_BENCHMARK=' + JSON.stringify(benchRows));
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 6: OCR failure, timeout, BGE failure, duplicates, XSS, and draft-only integration', async () => {
  const dataDir = makeTempDataDir('zauto-p6-fallback-');
  const fixture = await generateBlankFormFixturePng('blank-white');

  // 1) OCR failure fallback
  const srvOcrFail = await startTempServer(dataDir, {
    blankFormProcessingOptions: {
      ocrFn: async () => {
        throw new Error('Simulated Tesseract crash');
      },
    },
  });
  try {
    const adminCookie = await demoLogin(srvOcrFail.baseUrl, 'admin.demo');
    const res = await uploadForm(srvOcrFail.baseUrl, adminCookie, fixture.buffer, 'fail.png');
    assert.equal(res.status, 200);
    const body = (await res.json()) as BlankFormImportResult;
    assert.equal(body.ocrStatus, 'FAILED');
    assert.equal(body.ocrConfidence, null);
    assert.equal(body.candidates.length, 0);
    assert.match(body.ocrError ?? '', /Simulated Tesseract crash/);
  } finally {
    await srvOcrFail.close();
  }

  // 2) OCR timeout guard
  const srvTimeout = await startTempServer(dataDir, {
    blankFormProcessingOptions: {
      ocrTimeoutMs: 60,
      ocrFn: async () => new Promise(() => undefined),
    },
  });
  try {
    const adminCookie = await demoLogin(srvTimeout.baseUrl, 'admin.demo');
    const res = await uploadForm(srvTimeout.baseUrl, adminCookie, fixture.buffer, 'slow.png');
    assert.equal(res.status, 200);
    const body = (await res.json()) as BlankFormImportResult;
    assert.equal(body.ocrStatus, 'FAILED');
    assert.match(body.ocrError ?? '', /timed out/i);
  } finally {
    await srvTimeout.close();
  }

  // 3) BGE failure + duplicates + XSS + PII + draft save + invalid PHOTO_ATTACHMENT section guard
  const srvBgeFail = await startTempServer(dataDir, {
    seedChennaiManager: true,
    blankFormProcessingOptions: {
      ocrFn: async () => ({
        text: [
          'Vehicle Reg. No.:',
          'Blower Speed:',
          'Blower Speed:',
          'Customer Phone: 9876543210',
          'Notes: <script>alert(1)</script>',
        ].join('\n'),
        confidence: 88.5,
      }),
      embedTextFn: async () => {
        throw new Error('Offline BGE model');
      },
    },
  });
  try {
    const adminCookie = await demoLogin(srvBgeFail.baseUrl, 'admin.demo');
    const mgrCookie = await demoLogin(srvBgeFail.baseUrl, 'mgr.chn');
    const res = await uploadForm(srvBgeFail.baseUrl, adminCookie, fixture.buffer, 'mixed.png');
    assert.equal(res.status, 200);
    const body = (await res.json()) as BlankFormImportResult;
    assert.equal(body.semanticStatus, 'UNAVAILABLE');
    assert.equal(body.candidates.find((c) => c.suggestedLabel === 'Blower Speed')?.topMatches.length, 0);
    assert.equal(body.candidates.find((c) => c.suggestedLabel === 'Vehicle Reg. No.')?.protectedMatch, true);
    assert.equal(body.candidates.find((c) => c.duplicateWarning)?.suggestedAction, 'IGNORE');
    assert.equal(body.candidates.find((c) => c.unsafeContentWarning)?.suggestedAction, 'IGNORE');
    assert.equal(body.candidates.find((c) => c.unsafeContentWarning)?.reviewStatus, 'UNSAFE_EXCLUDED');
    assert.equal(body.potentialFilledDocument, true);

    // Cross-branch scope blocked when saving draft as Chennai manager for Coimbatore
    const crossRes = await fetch(`${srvBgeFail.baseUrl}/api/workshop-setup/series`, {
      method: 'POST',
      headers: { Cookie: mgrCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Cross Branch Draft',
        scopeType: 'BRANCH',
        branchId: 'coimbatore',
        serviceType: 'AC_SYSTEM_REPAIR',
        cloneFromEffective: false,
        fields: [],
        checklistItems: [],
        servicePresets: [],
      }),
    });
    assert.equal(crossRes.status, 403);

    // Save reviewed imported fields as unpublished draft ONLY
    const draftRes = await fetch(`${srvBgeFail.baseUrl}/api/workshop-setup/series`, {
      method: 'POST',
      headers: { Cookie: mgrCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Imported AC Draft',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        cloneFromEffective: false,
        fields: [
          {
            id: 'blower_speed',
            label: 'Blower Speed',
            section: 'DIAGNOSIS',
            extensionPointId: 'job.diagnosis_form',
            type: 'SHORT_TEXT',
            requiredAtIntake: false,
            required: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
            mappedCoreFieldId: null,
          },
          {
            id: 'drain_hose_check',
            label: 'Drain Hose Check',
            section: 'TASK',
            extensionPointId: 'task.diagnostic_fields',
            type: 'YES_NO_NOT_CHECKED',
            requiredAtIntake: false,
            required: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 1,
            active: true,
            mappedCoreFieldId: null,
          },
        ],
        checklistItems: [],
        servicePresets: [],
        importProvenance: {
          method: 'OCR_TESSERACT_EXACT_ONLY',
          sourceKind: 'PNG',
          importedAt: body.processedAt,
          importedBy: 'USR-MGR-CHN-TEST',
          semanticStatus: 'UNAVAILABLE',
          candidateCount: body.candidates.length,
          acceptedNewCount: 2,
          mappedCoreCount: 1,
          ignoredCount: 2,
          ocrConfidence: 88.5,
          processingTimeMs: body.processingTimeMs ?? 10,
          manuallyAddedCount: 1,
          reordered: true,
          rejectedCount: 2,
          disclaimer: 'Human reviewed draft only.',
        },
      }),
    });
    assert.equal(draftRes.status, 201);
    const created = (await draftRes.json()) as { series: WorkshopSetupSeries };
    assert.equal(created.series.activePublishedVersionId, null, 'Import must NEVER auto-publish');
    assert.equal(created.series.draft?.importProvenance?.reordered, true);
    assert.equal(created.series.draft?.importProvenance?.manuallyAddedCount, 1);

    // Unsupported PHOTO_ATTACHMENT in DIAGNOSIS rejected cleanly
    const badPhotoRes = await fetch(`${srvBgeFail.baseUrl}/api/workshop-setup/series`, {
      method: 'POST',
      headers: { Cookie: mgrCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad Photo Section',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        cloneFromEffective: false,
        fields: [
          {
            id: 'diag_photo',
            label: 'Diagnosis Photo',
            section: 'DIAGNOSIS',
            extensionPointId: 'job.diagnosis_form',
            type: 'PHOTO_ATTACHMENT',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      }),
    });
    assert.equal(badPhotoRes.status, 422);
  } finally {
    await srvBgeFail.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 6: pre-Phase-6 backup preservation compatibility & Phase 5 checkpoint safeguard', async () => {
  const backupDir = preferLocalBackupOrNull(findLatestBackupDir('data-backup-pre-phase6-'));
  const dataDir = makeTempDataDir('zauto-p6-backup-');
  if (backupDir) {
    copyDirRecursive(backupDir, dataDir);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p6-syn-' });
    copyDirRecursive(syn.dataDir, dataDir);
  }
  const srv = await startTempServer(dataDir);
  try {
    const snap = srv.ctx.store.getSnapshot();
    const job = snap.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(job, 'JOB-2026-0001 must remain intact');
    assert.equal(job.stage, 'DELIVERED');
    const chennaiDraft = snap.workshopSetupSeries.find((s) => s.name === 'Chennai Main AC Setup');
    assert.ok(chennaiDraft, 'Unpublished Chennai Main AC Setup draft must remain intact');
    assert.equal(chennaiDraft.activePublishedVersionId, null);
    assert.ok(chennaiDraft.draft);

    // Ensure Phase 6 capabilities & blank-form scan leave backup copy's jobs/drafts untouched
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const acPng = await generateBlankFormFixturePng('ac-blank');
    const scanRes = await uploadForm(srv.baseUrl, adminCookie, acPng.buffer, acPng.filename);
    assert.equal(scanRes.status, 200);
    const snapAfter = srv.ctx.store.getSnapshot();
    assert.equal(snapAfter.jobs.length, snap.jobs.length);
    assert.equal(snapAfter.workshopSetupSeries.length, snap.workshopSetupSeries.length);
    assert.equal(snapAfter.workshopSetupVersions.length, snap.workshopSetupVersions.length);

    // Verify JobDetailView repeated-package safeguard exists in source (preventing duplicate row append)
    const jdvSource = fs.readFileSync(path.resolve('src/client/components/JobDetailView.tsx'), 'utf8');
    assert.match(jdvSource, /Package already applied/);
    assert.match(jdvSource, /disabled=\{alreadyApplied\}/);
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});
