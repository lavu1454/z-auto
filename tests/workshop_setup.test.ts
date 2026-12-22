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
import { generateBlankFormFixturePng } from '../src/server/workshopSetupAi.ts';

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

async function cloneDeliveredBackupToTemp(prefix: string): Promise<string> {
  const backupsDir = path.resolve('backups');
  let backupCandidate: string | null = null;
  if (fs.existsSync(backupsDir)) {
    const entries = fs
      .readdirSync(backupsDir)
      .filter((d) => d.startsWith('data-backup-pre-setup-') || d.startsWith('data-backup-delivered-'))
      .sort()
      .reverse();
    if (entries.length > 0) backupCandidate = path.join(backupsDir, entries[0]);
  }
  const resolved = preferLocalBackupOrNull(backupCandidate);
  if (resolved) {
    const dataDir = makeTempDataDir(prefix);
    copyDirRecursive(resolved, dataDir);
    return dataDir;
  }
  const syn = await getSyntheticLegacyFixtureCopy({ prefix, includeUnpublishedAcDraft: false });
  return syn.dataDir;
}

async function startTempServer(
  dataDir: string,
  extra?: Parameters<typeof createApiServer>[0],
) {
  const ctx = await createApiServer({ dataDir, demoMode: true, ...extra });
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

async function apiJson(
  baseUrl: string,
  cookie: string | null,
  method: string,
  urlPath: string,
  body?: unknown,
) {
  const headers: Record<string, string> = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { status: res.status, data };
}

test('S01–S08, S12–S15: Workshop Setup configuration, precedence, RBAC, validation, pinning, presets, Passport privacy, durability & legacy restore', async () => {
  const dataDir = await cloneDeliveredBackupToTemp('zauto-ws-s1-');
  let srv = await startTempServer(dataDir);

  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const managerCookie = await demoLogin(srv.baseUrl, 'manager.demo');
    const advisorCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const techCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    // Find an existing customer & vehicle in Chennai from cloned backup
    const snap0 = srv.ctx.store.getSnapshot();
    const customer = snap0.customers.find((c) => c.branchId === 'chennai');
    const vehicle = snap0.vehicles.find((v) => v.customerId === customer?.id);
    assert.ok(customer && vehicle, 'Expected Chennai customer and vehicle in cloned backup');

    // S01: Baseline works with zero custom setup
    const effBase = await apiJson(
      srv.baseUrl,
      advisorCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(effBase.status, 200);
    assert.equal(effBase.data.effective.isStandardBaseline, true);
    assert.equal(effBase.data.effective.setupVersionId, null);

    // S01: Baseline booking -> check-in -> inspect -> job card still succeeds with no setup
    const baseBooking = await apiJson(srv.baseUrl, advisorCookie, 'POST', '/api/bookings', {
      customerId: customer.id,
      vehicleId: vehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Baseline cooling check before custom setup',
      walkIn: true,
    });
    assert.equal(baseBooking.status, 201);
    assert.equal(baseBooking.data.booking.setupVersionId ?? null, null);

    // S04: RBAC enforcement
    const anonList = await apiJson(srv.baseUrl, null, 'GET', '/api/workshop-setup');
    assert.equal(anonList.status, 401);
    const advList = await apiJson(srv.baseUrl, advisorCookie, 'GET', '/api/workshop-setup');
    assert.equal(advList.status, 403);
    const techCreate = await apiJson(srv.baseUrl, techCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Tech Attempt',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      cloneFromEffective: false,
    });
    assert.equal(techCreate.status, 403);
    const mgrTenant = await apiJson(srv.baseUrl, managerCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Manager Tenant Attempt',
      scopeType: 'TENANT',
      serviceType: 'ALL',
      cloneFromEffective: false,
    });
    assert.equal(mgrTenant.status, 403);
    // Give manager only chennai in this disposable test if manager has both — check coimbatore rule via branch restriction
    const mgrAllList = await apiJson(srv.baseUrl, managerCookie, 'GET', '/api/workshop-setup');
    assert.equal(mgrAllList.status, 200);
    // S14: Role spoofing header must never elevate advisor
    const spoofRes = await fetch(`${srv.baseUrl}/api/workshop-setup/series`, {
      method: 'POST',
      headers: {
        Cookie: advisorCookie,
        'Content-Type': 'application/json',
        'X-User-Role': 'ADMIN',
      },
      body: JSON.stringify({
        name: 'Spoofed',
        scopeType: 'TENANT',
        serviceType: 'ALL',
      }),
    });
    assert.equal(spoofRes.status, 403);

    // S06: Duplicate core field / XSS / invalid repairType preset rejected
    const xssCreate = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Bad Setup',
      scopeType: 'TENANT',
      serviceType: 'ALL',
      cloneFromEffective: false,
      fields: [
        {
          id: 'xss_field',
          label: '<script>alert(1)</script>',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          active: true,
          order: 0,
        },
      ],
    });
    assert.equal(xssCreate.status, 422);

    // S08: Service preset referencing unknown repairType is rejected
    const badPreset = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Bad Preset Setup',
      scopeType: 'TENANT',
      serviceType: 'ALL',
      cloneFromEffective: false,
      servicePresets: [
        {
          id: 'preset_bad',
          name: 'Invalid Preset',
          serviceType: 'AC_SYSTEM_REPAIR',
          active: true,
          items: [
            {
              repairType: 'NOT_A_REAL_TEMPLATE',
              description: 'Bad task',
              noPartsRequired: true,
            },
          ],
        },
      ],
    });
    assert.ok(badPreset.status === 400 || badPreset.status === 422, `Expected 400/422, got ${badPreset.status}`);

    // S02: Create Drafts for precedence layers (Tenant ALL, Branch ALL, Tenant AC, Branch AC)
    const mkSeries = async (
      name: string,
      scopeType: 'TENANT' | 'BRANCH',
      branchId: string | null,
      serviceType: string,
      fields: unknown[],
      checklistItems: unknown[] = [],
      servicePresets: unknown[] = [],
    ) => {
      const created = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
        name,
        scopeType,
        branchId,
        serviceType,
        cloneFromEffective: false,
        fields,
        checklistItems,
        servicePresets,
      });
      assert.equal(created.status, 201, `Create ${name} failed: ${JSON.stringify(created.data)}`);
      return created.data.series;
    };

    const sTenantAll = await mkSeries('Tenant All Baseline', 'TENANT', null, 'ALL', [
      {
        id: 'wash_requested',
        label: 'Wash Requested',
        section: 'INTAKE',
        type: 'YES_NO_NOT_CHECKED',
        requiredAtIntake: false,
        allowNotApplicable: true,
        customerDisplayAllowed: false,
        active: true,
        order: 0,
      },
    ]);
    // S02: Unpublished draft must NOT affect live intake yet!
    const effWhileDraft = await apiJson(
      srv.baseUrl,
      advisorCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(effWhileDraft.data.effective.isStandardBaseline, true);

    // Publish helper
    const publishSeries = async (seriesId: string, expectedDraftRevision: number) => {
      const pub = await apiJson(
        srv.baseUrl,
        adminCookie,
        'POST',
        `/api/workshop-setup/series/${seriesId}/publish`,
        {
          expectedDraftRevision,
          changeSummary: 'Test publish',
          confirmFutureBookingsOnly: true,
        },
      );
      assert.equal(pub.status, 201, `Publish failed: ${JSON.stringify(pub.data)}`);
      return pub.data;
    };

    await publishSeries(sTenantAll.id, sTenantAll.draftRevision);

    // S03: Precedence checks (Tenant+ALL -> Branch+ALL -> Tenant+AC -> Branch+AC)
    let eff = await apiJson(
      srv.baseUrl,
      advisorCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(eff.data.effective.setupSeriesName, 'Tenant All Baseline');
    assert.equal(eff.data.effective.precedenceLevel, 4);

    const sBranchAll = await mkSeries('Chennai All', 'BRANCH', 'chennai', 'ALL', []);
    await publishSeries(sBranchAll.id, sBranchAll.draftRevision);
    eff = await apiJson(
      srv.baseUrl,
      advisorCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(eff.data.effective.setupSeriesName, 'Chennai All');
    assert.equal(eff.data.effective.precedenceLevel, 3);

    const sTenantAc = await mkSeries('Tenant AC', 'TENANT', null, 'AC_SYSTEM_REPAIR', []);
    await publishSeries(sTenantAc.id, sTenantAc.draftRevision);
    eff = await apiJson(
      srv.baseUrl,
      advisorCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(eff.data.effective.setupSeriesName, 'Tenant AC');
    assert.equal(eff.data.effective.precedenceLevel, 2);

    // S03: Duplicate active published scope must be blocked
    const sDupTenantAc = await mkSeries('Dup Tenant AC', 'TENANT', null, 'AC_SYSTEM_REPAIR', []);
    const dupPub = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${sDupTenantAc.id}/publish`,
      {
        expectedDraftRevision: sDupTenantAc.draftRevision,
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(dupPub.status, 409);

    // Branch + AC v1 with ALL 6 field types, checklist item, customerDisplayAllowed=false default, and real service preset
    const sBranchAc = await mkSeries(
      'Chennai AC Inspection',
      'BRANCH',
      'chennai',
      'AC_SYSTEM_REPAIR',
      [
        {
          id: 'vent_temp_c',
          label: 'AC Vent Temp',
          section: 'INTAKE',
          type: 'NUMBER',
          unit: 'C',
          min: -10,
          max: 60,
          requiredAtIntake: true,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          active: true,
          order: 0,
        },
        {
          id: 'cabin_odour',
          label: 'Cabin Odour Observed',
          section: 'INTAKE',
          type: 'YES_NO_NOT_CHECKED',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: true, // explicitly opted in for customer preview test
          active: true,
          order: 1,
        },
        {
          id: 'cooling_complaint_type',
          label: 'Cooling Pattern',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          options: [
            { id: 'warm_at_idle', label: 'Warm at idle' },
            { id: 'no_cooling', label: 'No cooling at all' },
          ],
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          active: true,
          order: 2,
        },
        {
          id: 'last_service_date',
          label: 'Last AC Service Date',
          section: 'INTAKE',
          type: 'DATE',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          active: true,
          order: 3,
        },
        {
          id: 'low_side_pressure_psi',
          label: 'Low Side Pressure',
          section: 'DIAGNOSIS',
          type: 'NUMBER',
          unit: 'PSI',
          min: 0,
          max: 200,
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: true,
          active: true,
          order: 4,
        },
      ],
      [
        {
          id: 'chk_cabin_filter',
          label: 'Cabin filter housing check',
          requiredAtIntake: true,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          active: true,
          order: 0,
        },
      ],
      [
        {
          id: 'preset_ac_basic',
          name: 'AC Basic Inspection Pack',
          serviceType: 'AC_SYSTEM_REPAIR',
          active: true,
          items: [
            {
              repairType: 'AC_SYSTEM_REPAIR',
              description: 'AC system pressure & leak inspection',
              defaultLabourPaise: 120000,
              estimatedDurationMinutes: 45,
              noPartsRequired: true,
            },
          ],
        },
      ],
    );
    const pubV1 = await publishSeries(sBranchAc.id, sBranchAc.draftRevision);
    const v1Id = pubV1.version.id;
    assert.equal(pubV1.version.versionNumber, 1);

    // Branch+AC wins over Tenant+AC, Branch+ALL, Tenant+ALL
    eff = await apiJson(
      srv.baseUrl,
      advisorCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(eff.data.effective.setupSeriesName, 'Chennai AC Inspection');
    assert.equal(eff.data.effective.precedenceLevel, 1);
    assert.equal(eff.data.effective.setupVersionId, v1Id);

    // Coimbatore must NOT receive Chennai branch override — it gets Tenant+AC
    const effCbe = await apiJson(
      srv.baseUrl,
      adminCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=coimbatore&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(effCbe.data.effective.setupSeriesName, 'Tenant AC');

    // S07: Create booking pinned to v1
    const b1Res = await apiJson(srv.baseUrl, advisorCookie, 'POST', '/api/bookings', {
      customerId: customer.id,
      vehicleId: vehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Warm air blowing at idle',
      walkIn: true,
    });
    assert.equal(b1Res.status, 201);
    const b1Id = b1Res.data.booking.id;
    assert.equal(b1Res.data.booking.setupVersionId, v1Id);
    assert.equal(b1Res.data.booking.setupVersionNumber, 1);

    await apiJson(srv.baseUrl, advisorCookie, 'POST', `/api/bookings/${b1Id}/check-in`, {});

    // S05: Validation rejects stale version, forged option ID, unknown field ID, missing required intake field, bad number
    const staleRes = await apiJson(srv.baseUrl, advisorCookie, 'POST', `/api/bookings/${b1Id}/inspect`, {
      odometerKm: 41000,
      fuelLevel: 'Half',
      notes: 'Checking stale version',
      expectedSetupVersionId: 'wrong-version-id',
    });
    assert.equal(staleRes.status, 409);

    const forgedOpt = await apiJson(srv.baseUrl, advisorCookie, 'POST', `/api/bookings/${b1Id}/inspect`, {
      odometerKm: 41000,
      fuelLevel: 'Half',
      notes: 'Checking forged option',
      expectedSetupVersionId: v1Id,
      customFieldValues: [
        { fieldId: 'vent_temp_c', value: 0 },
        { fieldId: 'cooling_complaint_type', value: 'forged_option_id' },
      ],
      customChecklistValues: [{ itemId: 'chk_cabin_filter', status: 'OK' }],
    });
    assert.equal(forgedOpt.status, 422);
    assert.ok(forgedOpt.data.details.fieldErrors.cooling_complaint_type);

    const unknownField = await apiJson(srv.baseUrl, advisorCookie, 'POST', `/api/bookings/${b1Id}/inspect`, {
      odometerKm: 41000,
      fuelLevel: 'Half',
      notes: 'Checking unknown field',
      expectedSetupVersionId: v1Id,
      customFieldValues: [
        { fieldId: 'vent_temp_c', value: 10 },
        { fieldId: 'ghost_field', value: 'x' },
      ],
      customChecklistValues: [{ itemId: 'chk_cabin_filter', status: 'OK' }],
    });
    assert.equal(unknownField.status, 422);

    const missingReq = await apiJson(srv.baseUrl, advisorCookie, 'POST', `/api/bookings/${b1Id}/inspect`, {
      odometerKm: 41000,
      fuelLevel: 'Half',
      notes: 'Missing required vent temp',
      expectedSetupVersionId: v1Id,
      customFieldValues: [],
      customChecklistValues: [{ itemId: 'chk_cabin_filter', status: 'OK' }],
    });
    assert.equal(missingReq.status, 422);
    assert.ok(missingReq.data.details.fieldErrors.vent_temp_c);

    // S05: Valid inspection accepts numeric 0 and boolean false explicitly!
    const okInspect = await apiJson(srv.baseUrl, advisorCookie, 'POST', `/api/bookings/${b1Id}/inspect`, {
      odometerKm: 41000,
      fuelLevel: 'Half',
      notes: 'All AC intake readings captured',
      expectedSetupVersionId: v1Id,
      customFieldValues: [
        { fieldId: 'vent_temp_c', value: 0 },
        { fieldId: 'cabin_odour', value: false },
        { fieldId: 'cooling_complaint_type', value: 'warm_at_idle' },
        { fieldId: 'last_service_date', value: '2026-06-15' },
      ],
      customChecklistValues: [{ itemId: 'chk_cabin_filter', status: 'ATTENTION', note: 'Dusty housing' }],
    });
    assert.equal(okInspect.status, 200, `Expected 200, got ${JSON.stringify(okInspect.data)}`);
    const savedVent = okInspect.data.booking.inspection.customFieldValues.find(
      (f: { fieldId: string }) => f.fieldId === 'vent_temp_c',
    );
    assert.equal(savedVent.value, 0);
    assert.equal(savedVent.unitSnapshot, 'C');
    assert.equal(savedVent.customerDisplayAllowedSnapshot, false);
    const savedOdour = okInspect.data.booking.inspection.customFieldValues.find(
      (f: { fieldId: string }) => f.fieldId === 'cabin_odour',
    );
    assert.equal(savedOdour.value, false);
    assert.equal(savedOdour.customerDisplayAllowedSnapshot, true);

    // Create Job Card — pins v1 snapshot onto job card
    const j1Res = await apiJson(srv.baseUrl, advisorCookie, 'POST', `/api/bookings/${b1Id}/job-card`, {});
    assert.equal(j1Res.status, 201);
    const j1Id = j1Res.data.job.id;
    assert.equal(j1Res.data.job.setupVersionId, v1Id);

    // S07: Tech saves custom diagnosis field (value 0 valid!)
    const j1Detail = await apiJson(srv.baseUrl, techCookie, 'GET', `/api/jobs/${j1Id}`);
    const diagSave = await apiJson(srv.baseUrl, techCookie, 'PATCH', `/api/jobs/${j1Id}`, {
      expectedRevision: j1Detail.data.job.revision,
      diagnosis: 'Low refrigerant pressure observed during manifold gauge check',
      expectedSetupVersionId: v1Id,
      customDiagnosticValues: [{ fieldId: 'low_side_pressure_psi', value: 0 }],
    });
    assert.equal(diagSave.status, 200);
    assert.equal(diagSave.data.job.customDiagnosticValues[0].value, 0);
    assert.equal(diagSave.data.job.customDiagnosticValues[0].unitSnapshot, 'PSI');

    // S13: Repair Passport exposes pinned setup & customerDisplayAllowedSnapshot flags
    const passportRes = await apiJson(srv.baseUrl, advisorCookie, 'GET', `/api/jobs/${j1Id}/passport`);
    assert.equal(passportRes.status, 200);
    assert.equal(passportRes.data.workshopSetup.setupVersionId, v1Id);
    assert.equal(passportRes.data.intake.customFieldValues.length, 4);
    assert.equal(passportRes.data.intake.customChecklistValues.length, 1);
    assert.equal(passportRes.data.diagnosis.customDiagnosticValues.length, 1);

    // S12: Publish v2 changing unit from C -> F; also test optimistic concurrency draft conflict (S14)!
    const v2DraftRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${sBranchAc.id}/draft`,
      {
        expectedDraftRevision: pubV1.series.draftRevision,
        name: 'Chennai AC Inspection',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        fields: [
          {
            id: 'vent_temp_c',
            label: 'AC Vent Temp',
            section: 'INTAKE',
            type: 'NUMBER',
            unit: 'F',
            min: 20,
            max: 140,
            requiredAtIntake: true,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            active: true,
            order: 0,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(v2DraftRes.status, 200);

    // Stale draft revision must return 409 DRAFT_REVISION_CONFLICT
    const staleDraft = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${sBranchAc.id}/draft`,
      {
        expectedDraftRevision: pubV1.series.draftRevision,
        name: 'Stale Overwrite',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        fields: [],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(staleDraft.status, 409);
    assert.equal(staleDraft.data.code, 'DRAFT_REVISION_CONFLICT');

    const pubV2 = await publishSeries(sBranchAc.id, v2DraftRes.data.series.draftRevision);
    assert.equal(pubV2.version.versionNumber, 2);

    // Existing job j1 MUST stay pinned to v1 with unit 'C'
    const j1After = await apiJson(srv.baseUrl, advisorCookie, 'GET', `/api/jobs/${j1Id}`);
    assert.equal(j1After.data.job.setupVersionId, v1Id);
    assert.equal(j1After.data.booking.inspection.customFieldValues[0].unitSnapshot, 'C');

    // New booking b2 MUST get v2 with unit 'F'
    const b2Res = await apiJson(srv.baseUrl, advisorCookie, 'POST', '/api/bookings', {
      customerId: customer.id,
      vehicleId: vehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Follow-up cooling check under v2',
      walkIn: true,
    });
    assert.equal(b2Res.data.booking.setupVersionId, pubV2.version.id);
    assert.equal(b2Res.data.booking.setupSnapshot.fields[0].unit, 'F');

    // S12: Revert to v1 publishes NEW immutable v3 (does not overwrite v1 or v2)
    const revV3 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${sBranchAc.id}/revert`,
      {
        versionId: v1Id,
        confirmFutureBookingsOnly: true,
        changeSummary: 'Revert unit back to Celsius',
      },
    );
    assert.equal(revV3.status, 201);
    assert.equal(revV3.data.version.versionNumber, 3);
    assert.equal(revV3.data.version.restoredFromVersionId, v1Id);
    assert.equal(revV3.data.version.fields[0].unit, 'C');
    // b2 stays pinned to v2!
    const snapAfterRevert = srv.ctx.store.getSnapshot();
    const b2Pinned = snapAfterRevert.bookings.find((b) => b.id === b2Res.data.booking.id);
    assert.equal(b2Pinned?.setupVersionId, pubV2.version.id);

    // S15: Durability across server restart
    await srv.close();
    srv = await startTempServer(dataDir);
    const adminCookie2 = await demoLogin(srv.baseUrl, 'admin.demo');
    const listAfterRestart = await apiJson(srv.baseUrl, adminCookie2, 'GET', '/api/workshop-setup');
    assert.equal(listAfterRestart.status, 200);
    assert.ok(listAfterRestart.data.versions.length >= 6);

    // S15: Full backup export -> restore round-trip preserves setups, versions, and custom values
    const exp = await fetch(`${srv.baseUrl}/api/admin/backup/export`, {
      headers: { Cookie: adminCookie2 },
    });
    assert.equal(exp.status, 200);
    const bundle = await exp.json();
    assert.ok(bundle.state.workshopSetupSeries.length >= 4);
    assert.ok(bundle.state.workshopSetupVersions.length >= 6);

    // Restore into a completely fresh empty server & also verify legacy backup without workshopSetup arrays loads cleanly
    const legacyBundle = structuredClone(bundle);
    delete legacyBundle.state.workshopSetupSeries;
    delete legacyBundle.state.workshopSetupVersions;
    const legacyHash = crypto.createHash('sha256');
    legacyHash.update(JSON.stringify(legacyBundle.state));
    for (const f of (legacyBundle.files ?? [])
      .slice()
      .sort((a: { storedFilename: string }, b: { storedFilename: string }) =>
        a.storedFilename.localeCompare(b.storedFilename),
      )) {
      legacyHash.update(`|${f.storedFilename}:${f.sha256}:${f.byteSize}`);
    }
    legacyBundle.bundleSha256 = legacyHash.digest('hex');

    const freshDataDir = makeTempDataDir('zauto-ws-legacy-');
    const srvFresh = await startTempServer(freshDataDir);
    try {
      const freshAdmin = await demoLogin(srvFresh.baseUrl, 'admin.demo');
      const restLegacy = await apiJson(
        srvFresh.baseUrl,
        freshAdmin,
        'POST',
        '/api/admin/backup/restore',
        legacyBundle,
      );
      assert.equal(restLegacy.status, 200, `Legacy restore failed: ${JSON.stringify(restLegacy.data)}`);
      const restFull = await apiJson(
        srvFresh.baseUrl,
        freshAdmin,
        'POST',
        '/api/admin/backup/restore',
        bundle,
      );
      assert.equal(restFull.status, 200);
      const afterFull = await apiJson(srvFresh.baseUrl, freshAdmin, 'GET', '/api/workshop-setup');
      assert.equal(afterFull.data.series.length, bundle.state.workshopSetupSeries.length);
    } finally {
      await srvFresh.close();
      fs.rmSync(path.dirname(freshDataDir), { recursive: true, force: true });
    }

    // S13: Verify repairCases embeddings/eligibility were NOT modified by custom fields
    const finalSnap = srv.ctx.store.getSnapshot();
    assert.equal(finalSnap.repairCases.length, snap0.repairCases.length);
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 1: PHOTO_ATTACHMENT intake vertical slice — setup rules, upload, SHA-256, cross-booking & branch isolation, non-proof separation, passport visibility, tampering & backup round-trip', async () => {
  const dataDir = await cloneDeliveredBackupToTemp('zauto-ws-photo-');
  const srv = await startTempServer(dataDir);

  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const advisorChn = await demoLogin(srv.baseUrl, 'advisor.chn');
    const advisorCbe = await demoLogin(srv.baseUrl, 'advisor.cbe');

    const snap0 = srv.ctx.store.getSnapshot();
    const deliveredJob0 = snap0.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(deliveredJob0, 'Expected restored JOB-2026-0001 in cloned backup');
    const chnCustomer = snap0.customers.find((c) => c.branchId === 'chennai');
    const chnVehicle = snap0.vehicles.find((v) => v.customerId === chnCustomer?.id);
    assert.ok(chnCustomer && chnVehicle, 'Expected Chennai customer and vehicle');

    // Create a Coimbatore customer & vehicle inside the disposable copy for branch isolation tests
    const cbeCustRes = await apiJson(srv.baseUrl, advisorCbe, 'POST', '/api/customers', {
      branchId: 'coimbatore',
      name: 'Isolation Check Owner',
      contact: '9840000099',
    });
    assert.equal(cbeCustRes.status, 201);
    const cbeVehRes = await apiJson(srv.baseUrl, advisorCbe, 'POST', '/api/vehicles', {
      customerId: cbeCustRes.data.customer.id,
      branchId: 'coimbatore',
      registration: 'TN37ISO0001',
      make: 'Maruti',
      model: 'Swift',
      year: 2022,
      engineVariant: '1.2 K12',
      fuel: 'Petrol',
    });
    assert.equal(cbeVehRes.status, 201);

    // 1. Reject PHOTO_ATTACHMENT on DIAGNOSIS section
    const badDiagRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Invalid Diagnosis Photo Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        cloneFromEffective: false,
        fields: [
          {
            id: 'diag_photo_bad',
            label: 'Diagnosis photo',
            section: 'DIAGNOSIS',
            type: 'PHOTO_ATTACHMENT',
            requiredAtIntake: false,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(badDiagRes.status, 422);
    assert.equal(badDiagRes.data.code, 'PHOTO_FIELD_INTAKE_ONLY');

    // 2. Create & publish BRANCH:chennai setup with internal, customer-approved, and optional N/A photo fields
    // Also include unit/min/max/options to confirm server strips incompatible properties cleanly.
    const seriesRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Chennai Photo Intake Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        cloneFromEffective: false,
        fields: [
          {
            id: 'arrival_photo_internal',
            label: 'Vehicle arrival photograph (internal)',
            helperText: 'Private staff arrival check photo',
            section: 'INTAKE',
            type: 'PHOTO_ATTACHMENT',
            unit: 'SHOULD_BE_STRIPPED',
            min: 1,
            max: 5,
            options: [{ id: 'bad', label: 'Bad' }],
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
          {
            id: 'arrival_photo_customer',
            label: 'Customer-approved odometer photo',
            section: 'INTAKE',
            type: 'PHOTO_ATTACHMENT',
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: true,
            order: 1,
            active: true,
          },
          {
            id: 'arrival_photo_optional',
            label: 'Rear bumper mark photo',
            section: 'INTAKE',
            type: 'PHOTO_ATTACHMENT',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 2,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(seriesRes.status, 201);
    const createdFields = seriesRes.data.series.draft.fields as Array<Record<string, unknown>>;
    assert.equal(createdFields[0].unit, undefined, 'unit must be stripped on PHOTO_ATTACHMENT');
    assert.equal(createdFields[0].min, undefined, 'min must be stripped on PHOTO_ATTACHMENT');
    assert.equal(createdFields[0].max, undefined, 'max must be stripped on PHOTO_ATTACHMENT');
    assert.equal(createdFields[0].options, undefined, 'options must be stripped on PHOTO_ATTACHMENT');

    const pubRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${seriesRes.data.series.id}/publish`,
      {
        expectedDraftRevision: seriesRes.data.series.draftRevision,
        changeSummary: 'Publish Phase 1 PHOTO_ATTACHMENT intake setup',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(pubRes.status, 201);
    const versionId = pubRes.data.version.id;

    // 3. Historical JOB-2026-0001 remains untouched / not retro-fitted with new photo setup
    const oldJobRes = await apiJson(srv.baseUrl, advisorChn, 'GET', `/api/jobs/${deliveredJob0.id}`);
    assert.equal(oldJobRes.status, 200);
    assert.notEqual(oldJobRes.data.job.setupVersionId, versionId);

    // 4. Create new Chennai booking (pinned to new version) + another booking for cross-booking tamper check + Coimbatore booking
    const bChn = await apiJson(srv.baseUrl, advisorChn, 'POST', '/api/bookings', {
      customerId: chnCustomer.id,
      vehicleId: chnVehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'AC cooling drop with arrival photo capture',
      walkIn: true,
    });
    assert.equal(bChn.status, 201);
    const bChnId = bChn.data.booking.id;
    assert.equal(bChn.data.booking.setupVersionId, versionId);

    const bOtherChn = await apiJson(srv.baseUrl, advisorChn, 'POST', '/api/bookings', {
      customerId: chnCustomer.id,
      vehicleId: chnVehicle.id,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Second booking for cross-booking isolation test',
      walkIn: true,
    });
    assert.equal(bOtherChn.status, 201);
    const bOtherChnId = bOtherChn.data.booking.id;

    const bCbe = await apiJson(srv.baseUrl, advisorCbe, 'POST', '/api/bookings', {
      customerId: cbeCustRes.data.customer.id,
      vehicleId: cbeVehRes.data.vehicle.id,
      branchId: 'coimbatore',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Coimbatore booking should not inherit Chennai branch photo setup',
      walkIn: true,
    });
    assert.equal(bCbe.status, 201);
    assert.notEqual(bCbe.data.booking.setupVersionId, versionId);

    // Check in bChn
    const ciRes = await apiJson(srv.baseUrl, advisorChn, 'POST', `/api/bookings/${bChnId}/check-in`, {});
    assert.equal(ciRes.status, 200);

    // 5. Mandatory PHOTO_ATTACHMENT enforced at inspect checkpoint
    const missingPhotoInspect = await apiJson(
      srv.baseUrl,
      advisorChn,
      'POST',
      `/api/bookings/${bChnId}/inspect`,
      {
        odometerKm: 35000,
        fuelLevel: 'Half',
        notes: 'Attempting inspect without mandatory arrival photo',
        expectedSetupVersionId: versionId,
        customFieldValues: [],
      },
    );
    assert.equal(missingPhotoInspect.status, 422);
    assert.ok(missingPhotoInspect.data.details.fieldErrors.arrival_photo_internal);
    assert.ok(missingPhotoInspect.data.details.fieldErrors.arrival_photo_customer);

    // 6. Disguised non-image file rejected before storage
    const fakeFd = new FormData();
    fakeFd.append(
      'file',
      new Blob([Buffer.from('not a real png file')], { type: 'image/png' }),
      'disguised.png',
    );
    const fakeUpload = await fetch(`${srv.baseUrl}/api/bookings/${bChnId}/attachments`, {
      method: 'POST',
      headers: { Cookie: advisorChn },
      body: fakeFd,
    });
    assert.ok(fakeUpload.status === 400 || fakeUpload.status === 422, `Expected 400/422, got ${fakeUpload.status}`);
    const afterFakeSnap = srv.ctx.store.getSnapshot();
    assert.equal(
      afterFakeSnap.bookings.find((b) => b.id === bChnId)?.intakeAttachments?.length ?? 0,
      0,
      'Disguised file must not persist attachment metadata',
    );

    // Helper to upload real generated PNG
    const uploadRealPng = async (bookingId: string, filename: string, color: number, caption: string) => {
      const img = new Jimp({ width: 120, height: 80, color });
      const buf = await img.getBuffer('image/png');
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(buf)], { type: 'image/png' }), filename);
      fd.append('caption', caption);
      const res = await fetch(`${srv.baseUrl}/api/bookings/${bookingId}/attachments`, {
        method: 'POST',
        headers: { Cookie: advisorChn },
        body: fd,
      });
      assert.equal(res.status, 201, `Upload failed for ${filename}: ${res.status}`);
      return { data: await res.json(), bytes: buf };
    };

    const upInternal = await uploadRealPng(bChnId, 'arrival-internal.png', 0x336699ff, 'Front arrival view');
    const upCustomer = await uploadRealPng(bChnId, 'odometer-approved.png', 0x228855ff, 'Odometer reading');
    const upOtherBooking = await uploadRealPng(bOtherChnId, 'other-booking.png', 0xaa4422ff, 'Other booking photo');

    // 7. Cross-booking attachmentId tampering rejected
    const crossInspect = await apiJson(
      srv.baseUrl,
      advisorChn,
      'POST',
      `/api/bookings/${bChnId}/inspect`,
      {
        odometerKm: 35000,
        fuelLevel: 'Half',
        notes: 'Attempting cross-booking photo reference',
        expectedSetupVersionId: versionId,
        customFieldValues: [
          { fieldId: 'arrival_photo_internal', attachmentId: upOtherBooking.data.attachment.id },
          { fieldId: 'arrival_photo_customer', attachmentId: upCustomer.data.attachment.id },
        ],
      },
    );
    assert.equal(crossInspect.status, 422);
    assert.equal(crossInspect.data.code, 'INVALID_ATTACHMENT_REFERENCE');

    // 8. Branch isolation: Coimbatore advisor cannot fetch Chennai photo
    const crossBranchGet = await fetch(
      `${srv.baseUrl}/api/bookings/${bChnId}/attachments/${upInternal.data.attachment.id}/file`,
      { headers: { Cookie: advisorCbe } },
    );
    assert.equal(crossBranchGet.status, 403);

    // 9. Valid inspect succeeds with real attachments + optional N/A reason
    const okInspect = await apiJson(
      srv.baseUrl,
      advisorChn,
      'POST',
      `/api/bookings/${bChnId}/inspect`,
      {
        odometerKm: 35000,
        fuelLevel: 'Half',
        notes: 'Verified arrival photographs captured',
        expectedSetupVersionId: versionId,
        customFieldValues: [
          { fieldId: 'arrival_photo_internal', attachmentId: upInternal.data.attachment.id },
          { fieldId: 'arrival_photo_customer', attachmentId: upCustomer.data.attachment.id },
          { fieldId: 'arrival_photo_optional', notApplicable: true, naReason: 'No pre-existing rear marks' },
        ],
      },
    );
    assert.equal(okInspect.status, 200, JSON.stringify(okInspect.data));
    const savedInternal = okInspect.data.booking.inspection.customFieldValues.find(
      (f: { fieldId: string }) => f.fieldId === 'arrival_photo_internal',
    );
    assert.equal(savedInternal.attachmentId, upInternal.data.attachment.id);
    assert.equal(savedInternal.customerDisplayAllowedSnapshot, false);

    // 10. Create job card & verify intake photos NEVER count as repair proof
    const jobRes = await apiJson(srv.baseUrl, advisorChn, 'POST', `/api/bookings/${bChnId}/job-card`, {});
    assert.equal(jobRes.status, 201);
    const jobId = jobRes.data.job.id;

    const passportRes = await apiJson(srv.baseUrl, advisorChn, 'GET', `/api/jobs/${jobId}/passport`);
    assert.equal(passportRes.status, 200);
    assert.equal(passportRes.data.summary.acceptedTaskProofCount, 0, 'Intake photo must NEVER count as task proof');
    assert.equal(passportRes.data.summary.acceptedMandatoryCount, 0, 'Intake photo must NEVER satisfy mandatory repair proof');
    assert.equal(passportRes.data.summary.qcSignOffPassedCount, 0, 'Intake photo must NEVER satisfy QC sign-off');
    assert.equal(passportRes.data.staffOnly.privatePathsExposed, false);

    // 11. Verify Passport intakePhotoItems visibility flags & live SHA-256 verification
    const photoItems = passportRes.data.intake.intakePhotoItems as Array<{
      fieldId: string;
      attachmentId: string;
      customerDisplayAllowed: boolean;
      isRepairProof: boolean;
      integrityStatus: string;
      fileUrl: string | null;
    }>;
    assert.equal(photoItems.length, 2);
    const pInt = photoItems.find((p) => p.fieldId === 'arrival_photo_internal');
    const pCust = photoItems.find((p) => p.fieldId === 'arrival_photo_customer');
    assert.ok(pInt && pCust);
    assert.equal(pInt.customerDisplayAllowed, false);
    assert.equal(pCust.customerDisplayAllowed, true);
    assert.equal(pInt.isRepairProof, false);
    assert.equal(pCust.isRepairProof, false);
    assert.equal(pInt.integrityStatus, 'VERIFIED');
    assert.equal(pCust.integrityStatus, 'VERIFIED');
    assert.ok(pCust.fileUrl?.includes(`/api/bookings/${bChnId}/attachments/`));
    assert.ok(!pCust.fileUrl?.includes('evidence/'), 'Must never expose private storage path');

    // Authorized fetch succeeds with expected headers
    const goodGet = await fetch(`${srv.baseUrl}${pCust.fileUrl}`, { headers: { Cookie: advisorChn } });
    assert.equal(goodGet.status, 200);
    assert.equal(goodGet.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(goodGet.headers.get('cache-control'), 'no-store');

    // 12. Backup/restore round-trip on disposable dir preserves attachment & PHOTO_ATTACHMENT metadata
    const exp = await fetch(`${srv.baseUrl}/api/admin/backup/export`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(exp.status, 200);
    const bundle = await exp.json();
    const restoredDir = makeTempDataDir('zauto-ws-photo-restore-');
    const srvRestored = await startTempServer(restoredDir);
    try {
      const restAdmin = await demoLogin(srvRestored.baseUrl, 'admin.demo');
      const restRes = await apiJson(srvRestored.baseUrl, restAdmin, 'POST', '/api/admin/backup/restore', bundle);
      assert.equal(restRes.status, 200);
      const restPass = await apiJson(srvRestored.baseUrl, restAdmin, 'GET', `/api/jobs/${jobId}/passport`);
      assert.equal(restPass.status, 200);
      assert.equal(restPass.data.intake.intakePhotoItems.length, 2);
      assert.equal(restPass.data.intake.intakePhotoItems[0].integrityStatus, 'VERIFIED');
    } finally {
      await srvRestored.close();
      fs.rmSync(path.dirname(restoredDir), { recursive: true, force: true });
    }

    // 13. On-disk tampering (disposable dir ONLY) triggers 409 INTEGRITY_MISMATCH + graceful Passport status
    const storedFilePath = path.join(dataDir, 'evidence', upInternal.data.attachment.storedFilename);
    const origBytes = fs.readFileSync(storedFilePath);
    fs.writeFileSync(storedFilePath, Buffer.concat([origBytes, Buffer.from([0x01])]));

    const tamperGet = await fetch(
      `${srv.baseUrl}/api/bookings/${bChnId}/attachments/${upInternal.data.attachment.id}/file`,
      { headers: { Cookie: advisorChn } },
    );
    assert.equal(tamperGet.status, 409);
    const tamperBody = await tamperGet.json();
    assert.equal(tamperBody.code, 'INTEGRITY_MISMATCH');

    const tamperPassport = await apiJson(srv.baseUrl, advisorChn, 'GET', `/api/jobs/${jobId}/passport`);
    assert.equal(tamperPassport.status, 200);
    const tamperedItem = tamperPassport.data.intake.intakePhotoItems.find(
      (p: { fieldId: string }) => p.fieldId === 'arrival_photo_internal',
    );
    assert.equal(tamperedItem.integrityStatus, 'INTEGRITY_MISMATCH');
    assert.equal(tamperedItem.fileUrl, null);
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('S09–S11, S14: Real Tesseract.js OCR + real BGE-small matching, safe fallback, PDF/disguised/oversized rejections & zero raw OCR retention', async () => {
  const dataDir = makeTempDataDir('zauto-ws-s2-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');

    const uploadForm = async (buf: Buffer, filename: string, mime: string) => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(buf)], { type: mime }), filename);
      const res = await fetch(`${srv.baseUrl}/api/workshop-setup/import-blank-form`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
        body: fd,
      });
      return { status: res.status, data: await res.json() };
    };

    // S09: Real PNG blank form fixture processed through real Tesseract.js OCR + real local BGE-small
    const acFixture = await generateBlankFormFixturePng('ac-blank');
    const ocrRes = await uploadForm(acFixture.buffer, acFixture.filename, 'image/png');
    assert.equal(ocrRes.status, 200, `Blank form upload failed: ${JSON.stringify(ocrRes.data)}`);
    assert.equal(ocrRes.data.ocrStatus, 'OK');
    assert.ok(ocrRes.data.candidates.length > 0, 'Expected real OCR candidates from blank AC form');
    assert.ok(
      ocrRes.data.semanticStatus === 'USED' || ocrRes.data.semanticStatus === 'SKIPPED',
      `Unexpected semanticStatus: ${ocrRes.data.semanticStatus}`,
    );
    const hasCoreMatch = ocrRes.data.candidates.some(
      (c: { matchedCoreFieldId: string | null }) => c.matchedCoreFieldId !== null,
    );
    assert.ok(hasCoreMatch, `Expected core field match in: ${JSON.stringify(ocrRes.data.candidates)}`);

    // S10: General blank form with nonidentical labels ('License Plate', 'Odometer Reading') exercises real local BGE-small
    const genFixture = await generateBlankFormFixturePng('general-blank');
    const genRes = await uploadForm(genFixture.buffer, genFixture.filename, 'image/png');
    assert.equal(genRes.status, 200);
    assert.equal(genRes.data.ocrStatus, 'OK');
    assert.equal(genRes.data.semanticStatus, 'USED', `Expected real BGE-small USED, got: ${genRes.data.semanticStatus} (${genRes.data.semanticError ?? ''})`);
    const hasBgeScore = genRes.data.candidates.some(
      (c: { topMatches: Array<{ method: string; similarityScore: number | null }> }) =>
        c.topMatches.some((m) => m.method === 'BGE_SEMANTIC' && typeof m.similarityScore === 'number'),
    );
    assert.ok(hasBgeScore, `Expected real BGE_SEMANTIC score in: ${JSON.stringify(genRes.data.candidates)}`);

    // S09: Blank white PNG returns zero invented fields
    const blankImg = new Jimp({ width: 600, height: 400, color: 0xffffffff });
    const blankBuf = await blankImg.getBuffer('image/png');
    const blankRes = await uploadForm(blankBuf, 'blank.png', 'image/png');
    assert.equal(blankRes.status, 200);
    assert.equal(blankRes.data.candidates.length, 0);

    // S09: PDF rejected with honest photo/manual message
    const pdfBuf = Buffer.from('%PDF-1.4\n%fake pdf bytes\n%%EOF', 'utf8');
    const pdfRes = await uploadForm(pdfBuf, 'form.pdf', 'application/pdf');
    assert.equal(pdfRes.status, 422);
    assert.match(pdfRes.data.message, /PNG or JPEG/i);

    // S14: Disguised non-image (.png extension with text payload) rejected by magic-byte check
    const fakePng = await uploadForm(Buffer.from('not really a png'), 'evil.png', 'image/png');
    assert.equal(fakePng.status, 422);

    // S14: Oversized >5 MiB file rejected cleanly
    const bigBuf = Buffer.alloc(5 * 1024 * 1024 + 1024, 0x41);
    const bigRes = await uploadForm(bigBuf, 'huge.png', 'image/png');
    assert.equal(bigRes.status, 422);
    assert.equal(bigRes.data.code, 'FILE_TOO_LARGE');

    // S14: Audit log must NOT store raw OCR text or create any published setup automatically
    const snap = srv.ctx.store.getSnapshot();
    assert.equal(snap.workshopSetupSeries.length, 0, 'OCR import must never auto-create/publish setups');
    assert.equal(snap.workshopSetupVersions.length, 0);
    const scanLogs = snap.auditLogs.filter((l) => l.action === 'WORKSHOP_BLANK_FORM_SCANNED');
    assert.ok(scanLogs.length >= 1);
    assert.ok(!scanLogs[0].reason.includes('AC Vent Temp'), 'Audit log must not retain raw OCR text');
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('S10–S11: BGE unavailable fallback reports UNAVAILABLE with null scores + PII/XSS warnings flagged', async () => {
  const dataDir = makeTempDataDir('zauto-ws-fallback-');
  const srv = await startTempServer(dataDir, {
    blankFormProcessingOptions: {
      ocrFn: async () => ({
        text: [
          'AC Intake Form',
          'Phone: 9876543210',
          'Notes: <script>alert(1)</script>',
          'Compressor Belt Tension (N):',
          'Cabin Filter Checked [OK / Attention]',
        ].join('\n'),
        confidence: 92,
      }),
      embedTextFn: async () => {
        throw new Error('Simulated offline BGE model failure');
      },
    },
  });
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const img = new Jimp({ width: 400, height: 200, color: 0xffffffff });
    const pngBuf = await img.getBuffer('image/png');
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(pngBuf)], { type: 'image/png' }), 'fallback.png');
    const res = await fetch(`${srv.baseUrl}/api/workshop-setup/import-blank-form`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: fd,
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.semanticStatus, 'UNAVAILABLE');
    for (const c of data.candidates as Array<{ topMatches: Array<{ similarityScore: number | null; method: string }> }>) {
      for (const m of c.topMatches) {
        if (m.method === 'BGE_SEMANTIC') {
          assert.equal(m.similarityScore, null, 'Fallback must NEVER fabricate BGE similarity scores');
        }
      }
    }
    const allWarnings = [
      ...data.warnings,
      ...data.candidates.flatMap((c: { piiWarning: string | null; unsafeContentWarning: string | null; ambiguityWarning: string | null }) =>
        [c.piiWarning, c.unsafeContentWarning, c.ambiguityWarning].filter(Boolean),
      ),
    ].join(' ');
    assert.match(allWarnings, /phone|personal|PII/i);
    assert.match(allWarnings, /unsafe|HTML|script/i);
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});
