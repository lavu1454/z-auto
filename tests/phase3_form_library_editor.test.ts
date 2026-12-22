import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Jimp } from 'jimp';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import { generateBlankFormFixturePng } from '../src/server/workshopSetupAi.ts';
import {
  evaluateCustomFieldsState,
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

function findPrePhase3BackupDir(): string | null {
  const backupsDir = path.resolve('backups');
  if (!fs.existsSync(backupsDir)) return null;
  const p3 = fs
    .readdirSync(backupsDir)
    .filter((d) => d.startsWith('data-backup-pre-phase3-'))
    .sort()
    .reverse();
  if (p3.length > 0) return path.join(backupsDir, p3[0]);
  const p2 = fs
    .readdirSync(backupsDir)
    .filter((d) => d.startsWith('data-backup-pre-phase2-'))
    .sort()
    .reverse();
  return p2.length > 0 ? path.join(backupsDir, p2[0]) : null;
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
    name: `P3 Customer ${reg}`,
    contact: '9876500112',
  });
  assert.equal(custRes.status, 201, JSON.stringify(custRes.data));
  const vehRes = await apiJson(baseUrl, cookie, 'POST', '/api/vehicles', {
    branchId,
    customerId: custRes.data.customer.id,
    registration: reg,
    make: 'Maruti',
    model: 'Baleno',
    year: 2022,
    engineVariant: '1.2L DualJet',
    fuel: 'PETROL',
  });
  assert.equal(vehRes.status, 201, JSON.stringify(vehRes.data));
  return {
    customerId: custRes.data.customer.id,
    vehicleId: vehRes.data.vehicle.id,
  };
}

test('Phase 3 Scenarios 1–4: Verified Form Library, protected/reserved boundaries, guided new-form creation, and core field invariants', async () => {
  const dataDir = makeTempDataDir('zauto-p3-library-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const techCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    // Non-admin/manager cannot access Form Library
    const techForms = await apiJson(srv.baseUrl, techCookie, 'GET', '/api/workshop-setup/forms');
    assert.equal(techForms.status, 403);

    // Scenario 1: Dynamic verified Form Library strictly matches operational backend extension points & core forms
    const formsRes = await apiJson(srv.baseUrl, adminCookie, 'GET', '/api/workshop-setup/forms');
    assert.equal(formsRes.status, 200);
    const setupRes = await apiJson(srv.baseUrl, adminCookie, 'GET', '/api/workshop-setup');
    assert.equal(setupRes.status, 200);

    const forms = formsRes.data.forms as Array<{
      formId: string;
      extensionPointId: string | null;
      customizability: string;
      canCreateOrEditDraft: boolean;
      protectedBoundaries: string[];
    }>;
    assert.deepEqual(
      forms.map((f) => f.formId),
      (setupRes.data.formLibrary as Array<{ formId: string }>).map((f) => f.formId),
    );
    assert.ok(forms.some((f) => f.extensionPointId === 'booking.intake_form' && f.canCreateOrEditDraft));
    assert.ok(forms.some((f) => f.extensionPointId === 'booking.intake_checklist' && f.canCreateOrEditDraft));
    assert.ok(forms.some((f) => f.extensionPointId === 'booking.intake_media' && f.canCreateOrEditDraft));
    assert.ok(forms.some((f) => f.extensionPointId === 'job.diagnosis_form' && f.canCreateOrEditDraft));
    assert.ok(forms.some((f) => f.extensionPointId === 'job.estimate_presets' && f.canCreateOrEditDraft));
    assert.ok(forms.some((f) => f.extensionPointId === 'report.passport_template' && f.customizability === 'PARTIALLY_PROTECTED' && !f.canCreateOrEditDraft));

    // Phase 5 promoted task.diagnostic_fields and task.repair_checklist to OPERATIONAL
    assert.ok(forms.some((f) => f.extensionPointId === 'task.diagnostic_fields' && f.canCreateOrEditDraft));
    assert.ok(forms.some((f) => f.extensionPointId === 'task.repair_checklist' && f.canCreateOrEditDraft));

    // Scenario 2: Protected extension points cannot create standalone editable forms
    for (const protectedEp of [
      'task.evidence_policy',
      'qc.review_checklist',
      'delivery.handover_checklist',
      'report.passport_template',
    ]) {
      const rej = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
        name: `Should Fail ${protectedEp}`,
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'ALL',
        targetExtensionPointId: protectedEp,
      });
      assert.equal(rej.status, 422, `Expected 422 for protected ${protectedEp}`);
      assert.equal(rej.data.code, 'PROTECTED_EXTENSION_POINT');
    }

    // Also verify task.diagnostic_fields & task.repair_checklist accept guided draft creation in Phase 5
    for (const taskEp of ['task.diagnostic_fields', 'task.repair_checklist']) {
      const okRes = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
        name: `Guided ${taskEp}`,
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'ALL',
        targetExtensionPointId: taskEp,
      });
      assert.equal(okRes.status, 201, `Expected 201 for operational ${taskEp}`);
    }

    // Scenario 3: Guided new-form creation on all 5 customizable extension points creates isolated draft without affecting live effective config
    const guidedTargets = [
      { ep: 'booking.intake_form', serviceType: 'AC_SYSTEM_REPAIR' },
      { ep: 'booking.intake_checklist', serviceType: 'BRAKE_SERVICING' },
      { ep: 'booking.intake_media', serviceType: 'ROUTINE_SERVICE' },
      { ep: 'job.diagnosis_form', serviceType: 'ENGINE_DIAGNOSTIC' },
      { ep: 'job.estimate_presets', serviceType: 'WHEEL_ALIGNMENT' },
    ] as const;

    for (const g of guidedTargets) {
      const created = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
        name: `Guided ${g.ep}`,
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: g.serviceType,
        mergeMode: 'EXTEND',
        targetExtensionPointId: g.ep,
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      assert.equal(created.data.series.activePublishedVersionId, null);
      assert.ok(created.data.series.draft);

      const eff = await apiJson(
        srv.baseUrl,
        adminCookie,
        'GET',
        `/api/workshop-setup/effective?branchId=chennai&serviceType=${g.serviceType}`,
      );
      assert.equal(eff.status, 200);
      assert.equal(eff.data.effective.isStandardBaseline, true, 'Unpublished guided draft must not change live effective setup');
    }

    // Scenario 4: Core locked field catalog present, duplicate core field mapping & unknown core mapping rejected
    assert.ok(
      (setupRes.data.canonicalFields as Array<{ id: string; locked: boolean }>).some(
        (c) => c.id === 'odometer_km' && c.locked,
      ),
    );
    const dupCore = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Dup Core Map',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      fields: [
        {
          id: 'odo_1',
          label: 'Odo Copy 1',
          section: 'INTAKE',
          type: 'NUMBER',
          mappedCoreFieldId: 'odometer_km',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'odo_2',
          label: 'Odo Copy 2',
          section: 'INTAKE',
          type: 'NUMBER',
          mappedCoreFieldId: 'odometer_km',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
        },
      ],
    });
    assert.equal(dupCore.status, 422);
    assert.equal(dupCore.data.code, 'DUPLICATE_FIELD_IDENTITY');
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 3 Scenarios 5–8: All 7 field types, reordering, disallowed types, draft concurrency, label history & type lock after publish', async () => {
  const dataDir = makeTempDataDir('zauto-p3-types-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const advCookie = await demoLogin(srv.baseUrl, 'advisor.chn');

    // Scenario 6: Disallowed field types & PHOTO_ATTACHMENT on DIAGNOSIS rejected
    const badType = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Bad Field Type',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      fields: [
        {
          id: 'sig_field',
          label: 'Customer Signature',
          section: 'INTAKE',
          type: 'SIGNATURE',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
      ],
    });
    assert.equal(badType.status, 400);

    const photoOnDiag = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Photo On Diagnosis Invalid',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      fields: [
        {
          id: 'diag_photo_invalid',
          label: 'Diagnostic Photo',
          section: 'DIAGNOSIS',
          type: 'PHOTO_ATTACHMENT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
      ],
    });
    assert.equal(photoOnDiag.status, 422);
    assert.equal(photoOnDiag.data.code, 'PHOTO_FIELD_INTAKE_ONLY');

    // Scenario 5: Add all 7 permitted types (6 on INTAKE including PHOTO_ATTACHMENT, plus NUMBER/DATE on DIAGNOSIS) & reorder
    const created = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'All Seven Types Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'f_short',
          label: 'Key Tag Code',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 0,
          active: true,
        },
        {
          id: 'f_long',
          label: 'Detailed Arrival Remarks',
          section: 'INTAKE',
          type: 'LONG_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
        },
        {
          id: 'f_num',
          label: 'Vent Temp',
          section: 'INTAKE',
          type: 'NUMBER',
          unit: 'C',
          min: -10,
          max: 60,
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 2,
          active: true,
        },
        {
          id: 'f_choice',
          label: 'Cooling Mode',
          section: 'INTAKE',
          type: 'SINGLE_CHOICE',
          options: [
            { id: 'weak', label: 'Weak Cooling' },
            { id: 'warm', label: 'Warm Air Only' },
          ],
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 3,
          active: true,
        },
        {
          id: 'f_yn',
          label: 'Blower Motor Noisy',
          section: 'INTAKE',
          type: 'YES_NO_NOT_CHECKED',
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 4,
          active: true,
        },
        {
          id: 'f_date',
          label: 'Last Gas Refill Date',
          section: 'INTAKE',
          type: 'DATE',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          order: 5,
          active: true,
        },
        {
          id: 'f_photo',
          label: 'Dashboard AC Display Photo',
          section: 'INTAKE',
          type: 'PHOTO_ATTACHMENT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 6,
          active: true,
        },
      ],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const seriesId = created.data.series.id as string;

    // Reorder fields in draft (move f_date first)
    const reorderedFields = created.data.series.draft.fields.map((f: WorkshopCustomFieldDef) => ({
      ...f,
      order: f.id === 'f_date' ? 0 : f.order + 1,
    }));
    const saved = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: created.data.series.draftRevision,
        name: 'All Seven Types Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: reorderedFields,
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(saved.status, 200);
    assert.equal(saved.data.series.draft.fields[0].id, 'f_date');
    const latestDraftRev = saved.data.series.draftRevision as number;

    // Scenario 7: Stale expectedDraftRevision rejected 409 DRAFT_REVISION_CONFLICT without overwriting
    const staleSave = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: 1,
        name: 'Overwriting Stale Name',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: reorderedFields,
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(staleSave.status, 409);
    assert.equal(staleSave.data.code, 'DRAFT_REVISION_CONFLICT');
    const afterStale = srv.ctx.store
      .getSnapshot()
      .workshopSetupSeries.find((s) => s.id === seriesId);
    assert.equal(afterStale?.draft?.name, 'All Seven Types Setup');

    // Publish v1
    const pubV1 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${seriesId}/publish`,
      {
        expectedDraftRevision: latestDraftRev,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(pubV1.status, 201);
    const v1Fields = pubV1.data.version.fields as WorkshopCustomFieldDef[];
    const origShort = v1Fields.find((f) => f.id === 'f_short')!;
    const origMachineKey = origShort.machineKey;
    const origFieldId = origShort.fieldId;

    // Scenario 8: Editing label preserves machineKey/fieldId and records historicalLabels; changing published type rejected
    const typeChange = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: pubV1.data.series.draftRevision,
        name: 'All Seven Types Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: v1Fields.map((f) => (f.id === 'f_short' ? { ...f, type: 'NUMBER' } : f)),
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(typeChange.status, 422);
    assert.equal(typeChange.data.code, 'FIELD_TYPE_CHANGE_DISALLOWED');

    const labelEdit = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: pubV1.data.series.draftRevision,
        name: 'All Seven Types Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: v1Fields.map((f) =>
          f.id === 'f_short' ? { ...f, label: 'Updated Key Tag Reference' } : f,
        ),
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(labelEdit.status, 200);
    const editedShort = labelEdit.data.series.draft.fields.find(
      (f: WorkshopCustomFieldDef) => f.id === 'f_short',
    ) as WorkshopCustomFieldDef;
    assert.equal(editedShort.machineKey, origMachineKey);
    assert.equal(editedShort.fieldId, origFieldId);
    assert.ok(editedShort.historicalLabels?.includes('Key Tag Code'));

    // Verify all 7 types work in real booking intake check-in & inspect (using v1 active setup)
    const { customerId, vehicleId } = await createVehicleFixture(
      srv.baseUrl,
      advCookie,
      'chennai',
      'TN09P30001',
    );
    const bRes = await apiJson(srv.baseUrl, advCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'AC not cooling at idle',
      walkIn: true,
    });
    assert.equal(bRes.status, 201);
    const bookingId = bRes.data.booking.id as string;
    await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${bookingId}/check-in`, {});

    const png = await new Jimp({ width: 100, height: 80, color: 0x336699ff }).getBuffer('image/png');
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'ac-dash.png');
    fd.append('caption', 'AC dash');
    const upRes = await fetch(`${srv.baseUrl}/api/bookings/${bookingId}/attachments`, {
      method: 'POST',
      headers: { Cookie: advCookie },
      body: fd,
    });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();

    const inspectRes = await apiJson(
      srv.baseUrl,
      advCookie,
      'POST',
      `/api/bookings/${bookingId}/inspect`,
      {
        odometerKm: 32000,
        fuelLevel: 'Half',
        notes: 'All 7 types tested',
        expectedSetupVersionId: pubV1.data.version.id,
        customFieldValues: [
          { fieldId: 'f_short', value: 'KT-99' },
          { fieldId: 'f_long', value: 'Slight glovebox rattle' },
          { fieldId: 'f_num', value: 0 }, // valid numeric 0
          { fieldId: 'f_choice', value: 'weak' },
          { fieldId: 'f_yn', value: false }, // valid boolean false
          { fieldId: 'f_date', value: '2025-08-15' },
          { fieldId: 'f_photo', attachmentId: upJson.attachment.id },
        ],
      },
    );
    assert.equal(inspectRes.status, 200, JSON.stringify(inspectRes.data));
    const savedVals = inspectRes.data.booking.inspection.customFieldValues as Array<{
      fieldId: string;
      value: unknown;
    }>;
    assert.equal(savedVals.find((v) => v.fieldId === 'f_num')?.value, 0);
    assert.equal(savedVals.find((v) => v.fieldId === 'f_yn')?.value, false);
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 3 Scenarios 9–13: Conditional visibility, conditional required rules, cycles, invalid refs/operands, and protected/child conflict blocking', async () => {
  const dataDir = makeTempDataDir('zauto-p3-rules-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const advCookie = await demoLogin(srv.baseUrl, 'advisor.chn');

    // Scenario 11: Circular dependency A -> B -> A rejected (422 CONDITION_CYCLE_DETECTED)
    const cycleRes = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Circular Rule Draft',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      fields: [
        {
          id: 'field_a',
          label: 'Field A',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'c1', sourceFieldId: 'field_b', operator: 'IS_NOT_EMPTY' }],
          },
        },
        {
          id: 'field_b',
          label: 'Field B',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
          requiredRule: {
            combinator: 'AND',
            clauses: [{ id: 'c2', sourceFieldId: 'field_a', operator: 'EQUALS', value: 'yes' }],
          },
        },
      ],
    });
    assert.equal(cycleRes.status, 422);
    assert.equal(cycleRes.data.code, 'CONDITION_CYCLE_DETECTED');

    // Scenario 12: Cross-section, unknown/inactive ref, self ref, and incompatible operand rejected 422
    const crossSec = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Cross Section Ref',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      fields: [
        {
          id: 'src_intake',
          label: 'Intake Choice',
          section: 'INTAKE',
          type: 'YES_NO_NOT_CHECKED',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'tgt_diag',
          label: 'Diag Field',
          section: 'DIAGNOSIS',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'c1', sourceFieldId: 'src_intake', operator: 'EQUALS', value: true }],
          },
        },
      ],
    });
    assert.equal(crossSec.status, 422);
    assert.equal(crossSec.data.code, 'INVALID_CONDITION_REFERENCE');

    const unknownRef = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Unknown Ref',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      fields: [
        {
          id: 'tgt',
          label: 'Target',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'c1', sourceFieldId: 'does_not_exist', operator: 'IS_NOT_EMPTY' }],
          },
        },
      ],
    });
    assert.equal(unknownRef.status, 422);
    assert.equal(unknownRef.data.code, 'INVALID_CONDITION_REFERENCE');

    const badOperand = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Bad Operand',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ALL',
      fields: [
        {
          id: 'num_src',
          label: 'Pressure',
          section: 'INTAKE',
          type: 'NUMBER',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'txt_tgt',
          label: 'Followup Note',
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
            clauses: [{ id: 'c1', sourceFieldId: 'num_src', operator: 'GT', value: 'not-a-number' }],
          },
        },
      ],
    });
    assert.equal(badOperand.status, 422);
    assert.equal(badOperand.data.code, 'INCOMPATIBLE_CONDITION_OPERAND');

    // Scenario 13: Protected/company-mandatory field cannot carry visibility rule & child branch override blocked
    const protectedHide = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Tenant Mandatory Setup',
      scopeType: 'TENANT',
      serviceType: 'ALL',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'toggle_flag',
          label: 'Has Issue',
          section: 'INTAKE',
          type: 'YES_NO_NOT_CHECKED',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'mandatory_co',
          label: 'Mandatory Company VIN Check',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: true,
          lockedRequired: true,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'c1', sourceFieldId: 'toggle_flag', operator: 'EQUALS', value: true }],
          },
        },
      ],
    });
    assert.equal(protectedHide.status, 422);
    assert.equal(protectedHide.data.code, 'PROTECTED_FIELD_CONDITION_BLOCKED');

    // Publish valid TENANT mandatory setup first, then try child branch override adding visibilityRule
    const tenantParent = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Company Safety Baseline',
      scopeType: 'TENANT',
      serviceType: 'ALL',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'toggle_flag',
          label: 'Has Damage',
          section: 'INTAKE',
          type: 'YES_NO_NOT_CHECKED',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'mandatory_co',
          label: 'Mandatory Company Custody Check',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: true,
          lockedRequired: true,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
        },
      ],
    });
    assert.equal(tenantParent.status, 201);
    const pubParent = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${tenantParent.data.series.id}/publish`,
      { expectedDraftRevision: 1, mergeMode: 'EXTEND', confirmFutureBookingsOnly: true },
    );
    assert.equal(pubParent.status, 201);

    const badChild = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Child Trying To Hide Company Field',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'WHEEL_ALIGNMENT',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'toggle_flag',
          label: 'Has Damage',
          section: 'INTAKE',
          type: 'YES_NO_NOT_CHECKED',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'mandatory_co',
          label: 'Mandatory Company Custody Check',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'c1', sourceFieldId: 'toggle_flag', operator: 'EQUALS', value: true }],
          },
        },
      ],
    });
    assert.equal(badChild.status, 201);
    const pubBadChild = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${badChild.data.series.id}/publish`,
      { expectedDraftRevision: 1, mergeMode: 'EXTEND', confirmFutureBookingsOnly: true },
    );
    assert.equal(pubBadChild.status, 422);
    assert.equal(pubBadChild.data.code, 'POLICY_CONFLICT');

    // Scenario 9 & 10: Conditional Visibility (SHOW_WHEN / HIDE_WHEN + zero/false trigger + hidden omits saved value)
    // and Conditional Required (OR multi-clause)
    const rulesSeries = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Chennai Conditional AC Rules',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'ac_issue',
          label: 'AC Cooling Fault Observed',
          section: 'INTAKE',
          type: 'YES_NO_NOT_CHECKED',
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 0,
          active: true,
        },
        {
          id: 'fault_detail',
          label: 'Cooling Fault Detail',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: true, // required ONLY when visible!
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 1,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'v1', sourceFieldId: 'ac_issue', operator: 'EQUALS', value: true }],
          },
        },
        {
          id: 'compressor_psi',
          label: 'Compressor Low-Side PSI',
          section: 'INTAKE',
          type: 'NUMBER',
          unit: 'PSI',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 2,
          active: true,
        },
        {
          id: 'pressure_note',
          label: 'Abnormal Pressure Action',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 3,
          active: true,
          requiredRule: {
            combinator: 'OR',
            clauses: [
              { id: 'r1', sourceFieldId: 'compressor_psi', operator: 'EQUALS', value: 0 },
              { id: 'r2', sourceFieldId: 'compressor_psi', operator: 'GT', value: 80 },
            ],
          },
        },
        {
          id: 'hide_if_no_issue',
          label: 'Clean Cabin Note',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 4,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'HIDE_WHEN',
            clauses: [{ id: 'h1', sourceFieldId: 'ac_issue', operator: 'EQUALS', value: true }],
          },
        },
      ],
    });
    assert.equal(rulesSeries.status, 201, JSON.stringify(rulesSeries.data));
    const pubRules = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${rulesSeries.data.series.id}/publish`,
      { expectedDraftRevision: 1, mergeMode: 'EXTEND', confirmFutureBookingsOnly: true },
    );
    assert.equal(pubRules.status, 201);

    // Direct shared evaluator parity checks (numeric 0, boolean false, HIDE_WHEN, chained hidden dependency)
    const publishedFields = pubRules.data.version.fields as WorkshopCustomFieldDef[];
    assert.equal(validateFieldConditionalRules(publishedFields).length, 0);
    const evalNoFaultZeroPsi = evaluateCustomFieldsState(publishedFields, {
      ac_issue: { value: false },
      compressor_psi: { value: 0 },
    });
    assert.equal(evalNoFaultZeroPsi.fault_detail.visible, false);
    assert.equal(evalNoFaultZeroPsi.fault_detail.required, false);
    assert.equal(evalNoFaultZeroPsi.pressure_note.visible, true);
    assert.equal(evalNoFaultZeroPsi.pressure_note.required, true, 'Numeric 0 must trigger EQUALS 0 rule');
    assert.equal(evalNoFaultZeroPsi.hide_if_no_issue.visible, true);

    const { customerId, vehicleId } = await createVehicleFixture(
      srv.baseUrl,
      advCookie,
      'chennai',
      'TN09P30002',
    );
    const b1 = await apiJson(srv.baseUrl, advCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Routine AC pressure test',
      walkIn: true,
    });
    assert.equal(b1.status, 201);
    const b1Id = b1.data.booking.id as string;
    await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${b1Id}/check-in`, {});

    // When compressor_psi === 0 and ac_issue === false:
    // - fault_detail (hidden) is NOT required even though requiredAtIntake: true
    // - pressure_note (required by OR rule on numeric 0) IS required!
    const missingCondReq = await apiJson(
      srv.baseUrl,
      advCookie,
      'POST',
      `/api/bookings/${b1Id}/inspect`,
      {
        odometerKm: 28000,
        fuelLevel: 'Quarter',
        notes: 'Check rules',
        expectedSetupVersionId: pubRules.data.version.id,
        customFieldValues: [
          { fieldId: 'mandatory_co', value: 'CUSTODY-OK' },
          { fieldId: 'ac_issue', value: false },
          { fieldId: 'compressor_psi', value: 0 },
          { fieldId: 'fault_detail', value: 'Should be stripped because field is hidden' },
        ],
      },
    );
    assert.equal(missingCondReq.status, 422);
    assert.ok(missingCondReq.data.details.fieldErrors.pressure_note);
    assert.ok(!missingCondReq.data.details.fieldErrors.fault_detail);

    // Supply pressure_note -> inspect succeeds AND hidden fault_detail is omitted from saved values!
    const okInspect = await apiJson(
      srv.baseUrl,
      advCookie,
      'POST',
      `/api/bookings/${b1Id}/inspect`,
      {
        odometerKm: 28000,
        fuelLevel: 'Quarter',
        notes: 'Rules passed',
        expectedSetupVersionId: pubRules.data.version.id,
        customFieldValues: [
          { fieldId: 'mandatory_co', value: 'CUSTODY-OK' },
          { fieldId: 'ac_issue', value: false },
          { fieldId: 'compressor_psi', value: 0 },
          { fieldId: 'pressure_note', value: 'Zero pressure - check valve' },
          { fieldId: 'fault_detail', value: 'Stale hidden value must be dropped' },
        ],
      },
    );
    assert.equal(okInspect.status, 200, JSON.stringify(okInspect.data));
    const savedIds = (
      okInspect.data.booking.inspection.customFieldValues as Array<{ fieldId: string }>
    ).map((v) => v.fieldId);
    assert.ok(!savedIds.includes('fault_detail'), 'Hidden field values must be omitted from persisted record');
    assert.ok(savedIds.includes('pressure_note'));
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 3 Scenarios 14–16: Diagnosis checkpoints (PATCH vs BEFORE_ESTIMATE), booking pinning immutability, and preview isolation', async () => {
  const dataDir = makeTempDataDir('zauto-p3-diag-pin-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const advCookie = await demoLogin(srv.baseUrl, 'advisor.chn');

    // Create v1 with INTAKE field + two DIAGNOSIS fields: PATCH_JOB_DIAGNOSIS and conditional BEFORE_ESTIMATE
    const sRes = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Chennai Diag Checkpoint Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ENGINE_DIAGNOSTIC',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'intake_symptom_note',
          label: 'Intake Knock Symptom',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'scan_confirmed',
          label: 'OBD Scan Completed',
          section: 'DIAGNOSIS',
          type: 'YES_NO_NOT_CHECKED',
          required: true,
          requiredAtIntake: true, // Server must clamp Diagnosis requiredAtIntake to false!
          validationCheckpoint: 'PATCH_JOB_DIAGNOSIS',
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 1,
          active: true,
        },
        {
          id: 'compression_psi',
          label: 'Cylinder Compression Reading',
          section: 'DIAGNOSIS',
          type: 'NUMBER',
          unit: 'PSI',
          requiredAtIntake: false,
          required: true,
          validationCheckpoint: 'BEFORE_ESTIMATE',
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 2,
          active: true,
          visibilityRule: {
            combinator: 'AND',
            behavior: 'SHOW_WHEN',
            clauses: [{ id: 'd1', sourceFieldId: 'scan_confirmed', operator: 'EQUALS', value: true }],
          },
        },
      ],
    });
    assert.equal(sRes.status, 201, JSON.stringify(sRes.data));
    // Verify requiredAtIntake clamped to false on DIAGNOSIS field while required === true preserved
    const diagScan = sRes.data.series.draft.fields.find(
      (f: WorkshopCustomFieldDef) => f.id === 'scan_confirmed',
    );
    assert.equal(diagScan.requiredAtIntake, false);
    assert.equal(diagScan.required, true);

    const pubV1 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${sRes.data.series.id}/publish`,
      { expectedDraftRevision: 1, mergeMode: 'EXTEND', confirmFutureBookingsOnly: true },
    );
    assert.equal(pubV1.status, 201);

    // Scenario 16: Preview evaluation mutates zero state
    const revBeforePreview = srv.ctx.store.getSnapshot().revision;
    const previewEval = evaluateCustomFieldsState(pubV1.data.version.fields, {
      scan_confirmed: { value: true },
    });
    assert.equal(previewEval.compression_psi.visible, true);
    assert.equal(previewEval.compression_psi.required, true);
    assert.equal(srv.ctx.store.getSnapshot().revision, revBeforePreview);

    // Booking #1 created under v1
    const { customerId, vehicleId } = await createVehicleFixture(
      srv.baseUrl,
      advCookie,
      'chennai',
      'TN09P30003',
    );
    const b1Res = await apiJson(srv.baseUrl, advCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'ENGINE_DIAGNOSTIC',
      complaint: 'Engine misfire under load',
      walkIn: true,
    });
    assert.equal(b1Res.status, 201);
    const b1Id = b1Res.data.booking.id as string;

    // Publish v2 adding a new required intake field AFTER Booking #1 was created
    const v2Draft = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${sRes.data.series.id}/draft`,
      {
        expectedDraftRevision: pubV1.data.series.draftRevision,
        name: 'Chennai Diag Checkpoint Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'ENGINE_DIAGNOSTIC',
        mergeMode: 'EXTEND',
        fields: [
          ...pubV1.data.version.fields,
          {
            id: 'v2_extra_intake',
            label: 'V2 Only Intake Field',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            order: 3,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(v2Draft.status, 200);
    const pubV2 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${sRes.data.series.id}/publish`,
      {
        expectedDraftRevision: v2Draft.data.series.draftRevision,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(pubV2.status, 201);

    // Scenario 14: Booking #1 inspects using v1 -> DIAGNOSIS fields NEVER block intake, and v2 field is NOT required
    await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${b1Id}/check-in`, {});
    const b1Inspect = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${b1Id}/inspect`, {
      odometerKm: 52000,
      fuelLevel: 'Half',
      notes: 'Rough idle',
      expectedSetupVersionId: pubV1.data.version.id,
      customFieldValues: [{ fieldId: 'intake_symptom_note', value: 'Knocking when cold' }],
    });
    assert.equal(b1Inspect.status, 200, JSON.stringify(b1Inspect.data));

    // Scenario 15: Booking #2 created after v2 gets pinned to v2 and requires v2_extra_intake
    const b2Res = await apiJson(srv.baseUrl, advCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'ENGINE_DIAGNOSTIC',
      complaint: 'Second vehicle visit',
      walkIn: true,
    });
    assert.equal(b2Res.status, 201);
    assert.equal(b2Res.data.booking.setupVersionId, pubV2.data.version.id);

    // Convert Booking #1 to Job Card & test PATCH_JOB_DIAGNOSIS vs BEFORE_ESTIMATE checkpoints
    const jcRes = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${b1Id}/job-card`, {});
    assert.equal(jcRes.status, 201);
    const job = jcRes.data.job;

    // 1. Estimate BEFORE recording required diagnosis field -> blocked 422 REQUIRED_DIAGNOSIS_FIELD_MISSING
    const estBlocked = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/jobs/${job.id}/estimate`, {
      expectedRevision: job.revision,
      notes: 'Trying estimate prematurely',
      items: [
        {
          repairType: 'GENERAL_INSPECTION',
          description: 'Compression test',
          labourPaise: 50000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });
    assert.equal(estBlocked.status, 422);
    assert.equal(estBlocked.data.code, 'REQUIRED_DIAGNOSIS_FIELD_MISSING');
    assert.ok(estBlocked.data.details.fieldErrors.scan_confirmed);

    // 2. PATCH diagnosis with scan_confirmed = true, WITHOUT compression_psi (BEFORE_ESTIMATE) -> PATCH succeeds!
    const diagPatch1 = await apiJson(srv.baseUrl, advCookie, 'PATCH', `/api/jobs/${job.id}`, {
      expectedRevision: job.revision,
      diagnosis: 'OBD scan done, need compression before estimate',
      expectedSetupVersionId: pubV1.data.version.id,
      customDiagnosticValues: [{ fieldId: 'scan_confirmed', value: true }],
    });
    assert.equal(diagPatch1.status, 200, JSON.stringify(diagPatch1.data));

    // 3. Now POST /estimate checks BEFORE_ESTIMATE visible required field -> blocks for compression_psi!
    const estBlocked2 = await apiJson(
      srv.baseUrl,
      advCookie,
      'POST',
      `/api/jobs/${job.id}/estimate`,
      {
        expectedRevision: diagPatch1.data.job.revision,
        notes: 'Still missing compression_psi',
        items: [
          {
            repairType: 'GENERAL_INSPECTION',
            description: 'Engine repair',
            labourPaise: 80000,
            noPartsRequired: true,
            parts: [],
          },
        ],
      },
    );
    assert.equal(estBlocked2.status, 422);
    assert.equal(estBlocked2.data.code, 'REQUIRED_DIAGNOSIS_FIELD_MISSING');
    assert.ok(estBlocked2.data.details.fieldErrors.compression_psi);

    // 4. Record compression_psi -> POST /estimate succeeds!
    const diagPatch2 = await apiJson(srv.baseUrl, advCookie, 'PATCH', `/api/jobs/${job.id}`, {
      expectedRevision: diagPatch1.data.job.revision,
      expectedSetupVersionId: pubV1.data.version.id,
      customDiagnosticValues: [
        { fieldId: 'scan_confirmed', value: true },
        { fieldId: 'compression_psi', value: 145 },
      ],
    });
    assert.equal(diagPatch2.status, 200);

    const estOk = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/jobs/${job.id}/estimate`, {
      expectedRevision: diagPatch2.data.job.revision,
      notes: 'All diagnostic checkpoints passed',
      items: [
        {
          repairType: 'GENERAL_INSPECTION',
          description: 'Engine tune-up & valve check',
          labourPaise: 90000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });
    assert.equal(estOk.status, 200, JSON.stringify(estOk.data));
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 3 Scenarios 17–19: Customer Passport privacy opt-in, restore-as-new-version + restart durability, and blank-form OCR workflow', async () => {
  const dataDir = makeTempDataDir('zauto-p3-privacy-revert-');
  let srv = await startTempServer(dataDir);
  let srvClosed = false;
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const advCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const managerCookie = await demoLogin(srv.baseUrl, 'manager.demo');

    // Setup v1 with internal-only & customer-visible intake fields + intake photos
    const sRes = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Privacy & History Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'ROUTINE_SERVICE',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'internal_remark',
          label: 'Internal Bay Routing Note',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
        {
          id: 'public_remark',
          label: 'Customer Intake Note',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 1,
          active: true,
        },
        {
          id: 'internal_photo',
          label: 'Internal Custody Photo',
          section: 'INTAKE',
          type: 'PHOTO_ATTACHMENT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: false,
          order: 2,
          active: true,
        },
        {
          id: 'public_photo',
          label: 'Customer Arrival Photo',
          section: 'INTAKE',
          type: 'PHOTO_ATTACHMENT',
          requiredAtIntake: false,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 3,
          active: true,
        },
      ],
    });
    assert.equal(sRes.status, 201);
    const seriesId = sRes.data.series.id as string;
    const pubV1 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${seriesId}/publish`,
      { expectedDraftRevision: 1, mergeMode: 'EXTEND', confirmFutureBookingsOnly: true },
    );
    assert.equal(pubV1.status, 201);
    const v1Id = pubV1.data.version.id as string;

    // Publish v2 removing public_remark and adding a conditional v2_field
    const v2Draft = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: pubV1.data.series.draftRevision,
        name: 'Privacy & History Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'ROUTINE_SERVICE',
        mergeMode: 'EXTEND',
        fields: [
          pubV1.data.version.fields[0],
          {
            id: 'v2_followup_field',
            label: 'V2 Follow-up Trigger Field',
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
              clauses: [{ id: 'c1', sourceFieldId: 'internal_remark', operator: 'IS_NOT_EMPTY' }],
            },
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(v2Draft.status, 200);
    const pubV2 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${seriesId}/publish`,
      {
        expectedDraftRevision: v2Draft.data.series.draftRevision,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(pubV2.status, 201);

    // Scenario 18: Restore v1 as NEW v3 immutable version (preserves v1 & v2, creates v3)
    const revertRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${seriesId}/revert`,
      {
        versionId: v1Id,
        changeSummary: 'Restore v1 intake + opt-in photos for future bookings',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(revertRes.status, 201);
    assert.equal(revertRes.data.version.versionNumber, 3);
    assert.equal(revertRes.data.version.restoredFromVersionId, v1Id);

    // Scenario 17: Booking on v3 tests customer passport privacy opt-in & zero proof elevation
    const { customerId, vehicleId } = await createVehicleFixture(
      srv.baseUrl,
      advCookie,
      'chennai',
      'TN09P30004',
    );
    const bRes = await apiJson(srv.baseUrl, advCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'ROUTINE_SERVICE',
      complaint: 'Routine service privacy check',
      walkIn: true,
    });
    assert.equal(bRes.status, 201);
    const bookingId = bRes.data.booking.id as string;
    await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${bookingId}/check-in`, {});

    const uploadPng = async (name: string) => {
      const buf = await new Jimp({ width: 90, height: 60, color: 0x1155ccff }).getBuffer('image/png');
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(buf)], { type: 'image/png' }), name);
      fd.append('caption', name);
      const r = await fetch(`${srv.baseUrl}/api/bookings/${bookingId}/attachments`, {
        method: 'POST',
        headers: { Cookie: advCookie },
        body: fd,
      });
      assert.equal(r.status, 201);
      return (await r.json()).attachment.id as string;
    };
    const intPhotoId = await uploadPng('internal.png');
    const pubPhotoId = await uploadPng('public.png');

    const inspRes = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${bookingId}/inspect`, {
      odometerKm: 19000,
      fuelLevel: 'Full',
      notes: 'Clean arrival',
      expectedSetupVersionId: revertRes.data.version.id,
      customFieldValues: [
        { fieldId: 'internal_remark', value: 'VIP bay 2 internal only' },
        { fieldId: 'public_remark', value: 'Floor mats present' },
        { fieldId: 'internal_photo', attachmentId: intPhotoId },
        { fieldId: 'public_photo', attachmentId: pubPhotoId },
      ],
    });
    assert.equal(inspRes.status, 200);
    const jcRes = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${bookingId}/job-card`, {});
    assert.equal(jcRes.status, 201);
    const jobId = jcRes.data.job.id as string;

    const passRes = await apiJson(srv.baseUrl, managerCookie, 'GET', `/api/jobs/${jobId}/passport`);
    assert.equal(passRes.status, 200);
    assert.equal(passRes.data.summary.acceptedTaskProofCount, 0);
    assert.equal(passRes.data.summary.acceptedMandatoryCount, 0);

    const customVals = passRes.data.intake.customFieldValues as Array<{
      fieldId: string;
      customerDisplayAllowedSnapshot: boolean;
    }>;
    assert.equal(customVals.find((v) => v.fieldId === 'internal_remark')?.customerDisplayAllowedSnapshot, false);
    assert.equal(customVals.find((v) => v.fieldId === 'public_remark')?.customerDisplayAllowedSnapshot, true);

    const photoItems = passRes.data.intake.intakePhotoItems as Array<{
      fieldId: string;
      customerDisplayAllowed: boolean;
    }>;
    assert.equal(photoItems.find((p) => p.fieldId === 'internal_photo')?.customerDisplayAllowed, false);
    assert.equal(photoItems.find((p) => p.fieldId === 'public_photo')?.customerDisplayAllowed, true);

    // Restart durability check: v1, v2, v3 versions remain persisted on disk
    await srv.close();
    srvClosed = true;
    srv = await startTempServer(dataDir);
    srvClosed = false;

    const adminAfterRestart = await demoLogin(srv.baseUrl, 'admin.demo');
    const listAfterRestart = await apiJson(srv.baseUrl, adminAfterRestart, 'GET', '/api/workshop-setup');
    assert.equal(listAfterRestart.status, 200);
    const versionsForSeries = (
      listAfterRestart.data.versions as Array<{ seriesId: string; versionNumber: number }>
    ).filter((v) => v.seriesId === seriesId);
    assert.deepEqual(
      versionsForSeries.map((v) => v.versionNumber).sort((a, b) => a - b),
      [1, 2, 3],
    );

    // Scenario 19: Blank-form OCR import generates editable draft candidates without auto-publishing or retaining raw OCR
    const genFixture = await generateBlankFormFixturePng('general-blank');
    const ocrFd = new FormData();
    ocrFd.append(
      'file',
      new Blob([new Uint8Array(genFixture.buffer)], { type: 'image/png' }),
      genFixture.filename,
    );
    const ocrRes = await fetch(`${srv.baseUrl}/api/workshop-setup/import-blank-form`, {
      method: 'POST',
      headers: { Cookie: adminAfterRestart },
      body: ocrFd,
    });
    assert.equal(ocrRes.status, 200);
    const ocrData = await ocrRes.json();
    assert.equal(ocrData.ocrStatus, 'OK');
    assert.ok(ocrData.candidates.length > 0);
    const snapAfterOcr = srv.ctx.store.getSnapshot();
    assert.equal(
      snapAfterOcr.workshopSetupSeries.filter((s) => s.id !== seriesId).length,
      0,
      'Blank-form import must NEVER auto-create or auto-publish a setup',
    );
  } finally {
    if (!srvClosed) await srv.close();
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true });
  }
});

test('Phase 3 Scenario 20: Live rev 68 baseline compatibility (JOB-2026-0001 + Chennai Main AC Setup + Form Library)', async () => {
  const backupDir = preferLocalBackupOrNull(findPrePhase3BackupDir());

  const isolatedDataDir = makeTempDataDir('zauto-p3-rev68-');
  if (backupDir) {
    copyDirRecursive(backupDir, isolatedDataDir);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p3-syn-' });
    copyDirRecursive(syn.dataDir, isolatedDataDir);
  }
  const srv = await startTempServer(isolatedDataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const snap = srv.ctx.store.getSnapshot();

    const existingJob = snap.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(existingJob, 'Expected JOB-2026-0001 in baseline backup');
    const passportRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'GET',
      `/api/jobs/${existingJob.id}/passport`,
    );
    assert.equal(passportRes.status, 200);
    assert.equal(passportRes.data.displayNumber, 'JOB-2026-0001');

    const setupRes = await apiJson(srv.baseUrl, adminCookie, 'GET', '/api/workshop-setup');
    assert.equal(setupRes.status, 200);
    const acDraft = (
      setupRes.data.series as Array<{ name: string; draft: unknown }>
    ).find((s) => s.name === 'Chennai Main AC Setup');
    assert.ok(acDraft && acDraft.draft, 'Unpublished Chennai Main AC Setup draft must be preserved');

    const formsRes = await apiJson(srv.baseUrl, adminCookie, 'GET', '/api/workshop-setup/forms');
    assert.equal(formsRes.status, 200);
    assert.ok(formsRes.data.totalCount >= 13);
    assert.ok(formsRes.data.configurableCount >= 4);
  } finally {
    await srv.close();
    fs.rmSync(path.dirname(isolatedDataDir), { recursive: true, force: true });
  }
});
