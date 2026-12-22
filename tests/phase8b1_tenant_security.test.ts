import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Jimp } from 'jimp';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import { resolveAppConfig } from '../src/server/config.ts';
import { hashPassword } from '../src/server/seed.ts';
import {
  assertProductionDemoModeGuard,
  findQcIndependenceConflicts,
  nextCompanyAmendmentNumber,
  nextCompanyInvoiceNumber,
  nextCompanyJobDisplayNumber,
  nextCompanyReportNumber,
  resolveTenantSafeMediaPath,
} from '../src/server/tenantSecurity.ts';
import {
  BGE_EXPECTED_DIMENSIONS,
  buildRepairCaseEmbeddingInput,
  computeComplaintTextHash,
  EMBEDDING_STRATEGY_VERSION,
} from '../src/server/knowledge.ts';
import { BGE_MODEL_ID } from '../src/server/probes.ts';
import { getDefaultReportTemplateContent } from '../src/server/reportDesigner.ts';
import type {
  RepairCase,
  RepairPassportResponse,
  ReportDesignerOverviewResponse,
} from '../src/shared/types.ts';
import type { StoreState } from '../src/server/schema.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

async function makeSmallPngBuffer(hexColor = 0x1e3a8aff): Promise<Buffer> {
  const img = new Jimp({ width: 32, height: 32, color: hexColor });
  return img.getBuffer('image/png');
}

async function listen(app: Parameters<typeof http.createServer>[1]) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function login(baseUrl: string, username: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = (await res.json()) as { sessionToken?: string; message?: string };
  assert.equal(res.status, 200, `Login failed for ${username}: ${JSON.stringify(body)}`);
  assert.ok(body.sessionToken);
  return body.sessionToken;
}

async function apiJson(
  baseUrl: string,
  token: string,
  method: string,
  route: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(extraHeaders ?? {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

function makeUnitVec(seed: number, dims = 384): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[seed % dims] = 1;
  return vec;
}

test('Phase 8B.1: two-company isolation, forged context rejection, platform admin gating, AI isolation, and numbering', async () => {
  const root = makeTempDir('zauto-p8b1-');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const cacheDir = path.resolve(process.cwd(), '.cache');

  const pw = 'TestPass#8B1!';
  const ctx = await createApiServer({
    dataDir,
    cacheDir,
    demoMode: true,
    computeEmbedding: async () => makeUnitVec(7),
  });
  const srv = await listen(ctx.app);

  try {
    const now = new Date().toISOString();
    const alphaBranch = 'alpha-main';
    const betaBranch = 'beta-main';
    const alphaSecondBranch = 'alpha-east';

    await ctx.store.mutate((draft) => {
      draft.branches.push(
        {
          id: alphaBranch,
          name: 'Alpha Main Workshop',
          tenantId: 'company-alpha',
          demo: false,
        },
        {
          id: alphaSecondBranch,
          name: 'Alpha East Workshop',
          tenantId: 'company-alpha',
          demo: false,
        },
        {
          id: betaBranch,
          name: 'Beta Main Workshop',
          tenantId: 'company-beta',
          demo: false,
        },
      );

      const addUser = (
        id: string,
        username: string,
        role: StoreState['users'][number]['role'],
        tenantId: string,
        allowedBranchIds: string[],
        opts?: { platformAdmin?: boolean; demo?: boolean },
      ) => {
        const { hash, salt } = hashPassword(pw);
        draft.users.push({
          id,
          username,
          displayName: username,
          role,
          tenantId,
          allowedBranchIds,
          passwordHash: hash,
          salt,
          active: true,
          demo: opts?.demo ?? false,
          ...(opts?.platformAdmin !== undefined ? { platformAdmin: opts.platformAdmin } : {}),
          membershipVersion: 1,
        });
      };

      addUser('u-alpha-admin', 'alpha.admin', 'ADMIN', 'company-alpha', [alphaBranch, alphaSecondBranch], { platformAdmin: false });
      addUser('u-alpha-nondemo-admin', 'alpha.nondemo', 'ADMIN', 'company-alpha', [alphaBranch]);
      addUser('u-alpha-mgr', 'alpha.mgr', 'MANAGER', 'company-alpha', [alphaBranch]);
      addUser('u-alpha-adv', 'alpha.adv', 'ADVISOR', 'company-alpha', [alphaBranch]);
      addUser('u-alpha-tech', 'alpha.tech', 'TECHNICIAN', 'company-alpha', [alphaBranch]);
      addUser('u-alpha-qc', 'alpha.qc', 'QC', 'company-alpha', [alphaBranch]);

      addUser('u-beta-admin', 'beta.admin', 'ADMIN', 'company-beta', [betaBranch], { platformAdmin: false });
      addUser('u-beta-mgr', 'beta.mgr', 'MANAGER', 'company-beta', [betaBranch]);
      addUser('u-beta-adv', 'beta.adv', 'ADVISOR', 'company-beta', [betaBranch]);
      addUser('u-beta-tech', 'beta.tech', 'TECHNICIAN', 'company-beta', [betaBranch]);
      addUser('u-beta-qc', 'beta.qc', 'QC', 'company-beta', [betaBranch]);

      const defaultBranchId = draft.branches.find((b) => b.tenantId === 'tenant-demo')?.id ?? draft.branches[0].id;
      addUser('u-plat-admin', 'platform.ops', 'ADMIN', 'tenant-demo', [defaultBranchId], { platformAdmin: true });

      draft.inventory.push(
        {
          sku: 'ALP-FLT-01',
          description: 'Alpha Oil Filter',
          availableQty: 10,
          reservedQty: 0,
          branchId: alphaBranch,
          tenantId: 'company-alpha',
          demo: false,
        },
        {
          sku: 'BET-FLT-01',
          description: 'Beta Oil Filter',
          availableQty: 10,
          reservedQty: 0,
          branchId: betaBranch,
          tenantId: 'company-beta',
          demo: false,
        },
      );

      // Seed identical private repair cases across companies
      const sharedVec = makeUnitVec(7);
      const makeCase = (
        id: string,
        tenantId: string,
        branchId: string,
        complaint: string,
        rootCause: string,
        scope: 'TENANT_PRIVATE' | 'PLATFORM_SEED',
      ): RepairCase => {
        const base: RepairCase = {
          id,
          source: 'PHASE8B1_TEST',
          synthetic: true,
          provenance: 'SYNTHETIC_SEED',
          branchId,
          tenantId,
          knowledgeScope: scope,
          vehicle: { make: 'Hyundai', model: 'i20', year: 2022, engineVariant: '1.2 Kappa', fuel: 'PETROL' },
          complaint,
          dtc: ['P0128'],
          symptomTags: ['ac', 'warm-air'],
          testsPerformed: ['Coolant temp sensor check'],
          rootCause,
          repairSummary: rootCause,
          qualityStatus: 'VERIFIED_CLOSED',
          repeatComplaint: false,
          completedAt: now,
          sourceJobId: null,
          eligibleForRetrieval: true,
          embeddingMetadata: null,
          indexStatus: 'INDEXED',
        };
        const inputText = buildRepairCaseEmbeddingInput(base);
        base.embeddingMetadata = {
          modelId: BGE_MODEL_ID,
          dimensions: BGE_EXPECTED_DIMENSIONS,
          textHash: computeComplaintTextHash(inputText),
          strategyVersion: EMBEDDING_STRATEGY_VERSION,
          vector: sharedVec,
          computedAt: now,
        };
        return base;
      };

      draft.repairCases.push(
        makeCase('rc-alpha-priv', 'company-alpha', alphaBranch, 'AC warm air in idle traffic', 'ALPHA_PRIVATE_COMPRESSOR_RELAY', 'TENANT_PRIVATE'),
        makeCase('rc-beta-priv', 'company-beta', betaBranch, 'AC warm air in idle traffic', 'BETA_SECRET_EVAPORATOR_LEAK', 'TENANT_PRIVATE'),
      );
    });

    const alphaAdmin = await login(srv.baseUrl, 'alpha.admin', pw);
    const alphaNonDemoAdmin = await login(srv.baseUrl, 'alpha.nondemo', pw);
    const alphaMgr = await login(srv.baseUrl, 'alpha.mgr', pw);
    const alphaAdv = await login(srv.baseUrl, 'alpha.adv', pw);
    const alphaTech = await login(srv.baseUrl, 'alpha.tech', pw);
    const betaAdmin = await login(srv.baseUrl, 'beta.admin', pw);
    const betaAdv = await login(srv.baseUrl, 'beta.adv', pw);
    const platAdmin = await login(srv.baseUrl, 'platform.ops', pw);

    // 1. Forged tenant headers / query / body rejected with 403 FORBIDDEN_TENANT_MISMATCH
    for (const [label, res] of [
      ['header X-Company-Id', await apiJson(srv.baseUrl, alphaAdmin, 'GET', '/api/customers', undefined, { 'X-Company-Id': 'company-beta' })],
      ['header X-Tenant-Id', await apiJson(srv.baseUrl, alphaAdmin, 'GET', '/api/customers', undefined, { 'X-Tenant-Id': 'company-beta' })],
      ['query companyId', await apiJson(srv.baseUrl, alphaAdmin, 'GET', '/api/customers?companyId=company-beta')],
      ['query tenantId', await apiJson(srv.baseUrl, alphaAdmin, 'GET', '/api/customers?tenantId=company-beta')],
      ['body companyId', await apiJson(srv.baseUrl, alphaAdmin, 'POST', '/api/customers', { name: 'Spoof', contact: '9999999999', branchId: alphaBranch, companyId: 'company-beta' })],
      ['body tenantId', await apiJson(srv.baseUrl, alphaAdmin, 'POST', '/api/customers', { name: 'Spoof', contact: '9999999999', branchId: alphaBranch, tenantId: 'company-beta' })],
    ] as const) {
      assert.equal(res.status, 403, `Expected 403 for forged ${label}, got ${res.status}`);
      assert.equal(res.json.code, 'FORBIDDEN_TENANT_MISMATCH');
    }

    // 2. Platform admin separation on global backup/seed/restore routes
    for (const [label, tok] of [
      ['company ADMIN (platformAdmin: false)', alphaAdmin],
      ['non-demo ADMIN (no flag)', alphaNonDemoAdmin],
      ['company MANAGER', alphaMgr],
    ] as const) {
      const s1 = await apiJson(srv.baseUrl, tok, 'GET', '/api/admin/backup/status');
      const s2 = await apiJson(srv.baseUrl, tok, 'GET', '/api/admin/backup/export');
      const s3 = await apiJson(srv.baseUrl, tok, 'POST', '/api/admin/backup/restore', {});
      const s4 = await apiJson(srv.baseUrl, tok, 'POST', '/api/admin/seed-import', {});
      for (const res of [s1, s2, s3, s4]) {
        assert.equal(res.status, 403, `${label} must be denied global admin route, got ${res.status}`);
      }
    }
    const platStatus = await apiJson(srv.baseUrl, platAdmin, 'GET', '/api/admin/backup/status');
    assert.equal(platStatus.status, 200);
    const platExport = await apiJson(srv.baseUrl, platAdmin, 'GET', '/api/admin/backup/export');
    assert.equal(platExport.status, 200);

    // 3. Create customers, vehicles (same registration allowed independently per company!), bookings, and jobs
    const cAlpha = await apiJson(srv.baseUrl, alphaAdv, 'POST', '/api/customers', {
      name: 'Alpha Customer',
      contact: '9800000001',
      branchId: alphaBranch,
    });
    assert.equal(cAlpha.status, 201);
    const alphaCustomerId = (cAlpha.json.customer as { id: string }).id;

    const cBeta = await apiJson(srv.baseUrl, betaAdv, 'POST', '/api/customers', {
      name: 'Beta Customer',
      contact: '9800000002',
      branchId: betaBranch,
    });
    assert.equal(cBeta.status, 201);
    const betaCustomerId = (cBeta.json.customer as { id: string }).id;

    const vAlpha = await apiJson(srv.baseUrl, alphaAdv, 'POST', '/api/vehicles', {
      customerId: alphaCustomerId,
      branchId: alphaBranch,
      registration: 'TN99AB1234',
      make: 'Hyundai',
      model: 'i20',
      year: 2022,
      engineVariant: '1.2 Kappa',
      fuel: 'PETROL',
    });
    assert.equal(vAlpha.status, 201);
    const alphaVehicleId = (vAlpha.json.vehicle as { id: string }).id;

    // Duplicate within SAME company must be 409
    const vAlphaDup = await apiJson(srv.baseUrl, alphaAdv, 'POST', '/api/vehicles', {
      customerId: alphaCustomerId,
      branchId: alphaBranch,
      registration: 'TN99AB1234',
      make: 'Hyundai',
      model: 'i20',
      year: 2022,
      engineVariant: '1.2 Kappa',
      fuel: 'PETROL',
    });
    assert.equal(vAlphaDup.status, 409);

    // Same registration in DIFFERENT company must succeed
    const vBeta = await apiJson(srv.baseUrl, betaAdv, 'POST', '/api/vehicles', {
      customerId: betaCustomerId,
      branchId: betaBranch,
      registration: 'TN99AB1234',
      make: 'Hyundai',
      model: 'i20',
      year: 2022,
      engineVariant: '1.2 Kappa',
      fuel: 'PETROL',
    });
    assert.equal(vBeta.status, 201);
    const betaVehicleId = (vBeta.json.vehicle as { id: string }).id;

    // Create bookings + inspect + job cards in both companies
    const createJobFor = async (tok: string, custId: string, vehId: string, branchId: string) => {
      const bRes = await apiJson(srv.baseUrl, tok, 'POST', '/api/bookings', {
        customerId: custId,
        vehicleId: vehId,
        branchId,
        serviceType: 'AC_SYSTEM_REPAIR',
        complaint: 'AC warm air in idle traffic',
        walkIn: true,
      });
      assert.equal(bRes.status, 201, JSON.stringify(bRes.json));
      const bookingId = (bRes.json.booking as { id: string }).id;
      assert.equal((await apiJson(srv.baseUrl, tok, 'POST', `/api/bookings/${bookingId}/check-in`)).status, 200);
      assert.equal(
        (
          await apiJson(srv.baseUrl, tok, 'POST', `/api/bookings/${bookingId}/inspect`, {
            odometerKm: 25000,
            fuelLevel: 'HALF',
            notes: 'Initial AC inspection completed',
          })
        ).status,
        200,
      );
      const jRes = await apiJson(srv.baseUrl, tok, 'POST', `/api/bookings/${bookingId}/job-card`);
      assert.equal(jRes.status, 201);
      return { bookingId, job: jRes.json.job as { id: string; displayNumber: string; revision: number } };
    };

    const alphaFlow = await createJobFor(alphaAdv, alphaCustomerId, alphaVehicleId, alphaBranch);
    const betaFlow = await createJobFor(betaAdv, betaCustomerId, betaVehicleId, betaBranch);

    // Company-scoped job numbering starts independently per company
    assert.ok(alphaFlow.job.displayNumber.endsWith('-0001'), `Alpha job should be 0001, got ${alphaFlow.job.displayNumber}`);
    assert.ok(betaFlow.job.displayNumber.endsWith('-0001'), `Beta job should be 0001, got ${betaFlow.job.displayNumber}`);

    // 4. Cross-company direct ID access denied (404 / 403)
    assert.equal((await apiJson(srv.baseUrl, alphaAdmin, 'PATCH', `/api/customers/${betaCustomerId}`, { name: 'Hack' })).status, 404);
    assert.equal((await apiJson(srv.baseUrl, alphaAdmin, 'GET', `/api/vehicles/${betaVehicleId}/history`)).status, 404);
    assert.equal((await apiJson(srv.baseUrl, alphaAdmin, 'GET', `/api/jobs/${betaFlow.job.id}`)).status, 404);
    assert.equal((await apiJson(srv.baseUrl, alphaAdmin, 'GET', `/api/jobs/${betaFlow.job.id}/passport`)).status, 404);
    assert.equal((await apiJson(srv.baseUrl, alphaAdmin, 'GET', `/api/repair-cases/rc-beta-priv`)).status, 403);
    assert.equal((await apiJson(srv.baseUrl, alphaAdmin, 'GET', `/api/inventory?branchId=${betaBranch}`)).status, 403);
    assert.equal((await apiJson(srv.baseUrl, alphaAdmin, 'GET', `/api/repair-cases?branchId=${betaBranch}`)).status, 403);
    // Same-company unauthorized branch rejected with 403 FORBIDDEN_BRANCH
    assert.equal((await apiJson(srv.baseUrl, alphaMgr, 'GET', `/api/inventory?branchId=${alphaSecondBranch}`)).status, 403);
    assert.equal((await apiJson(srv.baseUrl, alphaMgr, 'GET', `/api/repair-cases?branchId=${alphaSecondBranch}`)).status, 403);

    // Listings strictly isolated
    const alphaInv = await apiJson(srv.baseUrl, alphaAdmin, 'GET', '/api/inventory');
    assert.equal((alphaInv.json.items as Array<{ sku: string }>).length, 1);
    assert.equal((alphaInv.json.items as Array<{ sku: string }>)[0].sku, 'ALP-FLT-01');

    const alphaJobs = await apiJson(srv.baseUrl, alphaAdmin, 'GET', '/api/jobs');
    assert.equal((alphaJobs.json.jobs as Array<{ id: string }>).length, 1);
    assert.equal((alphaJobs.json.jobs as Array<{ id: string }>)[0].id, alphaFlow.job.id);

    // 5. Semantic repair retrieval MUST NOT leak Beta private case into Alpha
    const alphaSim = await apiJson(srv.baseUrl, alphaAdv, 'POST', `/api/jobs/${alphaFlow.job.id}/similar-cases`, {
      threshold: 0.1,
      maxResults: 3,
    });
    assert.equal(alphaSim.status, 200, JSON.stringify(alphaSim.json));
    const simMatches = (alphaSim.json.matches ?? alphaSim.json.cases ?? []) as Array<{ caseId?: string; id?: string; rootCause?: string }>;
    assert.ok(
      simMatches.every((m) => (m.caseId ?? m.id) !== 'rc-beta-priv' && m.rootCause !== 'BETA_SECRET_EVAPORATOR_LEAK'),
      `Beta private case leaked into Alpha similar-cases: ${JSON.stringify(simMatches)}`,
    );

    // 6. TENANT-scoped branding logo leak fix + report template isolation
    const pngBuf = await makeSmallPngBuffer();
    const formData = new FormData();
    formData.append('scopeType', 'TENANT');
    formData.append('file', new Blob([new Uint8Array(pngBuf)], { type: 'image/png' }), 'alpha-logo.png');
    const logoUploadRes = await fetch(`${srv.baseUrl}/api/workshop-setup/branding/assets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alphaAdmin}` },
      body: formData,
    });
    assert.equal(logoUploadRes.status, 201);
    const logoUploadJson = (await logoUploadRes.json()) as { asset: { id: string } };
    const alphaLogoId = logoUploadJson.asset.id;

    // Alpha can read its TENANT logo; Beta gets 404
    const alphaLogoRead = await fetch(`${srv.baseUrl}/api/workshop-setup/branding/assets/${alphaLogoId}`, {
      headers: { Authorization: `Bearer ${alphaAdmin}` },
    });
    assert.equal(alphaLogoRead.status, 200);
    const betaLogoRead = await fetch(`${srv.baseUrl}/api/workshop-setup/branding/assets/${alphaLogoId}`, {
      headers: { Authorization: `Bearer ${betaAdmin}` },
    });
    assert.equal(betaLogoRead.status, 404, 'Cross-company TENANT branding logo read must be 404');

    // Report designer overview hides Alpha TENANT logo from Beta
    const betaOverview = (await apiJson(srv.baseUrl, betaAdmin, 'GET', '/api/workshop-setup/report-designer')).json as unknown as ReportDesignerOverviewResponse;
    assert.ok(betaOverview.brandingAssets.every((a) => a.id !== alphaLogoId));

    // Beta cannot reference Alpha logo when creating branding series
    const betaBadBrand = await apiJson(srv.baseUrl, betaAdmin, 'POST', '/api/workshop-setup/branding', {
      name: 'Beta Steal Logo',
      scopeType: 'TENANT',
      displayWorkshopName: 'Beta Motors',
      logoAssetId: alphaLogoId,
      primaryColor: '#0F172A',
      secondaryColor: '#3B82F6',
      typographyPreset: 'INTER',
      layoutPreset: 'EXECUTIVE_A4',
    });
    assert.equal(betaBadBrand.status, 422);

    // Alpha creates report template; Beta cannot read/edit it
    const tplDefault = getDefaultReportTemplateContent();
    const alphaTpl = await apiJson(srv.baseUrl, alphaAdmin, 'POST', '/api/workshop-setup/report-templates', {
      name: 'Alpha Private Template',
      scopeType: 'TENANT',
      ...tplDefault,
    });
    assert.equal(alphaTpl.status, 201);
    const alphaTplId = (alphaTpl.json as { id: string }).id;
    const betaTplEdit = await apiJson(srv.baseUrl, betaAdmin, 'PUT', `/api/workshop-setup/report-templates/${alphaTplId}/draft`, {
      expectedDraftRevision: 1,
      name: 'Hijack',
      scopeType: 'TENANT',
      ...tplDefault,
    });
    assert.equal(betaTplEdit.status, 404);

    // 7. Workshop setup & dropdown master isolation
    const alphaMaster = await apiJson(srv.baseUrl, alphaAdmin, 'POST', '/api/workshop-setup/masters', {
      name: 'Alpha Fluids',
      scopeType: 'TENANT',
      items: [{ id: 'dot4', label: 'DOT 4 Alpha', active: true, sortOrder: 0 }],
    });
    assert.equal(alphaMaster.status, 201);
    const alphaMasterId = (alphaMaster.json.series as { id: string }).id;
    const betaMasters = await apiJson(srv.baseUrl, betaAdmin, 'GET', '/api/workshop-setup/masters');
    assert.ok((betaMasters.json.dropdownMasterSeries as Array<{ id: string }>).every((m) => m.id !== alphaMasterId));

    const alphaSetup = await apiJson(srv.baseUrl, alphaAdmin, 'POST', '/api/workshop-setup/series', {
      name: 'Alpha Intake Config',
      scopeType: 'TENANT',
      serviceType: 'ALL',
    });
    assert.equal(alphaSetup.status, 201);
    const alphaSetupId = (alphaSetup.json.series as { id: string }).id;
    const betaSetupList = await apiJson(srv.baseUrl, betaAdmin, 'GET', '/api/workshop-setup');
    assert.ok((betaSetupList.json.series as Array<{ id: string }>).every((s) => s.id !== alphaSetupId));
    assert.equal((await apiJson(srv.baseUrl, betaAdmin, 'POST', `/api/workshop-setup/series/${alphaSetupId}/archive`)).status, 404);

    // 8. Cannot assign Beta technician to Alpha job
    const estRes = await apiJson(srv.baseUrl, alphaAdv, 'POST', `/api/jobs/${alphaFlow.job.id}/estimate`, {
      expectedRevision: alphaFlow.job.revision,
      diagnosis: 'Compressor relay fault',
      dtc: ['P0128'],
      items: [
        {
          repairType: 'AC_SYSTEM_REPAIR',
          description: 'Replace relay',
          labourPaise: 50000,
          noPartsRequired: true,
        },
      ],
    });
    assert.equal(estRes.status, 200, JSON.stringify(estRes.json));
    const appRes = await apiJson(srv.baseUrl, alphaAdv, 'POST', `/api/jobs/${alphaFlow.job.id}/approve`, {
      expectedRevision: (estRes.json.job as { revision: number }).revision,
      decision: 'APPROVED',
      customerName: 'Alpha Owner',
      note: 'Approved over phone',
    });
    assert.equal(appRes.status, 200, JSON.stringify(appRes.json));
    const crossAssign = await apiJson(srv.baseUrl, alphaAdv, 'POST', `/api/jobs/${alphaFlow.job.id}/assign`, {
      expectedRevision: (appRes.json.job as { revision: number }).revision,
      assignedTechnicianId: 'u-beta-tech',
      bay: 'Bay 1',
    });
    assert.equal(crossAssign.status, 403);

    // 9. Valid assignment records assignmentHistory
    const goodAssign = await apiJson(srv.baseUrl, alphaAdv, 'POST', `/api/jobs/${alphaFlow.job.id}/assign`, {
      expectedRevision: (appRes.json.job as { revision: number }).revision,
      assignedTechnicianId: 'u-alpha-tech',
      bay: 'Bay 1',
    });
    assert.equal(goodAssign.status, 200, JSON.stringify(goodAssign.json));
    const assignedJob = goodAssign.json.job as { assignmentHistory?: Array<{ technicianId: string }> };
    assert.equal(assignedJob.assignmentHistory?.[0]?.technicianId, 'u-alpha-tech');

    // 10. QC independence checks (assignmentHistory, task.completedBy, workLogs.actorId, non-QC evidence uploader)
    const snapNow = ctx.store.getSnapshot();
    const realJob = snapNow.jobs.find((j) => j.id === alphaFlow.job.id)!;
    // Current assignee blocked
    assert.ok(findQcIndependenceConflicts(snapNow, realJob, 'u-alpha-tech').some((c) => c.code === 'ASSIGNED_TECHNICIAN'));
    // Reassigned job still blocks prior tech via assignmentHistory
    const reassignedJob = { ...realJob, assignedTechnicianId: 'u-alpha-other-tech' };
    assert.ok(findQcIndependenceConflicts(snapNow, reassignedJob, 'u-alpha-tech').some((c) => c.code === 'PRIOR_ASSIGNED_TECHNICIAN'));
    // Task completer blocked
    const fakeState: StoreState = structuredClone(snapNow);
    fakeState.tasks.push({
      id: 't-qc-check',
      jobId: reassignedJob.id,
      repairType: 'AC_SYSTEM_REPAIR',
      description: 'AC relay replacement',
      requiredPartSku: [],
      requiredParts: [],
      status: 'COMPLETED',
      actualWork: 'Replaced relay',
      completedAt: now,
      completedBy: 'u-task-doer',
      templateVersion: 1,
      approvedEstimateVersion: 1,
    });
    const jobWithTask = { ...reassignedJob, taskIds: ['t-qc-check'] };
    assert.ok(findQcIndependenceConflicts(fakeState, jobWithTask, 'u-task-doer').some((c) => c.code === 'TASK_COMPLETED_BY'));
    // Repair work-log actor blocked
    fakeState.workLogs.push({
      id: 'wl-1',
      jobId: reassignedJob.id,
      branchId: alphaBranch,
      taskId: 't-qc-check',
      actorId: 'u-worklog-actor',
      actorRole: 'TECHNICIAN',
      actorName: 'Tech Worklog',
      action: 'TASK_UPDATED',
      note: 'Adjusted relay',
      timestamp: now,
    } as StoreState['workLogs'][number]);
    assert.ok(findQcIndependenceConflicts(fakeState, jobWithTask, 'u-worklog-actor').some((c) => c.code === 'REPAIR_WORK_LOG_ACTOR'));
    // Non-QC evidence uploader blocked
    fakeState.evidence.push({
      id: 'ev-1',
      requirementId: 'req-1',
      jobId: reassignedJob.id,
      taskId: 't-qc-check',
      estimateVersion: 1,
      requirementType: 'BEFORE_PHOTO',
      version: 1,
      storedFilename: null,
      originalFilename: null,
      sha256: null,
      detectedMime: null,
      uploadedAt: now,
      uploadedBy: 'u-ev-uploader',
    } as StoreState['evidence'][number]);
    assert.ok(findQcIndependenceConflicts(fakeState, jobWithTask, 'u-ev-uploader').some((c) => c.code === 'NON_QC_EVIDENCE_UPLOADER'));
    // Independent QC passes
    assert.deepEqual(findQcIndependenceConflicts(fakeState, jobWithTask, 'u-alpha-qc'), []);

    // 11. Session revocation & membershipVersion bump invalidate active sessions
    await ctx.sessions.revokeAllSessionsForUser('u-alpha-tech');
    assert.equal((await apiJson(srv.baseUrl, alphaTech, 'GET', '/api/auth/me')).status, 401);

    await ctx.store.mutate((draft) => {
      const u = draft.users.find((item) => item.id === 'u-alpha-adv')!;
      u.membershipVersion = (u.membershipVersion ?? 1) + 1;
    });
    assert.equal((await apiJson(srv.baseUrl, alphaAdv, 'GET', '/api/auth/me')).status, 401);

    // 12. Company-scoped numbering unit checks across JOB, INV, RPT, AMD
    const seqState = structuredClone(ctx.store.getSnapshot());
    assert.equal(nextCompanyJobDisplayNumber(seqState, 'company-gamma', '2026'), 'JOB-2026-0001');
    assert.equal(nextCompanyJobDisplayNumber(seqState, 'company-gamma', '2026'), 'JOB-2026-0002');
    assert.equal(nextCompanyJobDisplayNumber(seqState, 'company-delta', '2026'), 'JOB-2026-0001');
    assert.equal(nextCompanyInvoiceNumber(seqState, 'company-gamma', '2026'), 'INV-2026-0001');
    assert.equal(nextCompanyInvoiceNumber(seqState, 'company-delta', '2026'), 'INV-2026-0001');
    assert.equal(nextCompanyReportNumber(seqState, 'company-gamma', '2026'), 'RPT-2026-0001');
    assert.equal(nextCompanyReportNumber(seqState, 'company-delta', '2026'), 'RPT-2026-0001');
    assert.equal(nextCompanyAmendmentNumber(seqState, 'company-gamma', '2026'), 'AMD-2026-0001');
    assert.equal(nextCompanyAmendmentNumber(seqState, 'company-delta', '2026'), 'AMD-2026-0001');
  } finally {
    await srv.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Phase 8B.1: production DEMO_MODE guard and tenant-safe media path resolution', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevAllow = process.env.ALLOW_DEMO_IN_PROD;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ALLOW_DEMO_IN_PROD;
    assert.throws(
      () =>
        assertProductionDemoModeGuard(
          resolveAppConfig({
            dataDir: '/tmp',
            cacheDir: '/tmp/c',
            port: 3000,
            demoMode: true,
            demoUserPassword: 'x',
          }),
        ),
      /DEMO_MODE/i,
    );
    assert.doesNotThrow(() =>
      assertProductionDemoModeGuard(
        resolveAppConfig({
          dataDir: '/tmp',
          cacheDir: '/tmp/c',
          port: 3000,
          demoMode: false,
          demoUserPassword: 'x',
        }),
      ),
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevAllow === undefined) delete process.env.ALLOW_DEMO_IN_PROD;
    else process.env.ALLOW_DEMO_IN_PROD = prevAllow;
  }

  const baseDir = path.join(os.tmpdir(), 'zauto-media-test-' + crypto.randomUUID());
  try {
    assert.ok(resolveTenantSafeMediaPath(baseDir, 'company-alpha', 'company-alpha/file.png').endsWith(path.join('company-alpha', 'file.png')));
    assert.throws(() => resolveTenantSafeMediaPath(baseDir, 'company-alpha', '../secret.json'));
    assert.throws(() => resolveTenantSafeMediaPath(baseDir, 'company-alpha', 'company-beta/file.png'));
    assert.ok(resolveTenantSafeMediaPath(baseDir, 'tenant-demo', 'legacy-flat.png', { allowLegacyFlat: true }).endsWith('legacy-flat.png'));
    assert.throws(() => resolveTenantSafeMediaPath(baseDir, 'company-alpha', 'legacy-flat.png', { allowLegacyFlat: false }));
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('Phase 8B.1: disposable live-copy preserves JOB-2026-0001 and legacy passport metadata honestly', async () => {
  const liveDataDir = preferLocalBackupOrNull(path.resolve(process.cwd(), 'data'));

  const root = makeTempDir('zauto-p8b1-livecopy-');
  const copyDataDir = path.join(root, 'data');
  if (liveDataDir && fs.existsSync(path.join(liveDataDir, 'state.json'))) {
    copyDirRecursive(liveDataDir, copyDataDir);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p8b1-syn-' });
    copyDirRecursive(syn.dataDir, copyDataDir);
  }

  const ctx = await createApiServer({
    dataDir: copyDataDir,
    cacheDir: path.resolve(process.cwd(), '.cache'),
    demoMode: true,
  });
  const srv = await listen(ctx.app);

  try {
    const adminTok = await login(srv.baseUrl, 'admin.demo', process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026');
    const jobsRes = await apiJson(srv.baseUrl, adminTok, 'GET', '/api/jobs');
    assert.equal(jobsRes.status, 200);
    const job0001 = (jobsRes.json.jobs as Array<{ id: string; displayNumber: string; stage: string }>).find(
      (j) => j.displayNumber === 'JOB-2026-0001',
    );
    assert.ok(job0001, 'JOB-2026-0001 must exist');
    assert.equal(job0001.stage, 'DELIVERED');

    const passportRes = await apiJson(srv.baseUrl, adminTok, 'GET', `/api/jobs/${job0001.id}/passport`);
    assert.equal(passportRes.status, 200);
    const passport = passportRes.json as unknown as RepairPassportResponse;
    assert.equal(passport.reportMeta?.issuanceMode, 'LEGACY_RECONSTRUCTED');
    assert.equal(passport.displayNumber, 'JOB-2026-0001');
  } finally {
    await srv.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
