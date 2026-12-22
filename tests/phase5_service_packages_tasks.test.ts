import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import type {
  JobDetailResponse,
  JobRequirementSnapshot,
  WorkshopConfigurationManifest,
  WorkshopExtensionPointContract,
  WorkshopServicePackage,
  WorkshopSetupEffectiveResponse,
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
  options?: { seedChennaiManager?: boolean },
) {
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const ctx = await createApiServer({ dataDir, cacheDir, demoMode: true });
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
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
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
  assert.equal(res.status, 200, `Login failed for ${username}`);
  const sc = res.headers.get('set-cookie');
  assert.ok(sc, 'Expected session cookie');
  return sc.split(';')[0];
}

async function apiJson<T = Record<string, any>>(
  baseUrl: string,
  cookie: string | null,
  method: string,
  urlPath: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; headers: Headers; data: T }> {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : null) as T;
  return { status: res.status, headers: res.headers, data };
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
  expectedRevision?: number,
) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), filename);
  form.append('syntheticFixture', 'true');
  if (typeof expectedRevision === 'number') {
    form.append('expectedRevision', String(expectedRevision));
  }
  const res = await fetch(
    `${baseUrl}/api/jobs/${encodeURIComponent(jobId)}/requirements/${encodeURIComponent(requirementId)}/evidence`,
    {
      method: 'POST',
      headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest' },
      body: form,
    },
  );
  const text = await res.text();
  return {
    status: res.status,
    data: text ? JSON.parse(text) : null,
  };
}

test('Phase 5 Scenario 1: Extension Registry 11/11 operational, PHOTO_ATTACHMENT blocked on TASK, reserved keys & TENANT boundary checks', async () => {
  const dataDir = makeTempDataDir('zauto-p5-ext-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const mgrChnCookie = await demoLogin(srv.baseUrl, 'mgr.chn');

    // 1. All 11 extension points are OPERATIONAL; 0 RESERVED_FUTURE
    const epRes = await apiJson<{
      extensionPoints: WorkshopExtensionPointContract[];
    }>(srv.baseUrl, adminCookie, 'GET', '/api/workshop-setup/extension-points');
    assert.equal(epRes.status, 200);
    assert.equal(epRes.data.extensionPoints.length, 11);
    assert.equal(
      epRes.data.extensionPoints.filter((e) => e.availabilityStatus === 'RESERVED_FUTURE').length,
      0,
    );
    const taskDiagEp = epRes.data.extensionPoints.find((e) => e.extensionPointId === 'task.diagnostic_fields');
    const taskChkEp = epRes.data.extensionPoints.find((e) => e.extensionPointId === 'task.repair_checklist');
    assert.equal(taskDiagEp?.availabilityStatus, 'OPERATIONAL');
    assert.equal(taskChkEp?.availabilityStatus, 'OPERATIONAL');

    // 2. PHOTO_ATTACHMENT rejected on TASK section
    const badPhotoTask = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Invalid Task Photo Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      cloneFromEffective: false,
      fields: [
        {
          id: 'bad_task_photo',
          label: 'Illegal Task Photo',
          section: 'TASK',
          type: 'PHOTO_ATTACHMENT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
      ],
    });
    assert.equal(badPhotoTask.status, 422);

    // 3. TENANT setup referencing branch-only SKU or branchId inside servicePackage rejected with SCOPE_BOUNDARY_VIOLATION
    const tenantWithBranchSku = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Tenant Bad SKU Pkg',
      scopeType: 'TENANT',
      serviceType: 'AC_SYSTEM_REPAIR',
      cloneFromEffective: false,
      servicePackages: [
        {
          id: 'tenant_bad_sku_pkg',
          name: 'Bad Tenant Pkg',
          active: true,
          serviceType: 'AC_SYSTEM_REPAIR',
          repairTypes: ['AC_SYSTEM_REPAIR'],
          intakeFieldIds: [],
          diagnosisFieldIds: [],
          taskFieldIds: [],
          checklistItemIds: [],
          taskChecklistItemIds: [],
          estimatePresetItems: [
            {
              repairType: 'AC_SYSTEM_REPAIR',
              description: 'Flush',
              noPartsRequired: false,
              defaultParts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1 }],
            },
          ],
          additionalEvidenceRules: [],
        },
      ],
    });
    assert.equal(tenantWithBranchSku.status, 422);
    assert.equal(tenantWithBranchSku.data.code, 'SCOPE_BOUNDARY_VIOLATION');

    const tenantWithBranchIdPkg = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Tenant Bad Branch Pkg',
      scopeType: 'TENANT',
      serviceType: 'AC_SYSTEM_REPAIR',
      cloneFromEffective: false,
      servicePackages: [
        {
          id: 'tenant_bad_branch_pkg',
          name: 'Bad Branch Ref Pkg',
          active: true,
          branchId: 'chennai',
          serviceType: 'AC_SYSTEM_REPAIR',
          repairTypes: ['AC_SYSTEM_REPAIR'],
          intakeFieldIds: [],
          diagnosisFieldIds: [],
          taskFieldIds: [],
          checklistItemIds: [],
          taskChecklistItemIds: [],
          estimatePresetItems: [],
          additionalEvidenceRules: [],
        },
      ],
    });
    assert.equal(tenantWithBranchIdPkg.status, 422);
    assert.equal(tenantWithBranchIdPkg.data.code, 'SCOPE_BOUNDARY_VIOLATION');

    // 4. Reserved requirement keys blocked on additionalEvidenceRules
    for (const reservedKey of ['MATERIAL_ISSUE', 'PART_CODE', 'QC_SUPERVISOR']) {
      const badRule = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
        name: `Bad Key ${reservedKey}`,
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        cloneFromEffective: false,
        additionalEvidenceRules: [
          {
            id: `rule_${reservedKey.toLowerCase()}`,
            repairType: 'AC_SYSTEM_REPAIR',
            requirementKey: reservedKey,
            type: 'IMAGE_QUALITY',
            label: 'Duplicate Core Key',
            required: true,
            active: true,
          },
        ],
      });
      assert.equal(badRule.status, 422, `Expected reserved key ${reservedKey} to be rejected`);
    }
  } finally {
    await srv.close();
  }
});

test('Phase 5 Scenario 2 & 3: Service Packages, Vehicle Filter, Inheritance, Task Checkpoints, Estimate Pinning & Successor Manifests', async () => {
  const dataDir = makeTempDataDir('zauto-p5-pkg-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const mgrChnCookie = await demoLogin(srv.baseUrl, 'mgr.chn');
    const advChnCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const partsChnCookie = await demoLogin(srv.baseUrl, 'parts.chn');
    const techChnCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    // Resolve Chennai tech user ID
    const meTech = await apiJson<{ user: { id: string } }>(srv.baseUrl, techChnCookie, 'GET', '/api/auth/me');
    assert.equal(meTech.status, 200);
    const techChnId = meTech.data.user.id;

    // 1. Admin creates & publishes a Dropdown Master for Task Diagnostic Field
    const masterRes = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/masters', {
      name: 'Compressor Leak Zones',
      scopeType: 'TENANT',
      items: [
        { id: 'shaft_seal', label: 'Compressor Shaft Seal', active: true, sortOrder: 0 },
        { id: 'hose_o_ring', label: 'Discharge Hose O-Ring', active: true, sortOrder: 1 },
      ],
    });
    assert.equal(masterRes.status, 201);
    const masterId = masterRes.data.series.id;
    const masterPub = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${masterId}/publish`,
      { expectedDraftRevision: masterRes.data.series.draftRevision },
    );
    assert.equal(masterPub.status, 201);

    // 2. Admin creates & publishes TENANT (Company) Setup with mandatory additional evidence rule & tenant package
    const tenantSetup = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Company AC Standards',
      scopeType: 'TENANT',
      serviceType: 'AC_SYSTEM_REPAIR',
      cloneFromEffective: false,
      additionalEvidenceRules: [
        {
          id: 'rule_company_thermal',
          repairType: 'AC_SYSTEM_REPAIR',
          requirementKey: 'COMPANY_VENT_THERMAL_PHOTO',
          type: 'IMAGE_QUALITY',
          label: 'Company Mandatory AC Vent Thermal Photo',
          required: true,
          customerDisplayAllowed: false,
          active: true,
        },
      ],
      servicePackages: [
        {
          id: 'pkg_company_ac_care',
          name: 'Company Standard AC Check',
          active: true,
          serviceType: 'AC_SYSTEM_REPAIR',
          repairTypes: ['AC_SYSTEM_REPAIR'],
          intakeFieldIds: [],
          diagnosisFieldIds: [],
          taskFieldIds: [],
          checklistItemIds: [],
          taskChecklistItemIds: [],
          estimatePresetItems: [
            {
              repairType: 'AC_SYSTEM_REPAIR',
              description: 'Company AC Pressure & Leak Check',
              defaultLabourPaise: 95000,
              estimatedDurationMinutes: 45,
              noPartsRequired: true,
            },
          ],
          additionalEvidenceRules: [],
          customerReportEligible: false,
        },
      ],
    });
    assert.equal(tenantSetup.status, 201, JSON.stringify(tenantSetup.data));
    const tenantPub = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${tenantSetup.data.series.id}/publish`,
      {
        expectedDraftRevision: tenantSetup.data.series.draftRevision,
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(tenantPub.status, 201);

    // 3. Branch Manager creates & publishes BRANCH Setup (Chennai AC) with REPLACE mode:
    // Verify company mandatory rule + company package are still preserved!
    // Include:
    // - Task diagnostic field 1 (BEFORE_TASK_COMPLETE, MASTER_DATA, internal privacy false)
    // - Task diagnostic field 2 (PRE_QC_SUBMIT_AND_RELEASE_GATE, SHORT_TEXT, customerDisplayAllowed: true)
    // - Task checklist item (section: 'TASK', requiredAtIntake: true)
    // - Vehicle-filtered Service Package for Hyundai Creta DIESEL 2020-2026 with OIL_FILTER_REPLACEMENT preset SKU + additional REPORT_OCR rule
    const branchSetup = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Chennai AC & Creta Specialist Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      mergeMode: 'REPLACE',
      cloneFromEffective: false,
      fields: [
        {
          id: 'task_leak_zone',
          label: 'Verified Leak Zone (Internal)',
          section: 'TASK',
          type: 'SINGLE_CHOICE',
          choiceSource: 'MASTER_DATA',
          masterId,
          applicableRepairTypes: ['AC_SYSTEM_REPAIR'],
          requiredAtIntake: false,
          required: true,
          validationCheckpoint: 'BEFORE_TASK_COMPLETE',
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'task_vent_temp_c',
          label: 'Post-Repair Vent Temperature (C)',
          section: 'TASK',
          type: 'NUMBER',
          applicableRepairTypes: ['AC_SYSTEM_REPAIR'],
          requiredAtIntake: false,
          required: true,
          validationCheckpoint: 'PRE_QC_SUBMIT_AND_RELEASE_GATE',
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 1,
          active: true,
        },
      ],
      checklistItems: [
        {
          id: 'chk_task_vacuum_hold',
          label: '15-minute AC vacuum hold check passed',
          section: 'TASK',
          applicableRepairTypes: ['AC_SYSTEM_REPAIR'],
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 0,
          active: true,
        },
      ],
      servicePackages: [
        {
          id: 'pkg_creta_diesel_ac',
          name: 'Creta Diesel AC Overhaul & Filter Bundle',
          active: true,
          branchId: 'chennai',
          serviceType: 'AC_SYSTEM_REPAIR',
          vehicleFilter: {
            makes: ['Hyundai'],
            models: ['Creta'],
            fuelTypes: ['DIESEL'],
            yearFrom: 2020,
            yearTo: 2026,
          },
          repairTypes: ['AC_SYSTEM_REPAIR', 'OIL_FILTER_REPLACEMENT'],
          intakeFieldIds: [],
          diagnosisFieldIds: [],
          taskFieldIds: ['task_leak_zone', 'task_vent_temp_c'],
          checklistItemIds: [],
          taskChecklistItemIds: ['chk_task_vacuum_hold'],
          estimatePresetItems: [
            {
              repairType: 'AC_SYSTEM_REPAIR',
              description: 'Creta AC Compressor Overhaul & Flush',
              defaultLabourPaise: 185000,
              estimatedDurationMinutes: 90,
              noPartsRequired: true,
            },
            {
              repairType: 'OIL_FILTER_REPLACEMENT',
              description: 'Creta Diesel Filter Replacement',
              defaultLabourPaise: 45000,
              estimatedDurationMinutes: 30,
              noPartsRequired: false,
              defaultParts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1, unitPricePaise: 45000 }],
            },
          ],
          additionalEvidenceRules: [
            {
              id: 'rule_pkg_ac_log',
              repairType: 'AC_SYSTEM_REPAIR',
              requirementKey: 'PKG_AC_MANIFOLD_REPORT',
              type: 'REPORT_OCR',
              label: 'Creta AC Manifold Diagnostic Report',
              required: true,
              customerDisplayAllowed: true,
              active: true,
            },
          ],
          customerReportEligible: true,
        },
      ],
    });
    assert.equal(branchSetup.status, 201, JSON.stringify(branchSetup.data));
    const branchPub = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'POST',
      `/api/workshop-setup/series/${branchSetup.data.series.id}/publish`,
      {
        expectedDraftRevision: branchSetup.data.series.draftRevision,
        confirmFutureBookingsOnly: true,
        confirmInheritanceChange: true,
      },
    );
    assert.equal(branchPub.status, 201, JSON.stringify(branchPub.data));

    // Check effective snapshot preserves mandatory company evidence rule even with REPLACE!
    const effReplaceRes = await apiJson<WorkshopSetupEffectiveResponse>(
      srv.baseUrl,
      advChnCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(effReplaceRes.status, 200);
    assert.ok(
      effReplaceRes.data.effective.additionalEvidenceRules?.some(
        (r: { requirementKey: string }) => r.requirementKey === 'COMPANY_VENT_THERMAL_PHOTO',
      ),
      'Company mandatory additional evidence rule must be preserved under branch REPLACE inheritance',
    );

    // Now save a draft switching branch setup to EXTEND & publish v2 so company packages are composed alongside branch packages
    const v1Content = branchPub.data.version;
    const extendDraft = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'PATCH',
      `/api/workshop-setup/series/${branchSetup.data.series.id}/draft`,
      {
        expectedDraftRevision: branchPub.data.series.draftRevision,
        name: v1Content.name,
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: v1Content.fields,
        checklistItems: v1Content.checklistItems,
        servicePresets: v1Content.servicePresets,
        servicePackages: v1Content.servicePackages ?? [],
        additionalEvidenceRules: v1Content.additionalEvidenceRules ?? [],
      },
    );
    assert.equal(extendDraft.status, 200, JSON.stringify(extendDraft.data));

    const extendPub = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'POST',
      `/api/workshop-setup/series/${branchSetup.data.series.id}/publish`,
      {
        expectedDraftRevision: extendDraft.data.series.draftRevision,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
        confirmInheritanceChange: true,
      },
    );
    assert.equal(extendPub.status, 201, JSON.stringify(extendPub.data));

    const effRes = await apiJson<WorkshopSetupEffectiveResponse>(
      srv.baseUrl,
      advChnCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(effRes.status, 200);
    assert.ok(
      effRes.data.effective.additionalEvidenceRules?.some(
        (r: { requirementKey: string }) => r.requirementKey === 'COMPANY_VENT_THERMAL_PHOTO',
      ),
      'Company mandatory additional evidence rule must be preserved under EXTEND',
    );
    assert.ok(
      effRes.data.effective.servicePackages?.some((p: WorkshopServicePackage) => p.id === 'pkg_company_ac_care'),
      'Company service package must be inherited under EXTEND alongside branch service package',
    );
    assert.ok(
      effRes.data.effective.servicePackages?.some((p: WorkshopServicePackage) => p.id === 'pkg_creta_diesel_ac'),
    );

    // 4. Create two customers/vehicles: 2023 Hyundai Creta DIESEL (matches) & 2021 Maruti Swift PETROL (no Creta pkg)
    const custRes = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/customers', {
      branchId: 'chennai',
      name: 'Phase 5 Package Customer',
      contact: '9876500555',
    });
    assert.equal(custRes.status, 201);
    const customerId = custRes.data.customer.id;

    const cretaRes = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/vehicles', {
      branchId: 'chennai',
      customerId,
      registration: 'TN09P5001',
      make: 'Hyundai',
      model: 'Creta',
      year: 2023,
      engineVariant: '1.5L CRDi',
      fuel: 'DIESEL',
    });
    assert.equal(cretaRes.status, 201);

    const swiftRes = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/vehicles', {
      branchId: 'chennai',
      customerId,
      registration: 'TN09P5002',
      make: 'Maruti',
      model: 'Swift',
      year: 2021,
      engineVariant: '1.2L K12',
      fuel: 'PETROL',
    });
    assert.equal(swiftRes.status, 201);

    // Booking for Swift -> inspect succeeds WITHOUT submitting any TASK checklist item (strict isolation!)
    const bSwift = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId: swiftRes.data.vehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'AC mild noise',
      walkIn: true,
    });
    assert.equal(bSwift.status, 201);
    await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${bSwift.data.booking.id}/check-in`, {});
    const inspectSwift = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${bSwift.data.booking.id}/inspect`, {
      odometerKm: 28000,
      fuelLevel: 'Half',
      notes: 'Clean exterior',
      expectedSetupVersionId: bSwift.data.booking.setupVersionId,
    });
    assert.equal(inspectSwift.status, 200, 'Booking intake must not be blocked by section TASK fields/checklist');
    const jcSwift = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${bSwift.data.booking.id}/job-card`, {});
    assert.equal(jcSwift.status, 201);
    const swiftJobDetail = await apiJson<JobDetailResponse>(srv.baseUrl, advChnCookie, 'GET', `/api/jobs/${jcSwift.data.job.id}`);
    assert.equal(swiftJobDetail.status, 200);
    assert.ok(
      !swiftJobDetail.data.applicableServicePackages?.some((p) => p.id === 'pkg_creta_diesel_ac'),
      'Creta DIESEL package must NOT match Maruti Swift PETROL',
    );

    // Booking for Creta -> inspect succeeds WITHOUT TASK checklist; job card shows Creta package!
    const bCreta = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId: cretaRes.data.vehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'AC blowing warm air on highway',
      walkIn: true,
    });
    assert.equal(bCreta.status, 201);
    await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${bCreta.data.booking.id}/check-in`, {});
    const inspectCreta = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${bCreta.data.booking.id}/inspect`, {
      odometerKm: 41200,
      fuelLevel: 'Three-Quarter',
      notes: 'Creta intake OK',
      expectedSetupVersionId: bCreta.data.booking.setupVersionId,
    });
    assert.equal(inspectCreta.status, 200);
    const jcCreta = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${bCreta.data.booking.id}/job-card`, {});
    assert.equal(jcCreta.status, 201);
    let cretaJob = await apiJson<JobDetailResponse>(srv.baseUrl, advChnCookie, 'GET', `/api/jobs/${jcCreta.data.job.id}`);
    assert.equal(cretaJob.status, 200);
    assert.ok(
      cretaJob.data.applicableServicePackages?.some((p) => p.id === 'pkg_creta_diesel_ac'),
      'Creta DIESEL package must match 2023 Hyundai Creta DIESEL',
    );
    const initialManifestId = cretaJob.data.job.configManifestId!;
    const initialManifestBefore = srv.ctx.store
      .getSnapshot()
      .configManifests?.find((m) => m.manifestId === initialManifestId);
    assert.ok(initialManifestBefore, 'Expected initial manifest from job-card creation');
    const initialManifestJsonBefore = JSON.stringify(initialManifestBefore);

    // 5. Submit Estimate with appliedPackageIds: ['pkg_creta_diesel_ac'] & approve
    const estRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      advChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/estimate`,
      {
        expectedRevision: cretaJob.data.job.revision,
        diagnosis: 'AC compressor seal seepage & overdue diesel filter',
        notes: 'Applied Creta Diesel AC Overhaul & Filter Bundle',
        appliedPackageIds: ['pkg_creta_diesel_ac'],
        items: [
          {
            repairType: 'AC_SYSTEM_REPAIR',
            description: 'Creta AC Compressor Overhaul & Flush',
            labourPaise: 185000,
            noPartsRequired: true,
            parts: [],
          },
          {
            repairType: 'OIL_FILTER_REPLACEMENT',
            description: 'Creta Diesel Filter Replacement',
            labourPaise: 45000,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1, unitPricePaise: 45000 }],
          },
        ],
      },
    );
    assert.equal(estRes.status, 200, JSON.stringify(estRes.data));
    assert.deepEqual(estRes.data.job.estimate?.appliedPackageIds, ['pkg_creta_diesel_ac']);

    const apprRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      advChnCookie,
      'POST',
      `/api/jobs/${estRes.data.job.id}/approve`,
      {
        expectedRevision: estRes.data.job.revision,
        decision: 'APPROVED',
        customerName: 'Phase 5 Package Customer',
        note: 'Approved Creta bundle',
      },
    );
    assert.equal(apprRes.status, 200, JSON.stringify(apprRes.data));
    cretaJob = apprRes;

    // Verify immutable successor manifest appended without mutating prior manifest!
    const snapAfterApprove = srv.ctx.store.getSnapshot();
    const successorManifestId = cretaJob.data.job.configManifestId!;
    assert.notEqual(successorManifestId, initialManifestId);
    assert.deepEqual(cretaJob.data.job.manifestHistoryIds, [initialManifestId, successorManifestId]);

    const priorManifestAfter = snapAfterApprove.configManifests?.find(
      (m) => m.manifestId === initialManifestId,
    );
    assert.equal(
      JSON.stringify(priorManifestAfter),
      initialManifestJsonBefore,
      'Prior immutable manifest must NEVER be mutated in place',
    );
    const successorManifest = snapAfterApprove.configManifests?.find(
      (m) => m.manifestId === successorManifestId,
    ) as WorkshopConfigurationManifest | undefined;
    assert.ok(successorManifest);
    assert.equal(successorManifest.previousManifestId, initialManifestId);
    assert.equal(successorManifest.extensionPoints['task.evidence_policy'].taskPolicies.length, 2);

    // Verify taskConfigSnapshot & taskConfigRef on AC_SYSTEM_REPAIR task
    const acTask = cretaJob.data.tasks.find((t) => t.repairType === 'AC_SYSTEM_REPAIR')!;
    const oilTask = cretaJob.data.tasks.find((t) => t.repairType === 'OIL_FILTER_REPLACEMENT')!;
    assert.ok(acTask.taskConfigSnapshot);
    assert.equal(acTask.taskConfigSnapshot.manifestId, successorManifestId);
    assert.deepEqual(acTask.taskConfigSnapshot.appliedPackageIds, ['pkg_creta_diesel_ac']);
    assert.ok(acTask.taskConfigRef?.templateSha256);
    assert.deepEqual(acTask.taskConfigRef?.packageIds, ['pkg_creta_diesel_ac']);
    assert.deepEqual(acTask.taskConfigRef?.taskFieldIds, ['task_leak_zone', 'task_vent_temp_c']);
    assert.deepEqual(acTask.taskConfigRef?.taskChecklistItemIds, ['chk_task_vacuum_hold']);
    assert.equal(acTask.taskConfigSnapshot.taskFields.length, 2);
    assert.equal(acTask.taskConfigSnapshot.taskChecklistItems.length, 1);

    // Verify OIL_FILTER_REPLACEMENT still preserves protected MATERIAL_ISSUE & PART_CODE requirements
    const oilReqs = cretaJob.data.requirements.filter((r) => r.taskId === oilTask.id);
    assert.ok(oilReqs.some((r) => r.type === 'MATERIAL_ISSUE'));
    assert.ok(oilReqs.some((r) => r.type === 'PART_CODE'));

    // Verify Additional Evidence Rules materialized into JobRequirementSnapshot with provenance
    const acReqs = cretaJob.data.requirements.filter((r) => r.taskId === acTask.id);
    const companyThermalReq = acReqs.find((r) => r.requirementKey === 'COMPANY_VENT_THERMAL_PHOTO');
    const pkgOcrReq = acReqs.find((r) => r.requirementKey === 'PKG_AC_MANIFOLD_REPORT');
    assert.ok(companyThermalReq);
    assert.equal(companyThermalReq.isAdditionalPolicy, true);
    assert.equal(companyThermalReq.customerDisplayAllowed, false);
    assert.ok(pkgOcrReq);
    assert.equal(pkgOcrReq.isAdditionalPolicy, true);
    assert.equal(pkgOcrReq.customerDisplayAllowed, true);
    assert.ok(pkgOcrReq.policySourceLabel?.includes('Creta Diesel AC Overhaul'));

    // Advance to IN_REPAIR
    const assignRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      advChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/assign`,
      {
        expectedRevision: cretaJob.data.job.revision,
        assignedTechnicianId: techChnId,
        bay: 'AC-Bay-1',
      },
    );
    assert.equal(assignRes.status, 200);

    const allocRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      partsChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/allocate-parts`,
      { expectedRevision: assignRes.data.job.revision },
    );
    assert.equal(allocRes.status, 200);
    assert.equal(
      allocRes.data.requirements.find((r) => r.taskId === oilTask.id && r.type === 'MATERIAL_ISSUE')
        ?.validationStatus,
      'PASSED',
    );

    const startRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/start`,
      { expectedRevision: allocRes.data.job.revision },
    );
    assert.equal(startRes.status, 200);
    cretaJob = startRes;

    // 6. Test BEFORE_TASK_COMPLETE enforcement & Task Checklist enforcement
    const missingTaskFieldsRes = await apiJson(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/complete-task`,
      {
        expectedRevision: cretaJob.data.job.revision,
        taskId: acTask.id,
        actualWork: 'Attempt complete without required task_leak_zone or checklist',
      },
    );
    assert.equal(missingTaskFieldsRes.status, 422);

    // Invalid MASTER_DATA choice rejected
    const badMasterChoiceRes = await apiJson(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/complete-task`,
      {
        expectedRevision: cretaJob.data.job.revision,
        taskId: acTask.id,
        actualWork: 'Bad option attempt',
        customTaskValues: [{ fieldId: 'task_leak_zone', value: 'not_in_master' }],
        taskChecklistValues: [{ itemId: 'chk_task_vacuum_hold', status: 'OK' }],
      },
    );
    assert.equal(badMasterChoiceRes.status, 422);

    // Supply BEFORE_TASK_COMPLETE field + checklist, omit PRE_QC_SUBMIT_AND_RELEASE_GATE field (`task_vent_temp_c`) -> allowed at task completion!
    const acComp1 = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/complete-task`,
      {
        expectedRevision: cretaJob.data.job.revision,
        taskId: acTask.id,
        actualWork: 'Replaced AC O-ring seal and held vacuum for 15 mins.',
        actualCause: 'Aged discharge O-ring seal',
        repairSummary: 'Resealed discharge line and recharged R134a.',
        customTaskValues: [{ fieldId: 'task_leak_zone', value: 'hose_o_ring' }],
        taskChecklistValues: [{ itemId: 'chk_task_vacuum_hold', status: 'OK', note: 'Held -29 inHg' }],
      },
    );
    assert.equal(acComp1.status, 200, JSON.stringify(acComp1.data));
    cretaJob = acComp1;

    // Complete OIL_FILTER_REPLACEMENT task cleanly
    const oilComp = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/complete-task`,
      {
        expectedRevision: cretaJob.data.job.revision,
        taskId: oilTask.id,
        actualWork: 'Installed new filter element',
      },
    );
    assert.equal(oilComp.status, 200, JSON.stringify(oilComp.data));
    cretaJob = oilComp;

    // Upload all evidence (including additional COMPANY_VENT_THERMAL_PHOTO and PKG_AC_MANIFOLD_REPORT)
    const uploadReqs = cretaJob.data.requirements.filter(
      (r: JobRequirementSnapshot) =>
        r.type !== 'QC_SUPERVISOR' &&
        r.type !== 'MATERIAL_ISSUE' &&
        r.type !== 'TECHNICIAN_CONFIRMATION',
    );
    for (const reqItem of uploadReqs) {
      // First verify blurry image fails on additional IMAGE_QUALITY rule
      if (reqItem.requirementKey === 'COMPANY_VENT_THERMAL_PHOTO') {
        const blurryBuf = await fetchFixtureBuffer(
          srv.baseUrl,
          techChnCookie,
          cretaJob.data.job.id,
          reqItem.id,
          'blurry',
        );
        const failUp = await uploadEvidenceBuffer(
          srv.baseUrl,
          techChnCookie,
          cretaJob.data.job.id,
          reqItem.id,
          blurryBuf,
          'blurry-thermal.png',
          cretaJob.data.job.revision,
        );
        assert.equal(failUp.status, 201);
        assert.equal(failUp.data.evidence?.validationStatus, 'FAILED');
        cretaJob = { ...cretaJob, data: failUp.data.jobDetail };
      }

      const validBuf = await fetchFixtureBuffer(
        srv.baseUrl,
        techChnCookie,
        cretaJob.data.job.id,
        reqItem.id,
        'valid',
      );
      const okUp = await uploadEvidenceBuffer(
        srv.baseUrl,
        techChnCookie,
        cretaJob.data.job.id,
        reqItem.id,
        validBuf,
        `${reqItem.requirementKey.toLowerCase()}.png`,
        cretaJob.data.job.revision,
      );
      assert.equal(okUp.status, 201, `Upload failed for ${reqItem.requirementKey}: ${JSON.stringify(okUp.data)}`);
      assert.equal(okUp.data.requirement?.validationStatus, 'PASSED');
      cretaJob = { ...cretaJob, data: okUp.data.jobDetail };
    }

    // Now submit-qc MUST STILL BE BLOCKED because `task_vent_temp_c` (PRE_QC_SUBMIT_AND_RELEASE_GATE) is missing!
    const qcBlockedByTaskField = await apiJson(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/submit-qc`,
      { expectedRevision: cretaJob.data.job.revision },
    );
    assert.equal(qcBlockedByTaskField.status, 409);
    assert.equal(qcBlockedByTaskField.data.code, 'QC_SUBMISSION_BLOCKED');

    // Fill `task_vent_temp_c` and re-complete task -> now submit-qc succeeds!
    const acComp2 = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/complete-task`,
      {
        expectedRevision: cretaJob.data.job.revision,
        taskId: acTask.id,
        actualWork: 'Replaced AC O-ring seal, verified 6.8 C vent output.',
        customTaskValues: [
          { fieldId: 'task_leak_zone', value: 'hose_o_ring' },
          { fieldId: 'task_vent_temp_c', value: 6.8 },
        ],
        taskChecklistValues: [{ itemId: 'chk_task_vacuum_hold', status: 'OK', note: 'Held -29 inHg' }],
      },
    );
    assert.equal(acComp2.status, 200);
    cretaJob = acComp2;

    const qcSubmitOk = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/submit-qc`,
      { expectedRevision: cretaJob.data.job.revision },
    );
    assert.equal(qcSubmitOk.status, 200, JSON.stringify(qcSubmitOk.data));
    assert.equal(qcSubmitOk.data.job.stage, 'QC_PENDING');
    cretaJob = qcSubmitOk;

    // 7. Complete independent QC -> Invoice -> Payment -> Release -> Verify Passport Privacy & Historical Insulation
    const qcDemoCookie = await demoLogin(srv.baseUrl, 'qc.demo');
    const billingChnCookie = await demoLogin(srv.baseUrl, 'billing.chn');

    const qcPass = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      qcDemoCookie,
      'POST',
      `/api/jobs/${cretaJob.data.job.id}/qc-review`,
      {
        expectedRevision: cretaJob.data.job.revision,
        decision: 'APPROVED',
        physicalInspectionConfirmed: true,
        notes: 'Independent QC passed all core & additional policy proofs.',
      },
    );
    assert.equal(qcPass.status, 200, JSON.stringify(qcPass.data));
    assert.equal(qcPass.data.job.stage, 'QC_PASSED');

    const invRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      billingChnCookie,
      'POST',
      `/api/jobs/${qcPass.data.job.id}/invoice`,
      {
        expectedRevision: qcPass.data.job.revision,
        estimateVersion: qcPass.data.job.estimate!.version,
      },
    );
    assert.equal(invRes.status, 201);
    const totalPaise = invRes.data.invoice!.totalPaise;

    const payRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      billingChnCookie,
      'POST',
      `/api/jobs/${invRes.data.job.id}/payment`,
      {
        expectedRevision: invRes.data.job.revision,
        invoiceId: invRes.data.invoice!.id,
        estimateVersion: invRes.data.invoice!.estimateVersion,
        amountPaise: totalPaise,
        paymentMethod: 'MANUAL_DEMO_UPI',
        paymentReference: 'DEMO-P5-UPI-001',
      },
    );
    assert.equal(payRes.status, 200);

    const relRes = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      advChnCookie,
      'POST',
      `/api/jobs/${payRes.data.job.id}/release`,
      {
        expectedRevision: payRes.data.job.revision,
        confirmation: 'Delivered with Repair Passport verified.',
      },
    );
    assert.equal(relRes.status, 200, JSON.stringify(relRes.data));
    assert.equal(relRes.data.job.stage, 'DELIVERED');

    // Archive / mutate master & branch setup AFTER job delivery -> must NOT affect delivered job or passport!
    await apiJson(srv.baseUrl, adminCookie, 'POST', `/api/workshop-setup/masters/${masterId}/archive`, {
      confirmFutureBookingsOnly: true,
    });
    const archivedBranch = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'POST',
      `/api/workshop-setup/series/${branchSetup.data.series.id}/archive`,
      {},
    );
    assert.equal(archivedBranch.status, 200);

    const passportRes = await apiJson<any>(
      srv.baseUrl,
      advChnCookie,
      'GET',
      `/api/jobs/${relRes.data.job.id}/passport`,
    );
    assert.equal(passportRes.status, 200);
    assert.equal(passportRes.data.workshopSetup.appliedServicePackages.length, 1);
    assert.equal(
      passportRes.data.workshopSetup.appliedServicePackages[0].name,
      'Creta Diesel AC Overhaul & Filter Bundle',
    );
    assert.equal(passportRes.data.workshopSetup.appliedServicePackages[0].customerReportEligible, true);

    const ppAcTask = passportRes.data.tasks.find((t: { repairType: string }) => t.repairType === 'AC_SYSTEM_REPAIR');
    assert.ok(ppAcTask);
    assert.deepEqual(ppAcTask.appliedPackageNames, ['Creta Diesel AC Overhaul & Filter Bundle']);
    const ppLeakVal = ppAcTask.customTaskValues.find((v: { fieldId: string }) => v.fieldId === 'task_leak_zone');
    const ppTempVal = ppAcTask.customTaskValues.find((v: { fieldId: string }) => v.fieldId === 'task_vent_temp_c');
    assert.equal(ppLeakVal.optionLabelSnapshot, 'Discharge Hose O-Ring');
    assert.equal(ppLeakVal.customerDisplayAllowedSnapshot, false, 'Internal field must stay customerDisplayAllowed: false');
    assert.equal(ppTempVal.value, 6.8);
    assert.equal(ppTempVal.customerDisplayAllowedSnapshot, true);
    assert.equal(ppAcTask.taskChecklistValues.length, 1);
    assert.equal(ppAcTask.taskChecklistValues[0].status, 'OK');

    // Verify restart persistence
    await srv.close();
    const srvRestarted = await startTempServer(dataDir);
    try {
      const adv2 = await demoLogin(srvRestarted.baseUrl, 'advisor.chn');
      const ppAfterRestart = await apiJson<any>(
        srvRestarted.baseUrl,
        adv2,
        'GET',
        `/api/jobs/${relRes.data.job.id}/passport`,
      );
      assert.equal(ppAfterRestart.status, 200);
      assert.equal(
        ppAfterRestart.data.workshopSetup.appliedServicePackages[0].id,
        'pkg_creta_diesel_ac',
      );
    } finally {
      await srvRestarted.close();
    }
  } finally {
    await srv.close().catch(() => undefined);
  }
});

test('Phase 5 Scenario 4: Live pre-Phase-5 snapshot compatibility (rev 68, JOB-2026-0001, unpublished draft preserved)', async () => {
  const backupDir = preferLocalBackupOrNull(findLatestBackupDir('data-backup-pre-phase5-'));

  const tempData = makeTempDataDir('zauto-p5-livecompat-');
  if (backupDir) {
    copyDirRecursive(backupDir, tempData);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p5-syn-' });
    copyDirRecursive(syn.dataDir, tempData);
  }

  const srv = await startTempServer(tempData);
  try {
    const mgrCookie = await demoLogin(srv.baseUrl, 'manager.demo');
    const setups = await apiJson<{ series: Array<{ name: string }> }>(
      srv.baseUrl,
      mgrCookie,
      'GET',
      '/api/workshop-setup',
    );
    assert.equal(setups.status, 200);
    assert.ok(
      setups.data.series.some((s) => s.name.includes('Chennai Main AC Setup')),
      'Existing unpublished Chennai Main AC Setup draft must be preserved',
    );

    const snap = srv.ctx.store.getSnapshot();
    const existingJob = snap.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(existingJob, 'Expected JOB-2026-0001 in live snapshot');
    assert.equal(existingJob.stage, 'DELIVERED');

    const jobDetail = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      mgrCookie,
      'GET',
      `/api/jobs/${existingJob.id}`,
    );
    assert.equal(jobDetail.status, 200);
    assert.equal(jobDetail.data.job.stage, 'DELIVERED');
    assert.equal(jobDetail.data.tasks.every((t) => !t.taskConfigSnapshot), true);

    const passport = await apiJson<any>(
      srv.baseUrl,
      mgrCookie,
      'GET',
      `/api/jobs/${existingJob.id}/passport`,
    );
    assert.equal(passport.status, 200);
    assert.equal(passport.data.displayNumber, 'JOB-2026-0001');
  } finally {
    await srv.close();
  }
});

test('Phase 5 Scenario 5: Custom TECHNICIAN_CONFIRMATION additional rule + ENGINE_OIL_REPLACEMENT consumable protection', async () => {
  const dataDir = makeTempDataDir('zauto-p5-consumable-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const mgrChnCookie = await demoLogin(srv.baseUrl, 'mgr.chn');
    const advChnCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const partsChnCookie = await demoLogin(srv.baseUrl, 'parts.chn');
    const techChnCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    const meTech = await apiJson<{ user: { id: string } }>(srv.baseUrl, techChnCookie, 'GET', '/api/auth/me');
    const techChnId = meTech.data.user.id;

    // Publish branch rule adding custom TECHNICIAN_CONFIRMATION on ENGINE_OIL_REPLACEMENT
    const setupRes = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Oil Service Extra Confirm',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ROUTINE_SERVICE',
      cloneFromEffective: false,
      additionalEvidenceRules: [
        {
          id: 'rule_oil_drain_plug',
          repairType: 'ENGINE_OIL_REPLACEMENT',
          requirementKey: 'OIL_DRAIN_TORQUE_CONFIRM',
          type: 'TECHNICIAN_CONFIRMATION',
          label: 'Drain Plug Torque Confirmation',
          required: true,
          customerDisplayAllowed: false,
          active: true,
        },
      ],
    });
    assert.equal(setupRes.status, 201, JSON.stringify(setupRes.data));
    const pub = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'POST',
      `/api/workshop-setup/series/${setupRes.data.series.id}/publish`,
      { expectedDraftRevision: setupRes.data.series.draftRevision, confirmFutureBookingsOnly: true },
    );
    assert.equal(pub.status, 201);

    const cust = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/customers', {
      branchId: 'chennai',
      name: 'Oil Test Cust',
      contact: '9876500559',
    });
    assert.equal(cust.status, 201, JSON.stringify(cust.data));
    const veh = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/vehicles', {
      branchId: 'chennai',
      customerId: cust.data.customer.id,
      registration: 'TN09P5509',
      make: 'Hyundai',
      model: 'i20',
      year: 2022,
      engineVariant: '1.2L',
      fuel: 'PETROL',
    });
    assert.equal(veh.status, 201, JSON.stringify(veh.data));
    const b = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/bookings', {
      customerId: cust.data.customer.id,
      vehicleId: veh.data.vehicle.id,
      branchId: 'chennai',
      serviceType: 'ROUTINE_SERVICE',
      complaint: 'Routine oil replacement',
      walkIn: true,
    });
    assert.equal(b.status, 201, JSON.stringify(b.data));
    const chk = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b.data.booking.id}/check-in`, {});
    assert.equal(chk.status, 200);
    const insp = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b.data.booking.id}/inspect`, {
      odometerKm: 20000,
      fuelLevel: 'Full',
      notes: 'Routine intake inspection complete',
      expectedSetupVersionId: b.data.booking.setupVersionId,
    });
    assert.equal(insp.status, 200, JSON.stringify(insp.data));
    const jc = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b.data.booking.id}/job-card`, {});
    assert.equal(jc.status, 201, JSON.stringify(jc.data));
    const est = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      advChnCookie,
      'POST',
      `/api/jobs/${jc.data.job.id}/estimate`,
      {
        expectedRevision: jc.data.job.revision,
        diagnosis: 'Periodic oil change',
        items: [
          {
            repairType: 'ENGINE_OIL_REPLACEMENT',
            description: 'Synthetic oil change',
            labourPaise: 50000,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-OIL-A', qty: 1, unitPricePaise: 120000 }],
          },
        ],
      },
    );
    const appr = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      advChnCookie,
      'POST',
      `/api/jobs/${est.data.job.id}/approve`,
      { expectedRevision: est.data.job.revision, decision: 'APPROVED', customerName: 'Oil Test Cust' },
    );

    // Consumable ENGINE_OIL_REPLACEMENT keeps MATERIAL_ISSUE, omits PART_CODE, and adds OIL_DRAIN_TORQUE_CONFIRM
    const reqTypes = appr.data.requirements.map((r) => r.type);
    assert.ok(reqTypes.includes('MATERIAL_ISSUE'));
    assert.ok(!reqTypes.includes('PART_CODE'));
    const extraConfirm = appr.data.requirements.find(
      (r) => r.requirementKey === 'OIL_DRAIN_TORQUE_CONFIRM',
    );
    assert.ok(extraConfirm);
    assert.equal(extraConfirm.isAdditionalPolicy, true);
    assert.equal(extraConfirm.validationStatus, 'PENDING');

    const assign = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      advChnCookie,
      'POST',
      `/api/jobs/${appr.data.job.id}/assign`,
      { expectedRevision: appr.data.job.revision, assignedTechnicianId: techChnId, bay: 'Bay-2' },
    );
    const parts = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      partsChnCookie,
      'POST',
      `/api/jobs/${assign.data.job.id}/allocate-parts`,
      { expectedRevision: assign.data.job.revision },
    );
    const start = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${parts.data.job.id}/start`,
      { expectedRevision: parts.data.job.revision },
    );

    // Complete task as assigned TECHNICIAN -> satisfies both core & additional TECHNICIAN_CONFIRMATION rules
    const comp = await apiJson<JobDetailResponse>(
      srv.baseUrl,
      techChnCookie,
      'POST',
      `/api/jobs/${start.data.job.id}/complete-task`,
      {
        expectedRevision: start.data.job.revision,
        taskId: start.data.tasks[0].id,
        actualWork: 'Drained old oil, torqued drain plug to spec, filled fresh oil.',
      },
    );
    assert.equal(comp.status, 200);
    const afterConfirm = comp.data.requirements.find(
      (r) => r.requirementKey === 'OIL_DRAIN_TORQUE_CONFIRM',
    );
    assert.equal(afterConfirm?.validationStatus, 'PASSED');
  } finally {
    await srv.close();
  }
});
