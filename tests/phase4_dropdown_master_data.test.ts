import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import {
  validateDropdownParentChildFields,
  validateFieldConditionalRules,
} from '../src/shared/conditionalRules.ts';
import type { WorkshopCustomFieldDef } from '../src/shared/types.ts';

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
  const ctx = await createApiServer({ dataDir, demoMode: true });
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
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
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

async function apiJson(
  baseUrl: string,
  cookie: string | null,
  method: string,
  urlPath: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
) {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { status: res.status, headers: res.headers, data };
}

async function createVehicleFixture(
  baseUrl: string,
  cookie: string,
  branchId: string,
  reg: string,
): Promise<{ customerId: string; vehicleId: string }> {
  const custRes = await apiJson(baseUrl, cookie, 'POST', '/api/customers', {
    branchId,
    name: `P4 Customer ${reg}`,
    contact: '9876500444',
  });
  assert.equal(custRes.status, 201, JSON.stringify(custRes.data));
  const vehRes = await apiJson(baseUrl, cookie, 'POST', '/api/vehicles', {
    branchId,
    customerId: custRes.data.customer.id,
    registration: reg,
    make: 'Hyundai',
    model: 'Creta',
    year: 2023,
    engineVariant: '1.5L CRDi',
    fuel: 'DIESEL',
  });
  assert.equal(vehRes.status, 201, JSON.stringify(vehRes.data));
  return {
    customerId: custRes.data.customer.id,
    vehicleId: vehRes.data.vehicle.id,
  };
}

test('Phase 4 Scenario 1: Master Data CRUD, versioning, ETag concurrency, RBAC scope isolation & canonical non-duplication', async () => {
  const dataDir = makeTempDataDir('zauto-p4-masters-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const mgrChnCookie = await demoLogin(srv.baseUrl, 'mgr.chn');
    const advChnCookie = await demoLogin(srv.baseUrl, 'advisor.chn');

    // Advisor cannot create or list master manager endpoint
    const advList = await apiJson(srv.baseUrl, advChnCookie, 'GET', '/api/workshop-setup/masters');
    assert.equal(advList.status, 403);

    // Manager cannot create TENANT-wide master or Coimbatore branch master
    const mgrTenant = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/masters', {
      name: 'Blocked Tenant Master',
      scopeType: 'TENANT',
      items: [{ id: 'a', label: 'A', active: true, sortOrder: 0 }],
    });
    assert.equal(mgrTenant.status, 403);

    const mgrOtherBranch = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/masters', {
      name: 'Blocked Coimbatore Master',
      scopeType: 'BRANCH',
      branchId: 'coimbatore',
      items: [{ id: 'a', label: 'A', active: true, sortOrder: 0 }],
    });
    assert.equal(mgrOtherBranch.status, 403);

    // Admin creates a TENANT-wide master list (with Tamil label)
    const createTenantMaster = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/masters', {
      name: 'AC Refrigerant Grades',
      description: 'Approved refrigerant types',
      scopeType: 'TENANT',
      items: [
        { id: 'r134a', label: 'R134a', tamilLabel: 'ஆர்134ஏ', active: true, sortOrder: 0 },
        { id: 'r1234yf', label: 'R1234yf', tamilLabel: 'ஆர்1234ஒய்எப்', active: true, sortOrder: 1 },
      ],
    });
    assert.equal(createTenantMaster.status, 201, JSON.stringify(createTenantMaster.data));
    const tenantMasterId = createTenantMaster.data.series.id;
    const etag1 = createTenantMaster.headers.get('etag');
    assert.ok(etag1);

    // Manager in Chennai creates a BRANCH-scoped master list
    const createBranchMaster = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/masters', {
      name: 'Chennai Bay Zones',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      items: [
        { id: 'bay_north', label: 'North AC Bay', active: true, sortOrder: 0 },
        { id: 'bay_south', label: 'South Express Bay', active: true, sortOrder: 1 },
      ],
    });
    assert.equal(createBranchMaster.status, 201);
    const branchMasterId = createBranchMaster.data.series.id;

    // Stale ETag rejected with 412; stale draftRevision rejected with 409
    const badEtagSave = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/masters/${tenantMasterId}/draft`,
      {
        expectedDraftRevision: 1,
        name: 'AC Refrigerant Grades',
        scopeType: 'TENANT',
        items: [{ id: 'r134a', label: 'R134a', active: true, sortOrder: 0 }],
      },
      { 'If-Match': '"master-draft-wrong-r0"' },
    );
    assert.equal(badEtagSave.status, 412);

    const badRevSave = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/masters/${tenantMasterId}/draft`,
      {
        expectedDraftRevision: 99,
        name: 'AC Refrigerant Grades',
        scopeType: 'TENANT',
        items: [{ id: 'r134a', label: 'R134a', active: true, sortOrder: 0 }],
      },
    );
    assert.equal(badRevSave.status, 409);

    // Publish tenant master v1
    const pub1 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${tenantMasterId}/publish`,
      { expectedDraftRevision: 1, changeSummary: 'Initial refrigerant grades' },
    );
    assert.equal(pub1.status, 201, JSON.stringify(pub1.data));
    assert.equal(pub1.data.version.versionNumber, 1);
    assert.match(pub1.data.version.sha256, /^[a-f0-9]{64}$/);

    // Edit & publish v2, then restore v1 -> creates v3
    const save2 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/masters/${tenantMasterId}/draft`,
      {
        expectedDraftRevision: pub1.data.series.draftRevision,
        name: 'AC Refrigerant Grades',
        scopeType: 'TENANT',
        items: [
          { id: 'r134a', label: 'R134a Standard', active: false, sortOrder: 0 },
          { id: 'r1234yf', label: 'R1234yf', active: true, sortOrder: 1 },
          { id: 'co2_r744', label: 'CO2 (R744)', active: true, sortOrder: 2 },
        ],
      },
    );
    assert.equal(save2.status, 200);
    const pub2 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${tenantMasterId}/publish`,
      { expectedDraftRevision: save2.data.series.draftRevision },
    );
    assert.equal(pub2.status, 201);
    assert.equal(pub2.data.version.versionNumber, 2);

    const rev1 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${tenantMasterId}/revert`,
      { versionId: pub1.data.version.id },
    );
    assert.equal(rev1.status, 201);
    assert.equal(rev1.data.version.versionNumber, 3);
    assert.equal(rev1.data.version.restoredFromVersionId, pub1.data.version.id);

    // Setup referencing UNPUBLISHED branch master cannot publish (422 MASTER_DATA_NOT_PUBLISHED)
    const setupDraft = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Chennai Unpublished Master Ref',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      cloneFromEffective: false,
      fields: [
        {
          id: 'bay_zone',
          label: 'Bay Zone',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          choiceSource: 'MASTER_DATA',
          masterId: branchMasterId,
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
      ],
    });
    assert.equal(setupDraft.status, 201);
    const blockedPub = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'POST',
      `/api/workshop-setup/series/${setupDraft.data.series.id}/publish`,
      { expectedDraftRevision: setupDraft.data.series.draftRevision, confirmFutureBookingsOnly: true },
    );
    assert.equal(blockedPub.status, 422);
    assert.equal(blockedPub.data.code, 'MASTER_DATA_NOT_PUBLISHED');

    // Cross-scope guard: TENANT setup cannot reference BRANCH master
    const tenantSetupWithBranchMaster = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Blocked Cross Scope Tenant Setup',
        scopeType: 'TENANT',
        serviceType: 'AC_SYSTEM_REPAIR',
        cloneFromEffective: false,
        fields: [
          {
            id: 'bay_zone',
            label: 'Bay Zone',
            section: 'INTAKE',
            type: 'SINGLE_CHOICE',
            choiceSource: 'MASTER_DATA',
            masterId: branchMasterId,
            requiredAtIntake: false,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
      },
    );
    assert.equal(tenantSetupWithBranchMaster.status, 422);
    assert.equal(tenantSetupWithBranchMaster.data.code, 'SCOPE_BOUNDARY_VIOLATION');

    // Discard & archive work cleanly
    const discardBranchDraft = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'DELETE',
      `/api/workshop-setup/masters/${branchMasterId}/draft`,
    );
    assert.equal(discardBranchDraft.status, 200);
    assert.equal(discardBranchDraft.data.deletedSeries, true);

    const archivedTenant = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${tenantMasterId}/archive`,
    );
    assert.equal(archivedTenant.status, 200);
    assert.equal(archivedTenant.data.series.status, 'ARCHIVED');
  } finally {
    await srv.close();
  }
});

test('Phase 4 Scenario 2: All 4 choice sources E2E, Master v1 -> v2 historical pinning, cascading dependency checks & Passport preservation', async () => {
  const dataDir = makeTempDataDir('zauto-p4-e2e-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const mgrChnCookie = await demoLogin(srv.baseUrl, 'mgr.chn');
    const advChnCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const techChnCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    // 1. Create and publish Master List v1 (AC Refrigerant Grades)
    const mRes = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/masters', {
      name: 'AC Refrigerants',
      scopeType: 'TENANT',
      items: [
        { id: 'r134a', label: 'R134a Classic', tamilLabel: 'ஆர்134ஏ', active: true, sortOrder: 0 },
        { id: 'r1234yf', label: 'R1234yf Eco', active: true, sortOrder: 1 },
      ],
    });
    assert.equal(mRes.status, 201);
    const masterId = mRes.data.series.id;
    const mPub1 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${masterId}/publish`,
      { expectedDraftRevision: mRes.data.series.draftRevision },
    );
    assert.equal(mPub1.status, 201);

    // 2. Publish a setup using all 4 choice sources (STATIC, MASTER_DATA, DEPENDENT, BACKEND_ENTITY)
    const setupRes = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Chennai AC 4-Source Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      cloneFromEffective: false,
      fields: [
        {
          id: 'cooling_complaint_type',
          label: 'Cooling Complaint Mode',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          choiceSource: 'STATIC',
          options: [
            { id: 'weak_cool', label: 'Weak Cooling', active: true, sortOrder: 0 },
            { id: 'no_cool', label: 'No Cooling at All', active: true, sortOrder: 1 },
          ],
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 0,
          active: true,
        },
        {
          id: 'refrigerant_grade',
          label: 'Refrigerant Type',
          tamilLabel: 'குளிர்பதன வகை',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          choiceSource: 'MASTER_DATA',
          masterId,
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 1,
          active: true,
        },
        {
          id: 'vehicle_body_type',
          label: 'Body Class',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          choiceSource: 'STATIC',
          options: [
            { id: 'hatch', label: 'Hatchback', active: true, sortOrder: 0 },
            { id: 'suv', label: 'SUV (Dual Zone)', active: true, sortOrder: 1 },
          ],
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 2,
          active: true,
        },
        {
          id: 'evaporator_zone',
          label: 'Evaporator Zone',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          choiceSource: 'DEPENDENT',
          parentFieldId: 'vehicle_body_type',
          options: [
            { id: 'front_only', label: 'Front Single Evaporator', active: true, sortOrder: 0, parentOptionIds: ['hatch'] },
            { id: 'dual_front_rear', label: 'Front + Rear Dual Evaporator', active: true, sortOrder: 1, parentOptionIds: ['suv'] },
          ],
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 3,
          active: true,
        },
        {
          id: 'assigned_ac_specialist',
          label: 'Preferred Branch AC Specialist',
          section: 'DIAGNOSIS',
          type: 'SINGLE_CHOICE',
          choiceSource: 'BACKEND_ENTITY',
          backendEntitySource: 'BRANCH_TECHNICIANS',
          requiredAtIntake: false,
          required: true,
          validationCheckpoint: 'PATCH_JOB_DIAGNOSIS',
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'service_template_pick',
          label: 'Recommended Repair Template',
          section: 'DIAGNOSIS',
          type: 'SINGLE_CHOICE',
          choiceSource: 'BACKEND_ENTITY',
          backendEntitySource: 'REPAIR_TEMPLATES',
          requiredAtIntake: false,
          required: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
        },
      ],
    });
    assert.equal(setupRes.status, 201, JSON.stringify(setupRes.data));
    const setupPub = await apiJson(
      srv.baseUrl,
      mgrChnCookie,
      'POST',
      `/api/workshop-setup/series/${setupRes.data.series.id}/publish`,
      { expectedDraftRevision: setupRes.data.series.draftRevision, confirmFutureBookingsOnly: true },
    );
    assert.equal(setupPub.status, 201, JSON.stringify(setupPub.data));
    assert.equal(setupPub.data.version.pinnedDropdownMasters?.length, 1);
    assert.equal(setupPub.data.version.pinnedDropdownMasters[0].versionNumber, 1);

    // 3. Create Booking 1 (captures pinned Master v1!)
    const { customerId, vehicleId } = await createVehicleFixture(
      srv.baseUrl,
      advChnCookie,
      'chennai',
      'TN09P41001',
    );
    const b1Res = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'AC cooling drops at idle',
      walkIn: true,
    });
    assert.equal(b1Res.status, 201);
    const b1 = b1Res.data.booking;
    assert.equal(b1.setupSnapshot.pinnedDropdownMasters?.[0]?.versionNumber, 1);

    const chk1 = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b1.id}/check-in`, {});
    assert.equal(chk1.status, 200);

    // Invalid parent-child combination rejected with 422 INVALID_PARENT_CHILD_COMBINATION
    const badInspect = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b1.id}/inspect`, {
      odometerKm: 42000,
      fuelLevel: 'HALF',
      notes: 'Checking AC intake',
      expectedSetupVersionId: b1.setupVersionId,
      customFieldValues: [
        { fieldId: 'cooling_complaint_type', value: 'weak_cool' },
        { fieldId: 'refrigerant_grade', value: 'r134a' },
        { fieldId: 'vehicle_body_type', value: 'hatch' },
        { fieldId: 'evaporator_zone', value: 'dual_front_rear' }, // mismatch! suv only
      ],
    });
    assert.equal(badInspect.status, 422);
    assert.equal(badInspect.data.code, 'INVALID_PARENT_CHILD_COMBINATION');

    // Valid intake succeeds and records optionLabelSnapshot
    const goodInspect = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b1.id}/inspect`, {
      odometerKm: 42000,
      fuelLevel: 'HALF',
      notes: 'Checking AC intake',
      expectedSetupVersionId: b1.setupVersionId,
      customFieldValues: [
        { fieldId: 'cooling_complaint_type', value: 'weak_cool' },
        { fieldId: 'refrigerant_grade', value: 'r134a' },
        { fieldId: 'vehicle_body_type', value: 'hatch' },
        { fieldId: 'evaporator_zone', value: 'front_only' },
      ],
    });
    assert.equal(goodInspect.status, 200, JSON.stringify(goodInspect.data));
    const savedRef = goodInspect.data.booking.inspection.customFieldValues.find(
      (v: { fieldId: string }) => v.fieldId === 'refrigerant_grade',
    );
    assert.equal(savedRef.optionLabelSnapshot, 'R134a Classic');

    // Create Job Card 1 & save diagnosis using live BACKEND_ENTITY choices
    const jc1 = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b1.id}/job-card`, {});
    assert.equal(jc1.status, 201);
    const job1 = jc1.data.job;

    // Resolve live technicians authorized for Chennai
    const techChoices = await apiJson(srv.baseUrl, techChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      jobId: job1.id,
      fieldId: 'assigned_ac_specialist',
    });
    assert.equal(techChoices.status, 200);
    assert.ok(techChoices.data.options.length > 0);
    const chennaiTechId = techChoices.data.options[0].id;

    // Reject cross-branch technician or unknown entity ID
    const badDiag = await apiJson(srv.baseUrl, techChnCookie, 'PATCH', `/api/jobs/${job1.id}`, {
      expectedRevision: job1.revision,
      diagnosis: 'Low pressure suction leak',
      expectedSetupVersionId: job1.setupVersionId,
      customDiagnosticValues: [
        { fieldId: 'assigned_ac_specialist', value: 'user_tech_coimbatore_fake' },
      ],
    });
    assert.equal(badDiag.status, 422);

    // Valid live technician & repair template save
    const goodDiag = await apiJson(srv.baseUrl, techChnCookie, 'PATCH', `/api/jobs/${job1.id}`, {
      expectedRevision: job1.revision,
      diagnosis: 'Evaporator fin icing and low R134a charge',
      expectedSetupVersionId: job1.setupVersionId,
      customDiagnosticValues: [
        { fieldId: 'assigned_ac_specialist', value: chennaiTechId },
        { fieldId: 'service_template_pick', value: 'AC_SYSTEM_REPAIR' },
      ],
    });
    assert.equal(goodDiag.status, 200, JSON.stringify(goodDiag.data));

    // 4. Now Admin publishes Master v2: deactivates r134a, adds r744_co2, renames r1234yf
    const mSave2 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/masters/${masterId}/draft`,
      {
        expectedDraftRevision: mPub1.data.series.draftRevision,
        name: 'AC Refrigerants',
        scopeType: 'TENANT',
        items: [
          { id: 'r134a', label: 'R134a (Discontinued)', active: false, sortOrder: 0 },
          { id: 'r1234yf', label: 'R1234yf NextGen', active: true, sortOrder: 1 },
          { id: 'r744_co2', label: 'R744 CO2', active: true, sortOrder: 2 },
        ],
      },
    );
    assert.equal(mSave2.status, 200);
    const mPub2 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${masterId}/publish`,
      { expectedDraftRevision: mSave2.data.series.draftRevision },
    );
    assert.equal(mPub2.status, 201);

    // Historical Booking 1 & Job 1 STILL resolve pinned Master v1 & retain original label!
    const b1ChoicesAfterV2 = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      bookingId: b1.id,
      fieldId: 'refrigerant_grade',
    });
    assert.equal(b1ChoicesAfterV2.status, 200);
    assert.equal(b1ChoicesAfterV2.data.masterVersionNumber, 1);
    assert.ok(b1ChoicesAfterV2.data.options.some((o: { id: string }) => o.id === 'r134a'));

    const passport1 = await apiJson(srv.baseUrl, advChnCookie, 'GET', `/api/jobs/${job1.id}/passport`);
    assert.equal(passport1.status, 200);
    const ppRef = passport1.data.intake.customFieldValues.find(
      (v: { fieldId: string }) => v.fieldId === 'refrigerant_grade',
    );
    assert.equal(ppRef.optionLabelSnapshot, 'R134a Classic');

    // New Booking 2 picks up Master v2 (even when setup wasn't republished yet!)
    const b2Res = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Follow-up vehicle AC check',
      walkIn: true,
    });
    assert.equal(b2Res.status, 201);
    const b2 = b2Res.data.booking;
    assert.equal(b2.setupSnapshot.pinnedDropdownMasters?.[0]?.versionNumber, 2);
    await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b2.id}/check-in`, {});

    // Submitting deactivated 'r134a' on Booking 2 is rejected (422)
    const b2BadInspect = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b2.id}/inspect`, {
      odometerKm: 42500,
      fuelLevel: 'FULL',
      notes: 'Checking new booking',
      expectedSetupVersionId: b2.setupVersionId,
      customFieldValues: [
        { fieldId: 'cooling_complaint_type', value: 'weak_cool' },
        { fieldId: 'refrigerant_grade', value: 'r134a' }, // deactivated in v2!
        { fieldId: 'vehicle_body_type', value: 'suv' },
        { fieldId: 'evaporator_zone', value: 'dual_front_rear' },
      ],
    });
    assert.equal(b2BadInspect.status, 422);

    // Submitting new v2 item 'r744_co2' succeeds
    const b2GoodInspect = await apiJson(srv.baseUrl, advChnCookie, 'POST', `/api/bookings/${b2.id}/inspect`, {
      odometerKm: 42500,
      fuelLevel: 'FULL',
      notes: 'Checking new booking',
      expectedSetupVersionId: b2.setupVersionId,
      customFieldValues: [
        { fieldId: 'cooling_complaint_type', value: 'weak_cool' },
        { fieldId: 'refrigerant_grade', value: 'r744_co2' },
        { fieldId: 'vehicle_body_type', value: 'suv' },
        { fieldId: 'evaporator_zone', value: 'dual_front_rear' },
      ],
    });
    assert.equal(b2GoodInspect.status, 200, JSON.stringify(b2GoodInspect.data));
    assert.equal(
      b2GoodInspect.data.booking.inspection.customFieldValues.find(
        (v: { fieldId: string }) => v.fieldId === 'refrigerant_grade',
      ).optionLabelSnapshot,
      'R744 CO2',
    );
  } finally {
    await srv.close();
  }
});

test('Phase 4 Scenario 3: Live Backend-Entity reflection without republishing, branch ACL isolation, and dependent entity filtering', async () => {
  const dataDir = makeTempDataDir('zauto-p4-backend-');
  const srv = await startTempServer(dataDir, { seedChennaiManager: true });
  try {
    const mgrChnCookie = await demoLogin(srv.baseUrl, 'mgr.chn');
    const advChnCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const techChnCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    const draftFields: WorkshopCustomFieldDef[] = [
      {
        id: 'picked_service',
        label: 'Service Category',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'BACKEND_ENTITY',
        backendEntitySource: 'SERVICE_TYPES',
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 0,
        active: true,
      },
      {
        id: 'picked_template',
        label: 'Repair Template',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'DEPENDENT',
        parentFieldId: 'picked_service',
        backendEntitySource: 'REPAIR_TEMPLATES',
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 1,
        active: true,
      },
      {
        id: 'picked_sku',
        label: 'Template Part SKU',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'DEPENDENT',
        parentFieldId: 'picked_template',
        backendEntitySource: 'BRANCH_INVENTORY_SKUS',
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 2,
        active: true,
      },
      {
        id: 'picked_branch',
        label: 'Authorized Branch',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'BACKEND_ENTITY',
        backendEntitySource: 'ACCESSIBLE_BRANCHES',
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 3,
        active: true,
      },
      {
        id: 'picked_tech',
        label: 'Chennai Technician',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'BACKEND_ENTITY',
        backendEntitySource: 'BRANCH_TECHNICIANS',
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 4,
        active: true,
      },
    ];

    // Technician cannot preview unpublished draftFields (403 FORBIDDEN_ROLE)
    const techPreview = await apiJson(srv.baseUrl, techChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      fieldId: 'picked_tech',
      draftFields,
    });
    assert.equal(techPreview.status, 403);

    // Chennai manager cannot resolve choices for Coimbatore (403 FORBIDDEN_BRANCH)
    const crossBranchResolve = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'coimbatore',
      fieldId: 'picked_tech',
      draftFields,
    });
    assert.equal(crossBranchResolve.status, 403);

    // Parent-child dependency across live Z Auto entities: ELECTRICAL_REPAIR -> BATTERY_REPLACEMENT -> DEMO-BATTERY-A
    const svcRes = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      fieldId: 'picked_service',
      draftFields,
    });
    assert.equal(svcRes.status, 200);
    assert.ok(svcRes.data.options.some((o: { id: string }) => o.id === 'ELECTRICAL_REPAIR'));

    const tplRes = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      fieldId: 'picked_template',
      parentValue: 'ELECTRICAL_REPAIR',
      draftFields,
    });
    assert.equal(tplRes.status, 200);
    assert.ok(tplRes.data.options.some((o: { id: string }) => o.id === 'BATTERY_REPLACEMENT'));
    assert.ok(!tplRes.data.options.some((o: { id: string }) => o.id === 'BRAKE_SERVICING'));

    const skuRes = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      fieldId: 'picked_sku',
      parentValue: 'OIL_FILTER_REPLACEMENT',
      draftFields,
    });
    assert.equal(skuRes.status, 200);
    assert.ok(skuRes.data.options.some((o: { id: string }) => o.id === 'DEMO-FILTER-I20-A'));

    // ACCESSIBLE_BRANCHES scopes strictly to Chennai for Chennai advisor/manager
    const brRes = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      fieldId: 'picked_branch',
      draftFields,
    });
    assert.equal(brRes.status, 200);
    assert.deepEqual(
      brRes.data.options.map((o: { id: string }) => o.id),
      ['chennai'],
    );

    // Live inventory addition appears immediately without setup republish
    await srv.ctx.store.mutate((draft) => {
      draft.inventory.push({
        branchId: 'chennai',
        sku: 'LIVE-NEW-SKU-99',
        description: 'Live Added AC Sensor',
        availableQty: 5,
        reservedQty: 0,
        demo: false,
      });
    });

    const skuLiveAfter = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'chennai',
      fieldId: 'picked_sku',
      parentValue: 'BRAKE_SERVICING',
      draftFields,
    });
    assert.equal(skuLiveAfter.status, 200);
    assert.ok(skuLiveAfter.data.options.some((o: { id: string }) => o.id === 'LIVE-NEW-SKU-99'));

    // Confirm advisor access check too
    const advCross = await apiJson(srv.baseUrl, advChnCookie, 'POST', '/api/workshop-setup/resolve-choices', {
      branchId: 'coimbatore',
      fieldId: 'picked_tech',
    });
    assert.equal(advCross.status, 403);
  } finally {
    await srv.close();
  }
});

test('Phase 4 Scenario 4: Dependent cycles, cross-section validation, incomplete conditional rules cannot publish, & restart persistence', async () => {
  const dataDir = makeTempDataDir('zauto-p4-cycles-');
  let srv = await startTempServer(dataDir, { seedChennaiManager: true });
  let masterId = '';
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const mgrChnCookie = await demoLogin(srv.baseUrl, 'mgr.chn');

    // Client-side validation catches cross-section, missing parent, non-single-choice parent, and cycles
    const cycleFields: WorkshopCustomFieldDef[] = [
      {
        id: 'f1',
        label: 'Field 1',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'DEPENDENT',
        parentFieldId: 'f2',
        options: [{ id: 'a', label: 'A', parentOptionIds: ['b'] }],
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 0,
        active: true,
      },
      {
        id: 'f2',
        label: 'Field 2',
        section: 'INTAKE',
        type: 'SINGLE_CHOICE',
        choiceSource: 'DEPENDENT',
        parentFieldId: 'f1',
        options: [{ id: 'b', label: 'B', parentOptionIds: ['a'] }],
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 1,
        active: true,
      },
      {
        id: 'f3',
        label: 'Cross Section Child',
        section: 'DIAGNOSIS',
        type: 'SINGLE_CHOICE',
        choiceSource: 'DEPENDENT',
        parentFieldId: 'f1',
        options: [{ id: 'c', label: 'C', parentOptionIds: ['a'] }],
        requiredAtIntake: false,
        allowNotApplicable: false,
        customerDisplayAllowed: false,
        order: 0,
        active: true,
      },
    ];
    const depErrors = validateDropdownParentChildFields(cycleFields);
    assert.ok(depErrors.some((e) => e.fieldId === 'f3' && e.code === 'INVALID_PARENT_FIELD'));
    const cycleErrs = validateFieldConditionalRules(cycleFields);
    assert.ok(cycleErrs.some((e) => e.code === 'CONDITION_CYCLE_DETECTED'));

    // Server rejects creating setup with circular dependent dropdowns
    const cycleCreate = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Cycle Test Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'GENERAL_INSPECTION',
      cloneFromEffective: false,
      fields: cycleFields.slice(0, 2),
    });
    assert.equal(cycleCreate.status, 422);

    // Incomplete conditional rule cannot publish
    const badRuleSetup = await apiJson(srv.baseUrl, mgrChnCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Incomplete Rule Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'GENERAL_INSPECTION',
      cloneFromEffective: false,
      fields: [
        {
          id: 'base_choice',
          label: 'Base Choice',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          options: [{ id: 'yes', label: 'Yes' }],
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'target_note',
          label: 'Follow Up Note',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'cl1', sourceFieldId: 'missing_field', operator: 'EQUALS', value: 'yes' }],
          },
        },
      ],
    });
    assert.equal(badRuleSetup.status, 422);

    // Create & publish master and restart server -> confirm restart persistence
    const mRes = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/masters', {
      name: 'Restart Persistent Master',
      scopeType: 'TENANT',
      items: [{ id: 'ok', label: 'OK Item', active: true, sortOrder: 0 }],
    });
    assert.equal(mRes.status, 201);
    masterId = mRes.data.series.id;
    const pub = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/masters/${masterId}/publish`,
      { expectedDraftRevision: mRes.data.series.draftRevision },
    );
    assert.equal(pub.status, 201);

    await srv.close();
    srv = await startTempServer(dataDir);
    const adminCookie2 = await demoLogin(srv.baseUrl, 'admin.demo');
    const listAfterRestart = await apiJson(srv.baseUrl, adminCookie2, 'GET', '/api/workshop-setup/masters');
    assert.equal(listAfterRestart.status, 200);
    const persisted = listAfterRestart.data.dropdownMasterSeries.find(
      (m: { id: string }) => m.id === masterId,
    );
    assert.ok(persisted);
    assert.ok(persisted.activePublishedVersionId);
  } finally {
    await srv.close();
  }
});

test('Phase 4 Scenario 5: Compatibility with pre-Phase-4 live snapshot (rev 68, JOB-2026-0001, unpublished drafts)', async () => {
  const backupDir = preferLocalBackupOrNull(findLatestBackupDir('data-backup-pre-phase4-'));

  const tempData = makeTempDataDir('zauto-p4-livecompat-');
  if (backupDir) {
    copyDirRecursive(backupDir, tempData);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p4-syn-' });
    copyDirRecursive(syn.dataDir, tempData);
  }

  const srv = await startTempServer(tempData);
  try {
    const mgrCookie = await demoLogin(srv.baseUrl, 'manager.demo');
    const setups = await apiJson(srv.baseUrl, mgrCookie, 'GET', '/api/workshop-setup');
    assert.equal(setups.status, 200);
    assert.ok(
      setups.data.series.some((s: { name: string }) => s.name.includes('Chennai Main AC Setup')),
      'Existing unpublished draft preserved across Phase 4 migration',
    );
    assert.deepEqual(setups.data.dropdownMasterSeries, []);

    const existingJob = srv.ctx.store
      .getSnapshot()
      .jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(existingJob, 'Expected JOB-2026-0001 in pre-Phase-4 backup');

    const job1 = await apiJson(srv.baseUrl, mgrCookie, 'GET', `/api/jobs/${existingJob.id}`);
    assert.equal(job1.status, 200);
    assert.equal(job1.data.job.stage, 'DELIVERED');

    const passport1 = await apiJson(srv.baseUrl, mgrCookie, 'GET', `/api/jobs/${existingJob.id}/passport`);
    assert.equal(passport1.status, 200);
    assert.equal(passport1.data.displayNumber, 'JOB-2026-0001');
  } finally {
    await srv.close();
  }
});
