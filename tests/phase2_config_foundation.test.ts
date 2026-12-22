import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';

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

function findPrePhase2BackupDir(): string | null {
  const backupsDir = path.resolve('backups');
  if (!fs.existsSync(backupsDir)) return null;
  const entries = fs
    .readdirSync(backupsDir)
    .filter((d) => d.startsWith('data-backup-pre-phase2-'))
    .sort()
    .reverse();
  return entries.length > 0 ? path.join(backupsDir, entries[0]) : null;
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
    name: `P2 Customer ${reg}`,
    phone: '9876543210',
  });
  assert.equal(custRes.status, 201);
  const vehRes = await apiJson(baseUrl, cookie, 'POST', '/api/vehicles', {
    branchId,
    customerId: custRes.data.customer.id,
    registration: reg,
    make: 'Hyundai',
    model: 'Creta',
    year: 2023,
    engineVariant: '1.5L MPI',
    fuel: 'PETROL',
  });
  assert.equal(vehRes.status, 201);
  return {
    customerId: custRes.data.customer.id,
    vehicleId: vehRes.data.vehicle.id,
  };
}

test('Phase 2: Extension registry enforcement, disallowed types/checkpoints, and RBAC', async () => {
  const dataDir = makeTempDataDir('zauto-p2-reg-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const managerCookie = await demoLogin(srv.baseUrl, 'manager.demo');
    const techCookie = await demoLogin(srv.baseUrl, 'tech.chn');

    // Extension registry introspection
    const regRes = await apiJson(
      srv.baseUrl,
      techCookie,
      'GET',
      '/api/workshop-setup/extension-points',
    );
    assert.equal(regRes.status, 200);
    const eps = regRes.data.extensionPoints as Array<{
      extensionPointId: string;
      availabilityStatus: string;
    }>;
    assert.equal(eps.filter((e) => e.availabilityStatus === 'OPERATIONAL').length, 11);
    assert.equal(eps.filter((e) => e.availabilityStatus === 'RESERVED_FUTURE').length, 0);

    // Non-manager/admin cannot access management endpoint or mutate
    const listForbidden = await apiJson(srv.baseUrl, techCookie, 'GET', '/api/workshop-setup');
    assert.equal(listForbidden.status, 403);

    // Manager cannot edit TENANT scope
    const tenantForbidden = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Unauthorized Tenant Draft',
        scopeType: 'TENANT',
        serviceType: 'ALL',
      },
    );
    assert.equal(tenantForbidden.status, 403);

    // Reject DIAGNOSIS field attached to task.diagnostic_fields (section mismatch now that task.diagnostic_fields is operational in Phase 5)
    const reservedRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Invalid Section Ext',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        fields: [
          {
            id: 'task_diag_1',
            label: 'Task Spec',
            section: 'DIAGNOSIS',
            type: 'SHORT_TEXT',
            extensionPointId: 'task.diagnostic_fields',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
      },
    );
    assert.equal(reservedRes.status, 422);
    assert.equal(reservedRes.data.code, 'EXTENSION_POINT_SECTION_MISMATCH');

    // Reject PHOTO_ATTACHMENT on DIAGNOSIS
    const photoDiagRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Invalid Photo Diag',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        fields: [
          {
            id: 'diag_photo',
            label: 'Diag Photo',
            section: 'DIAGNOSIS',
            type: 'PHOTO_ATTACHMENT',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
      },
    );
    assert.equal(photoDiagRes.status, 422);
    assert.equal(photoDiagRes.data.code, 'PHOTO_FIELD_INTAKE_ONLY');

    // Reject circular validation checkpoint on booking.intake_form
    const circularRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Circular Gate Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        fields: [
          {
            id: 'late_check',
            label: 'Release Gate Check On Intake',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            extensionPointId: 'booking.intake_form',
            validationCheckpoint: 'RELEASE_GATE_VERIFICATION',
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
      },
    );
    assert.equal(circularRes.status, 422);
    assert.equal(circularRes.data.code, 'CIRCULAR_VALIDATION_CHECKPOINT');

    // Reject unsafe HTML/XSS label content (422 UNSAFE_SETUP_TEXT)
    const xssRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'XSS Label Test',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        fields: [
          {
            id: 'xss_field',
            label: '<script>alert(1)</script>',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
      },
    );
    assert.equal(xssRes.status, 422);
    assert.equal(xssRes.data.code, 'UNSAFE_SETUP_TEXT');
  } finally {
    await srv.close();
  }
});

test('Phase 2: Immutable fieldId/machineKey across label edits, duplicate block, and field type immutability (Refinement #4)', async () => {
  const dataDir = makeTempDataDir('zauto-p2-id-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');

    const createRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Identity Test Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          {
            id: 'vent_temp_c',
            label: 'AC Vent Temperature',
            section: 'INTAKE',
            type: 'NUMBER',
            unit: 'C',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 0,
            active: true,
          },
        ],
      },
    );
    assert.equal(createRes.status, 201);
    const seriesId = createRes.data.series.id;
    const etag1 = createRes.headers.get('etag');
    assert.equal(etag1, `"draft-${seriesId}-r1"`);

    const v1Pub = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${seriesId}/publish`,
      {
        expectedDraftRevision: 1,
        confirmFutureBookingsOnly: true,
      },
      { 'If-Match': etag1! },
    );
    assert.equal(v1Pub.status, 201);
    const v1Field = v1Pub.data.version.fields[0];
    assert.equal(v1Field.fieldId, 'vent_temp_c');
    assert.equal(v1Field.machineKey, 'vent_temp_c');

    // Rename display label: fieldId & machineKey must NEVER regenerate; prior label recorded
    const renameSave = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: v1Pub.data.series.draftRevision,
        name: 'Identity Test Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          {
            ...v1Field,
            label: 'Cabin Outlet Temp (Celsius)',
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(renameSave.status, 200);
    const renamedField = renameSave.data.series.draft.fields[0];
    assert.equal(renamedField.fieldId, 'vent_temp_c');
    assert.equal(renamedField.machineKey, 'vent_temp_c');
    assert.deepEqual(renamedField.historicalLabels, ['AC Vent Temperature']);

    // Stale ETag rejected (412) and stale expectedDraftRevision rejected (409)
    const staleEtagRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: renameSave.data.series.draftRevision,
        name: 'Identity Test Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [renamedField],
        checklistItems: [],
        servicePresets: [],
      },
      { 'If-Match': etag1! },
    );
    assert.equal(staleEtagRes.status, 412);

    const staleRevRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: 1,
        name: 'Identity Test Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [renamedField],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(staleRevRes.status, 409);
    assert.equal(staleRevRes.data.code, 'DRAFT_REVISION_CONFLICT');

    // Silent field type change on published field must be rejected (422 FIELD_TYPE_CHANGE_DISALLOWED)
    const mutateTypeRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: renameSave.data.series.draftRevision,
        name: 'Identity Test Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          {
            ...renamedField,
            type: 'SHORT_TEXT',
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(mutateTypeRes.status, 422);
    assert.equal(mutateTypeRes.data.code, 'FIELD_TYPE_CHANGE_DISALLOWED');

    // Duplicate machine key in same extension point must be rejected
    const dupMachineKeyRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${seriesId}/draft`,
      {
        expectedDraftRevision: renameSave.data.series.draftRevision,
        name: 'Identity Test Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          renamedField,
          {
            id: 'vent_temp_dup',
            machineKey: 'vent_temp_c',
            label: 'Duplicate Key Attempt',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: false,
            order: 1,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(dupMachineKeyRes.status, 422);
    assert.equal(dupMachineKeyRes.data.code, 'DUPLICATE_FIELD_IDENTITY');
  } finally {
    await srv.close();
  }
});

test('Phase 2: Legacy REPLACE preservation, explicit 3-layer EXTEND vs REPLACE, privacy & policy conflicts, and dependency concurrency (Refinement #3)', async () => {
  const dataDir = makeTempDataDir('zauto-p2-layers-');
  const srv = await startTempServer(dataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const managerCookie = await demoLogin(srv.baseUrl, 'manager.demo');

    // 1. Legacy publish without mergeMode preserves original legacy single-version behavior
    const legacyParent = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Legacy Company Baseline',
      scopeType: 'TENANT',
      serviceType: 'ALL',
      fields: [
        {
          id: 'legacy_company_field',
          label: 'Legacy Company Note',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
      ],
    });
    assert.equal(legacyParent.status, 201);
    const legPub = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${legacyParent.data.series.id}/publish`,
      { expectedDraftRevision: 1, confirmFutureBookingsOnly: true },
    );
    assert.equal(legPub.status, 201);

    const legacyChild = await apiJson(srv.baseUrl, managerCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Legacy Chennai AC',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      fields: [
        {
          id: 'legacy_ac_field',
          label: 'Legacy AC Only',
          section: 'INTAKE',
          type: 'SHORT_TEXT',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          order: 0,
          active: true,
        },
      ],
    });
    assert.equal(legacyChild.status, 201);
    const legChildPub = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/publish`,
      { expectedDraftRevision: 1, confirmFutureBookingsOnly: true },
    );
    assert.equal(legChildPub.status, 201);

    const legacyEff = await apiJson(
      srv.baseUrl,
      managerCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(legacyEff.status, 200);
    assert.equal(legacyEff.data.effective.mergeModeApplied, 'LEGACY_REPLACE');
    assert.deepEqual(
      legacyEff.data.effective.fields.map((f: { id: string }) => f.id),
      ['legacy_ac_field'],
      'Legacy published child must NOT retroactively inherit tenant fields',
    );

    // 2. Upgrade Tenant parent to explicit Phase 2 policy with mandatory/privacy-locked rule + optional company field
    const parentEdit = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${legacyParent.data.series.id}/draft`,
      {
        expectedDraftRevision: legPub.data.series.draftRevision,
        name: 'Company Policy Baseline',
        scopeType: 'TENANT',
        serviceType: 'ALL',
        mergeMode: 'REPLACE',
        fields: [
          {
            id: 'safety_audit_note',
            label: 'Mandatory Safety Inspection Note',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            lockedPrivacy: true,
            lockedRequired: true,
            order: 0,
            active: true,
          },
          {
            id: 'company_optional_tag',
            label: 'Fleet Customer Tag',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: true,
            order: 1,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(parentEdit.status, 200);
    const parentV2 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${legacyParent.data.series.id}/publish`,
      {
        expectedDraftRevision: parentEdit.data.series.draftRevision,
        mergeMode: 'REPLACE',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(parentV2.status, 201);

    // Capture preview dependencyDigest on Chennai AC child
    const previewRes = await apiJson(
      srv.baseUrl,
      managerCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(previewRes.status, 200);
    const staleDigest = previewRes.data.dependencyDigest as string;

    // 3. Atomic policy conflict blocking: child tries to make locked company field optional -> 422 POLICY_CONFLICT
    const childDraftConflict = await apiJson(
      srv.baseUrl,
      managerCookie,
      'PATCH',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/draft`,
      {
        expectedDraftRevision: legChildPub.data.series.draftRevision,
        name: 'Chennai AC Phase 2',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          {
            id: 'safety_audit_note',
            label: 'Mandatory Safety Inspection Note',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: false, // conflict!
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
    assert.equal(childDraftConflict.status, 200);
    const failPub = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/publish`,
      {
        expectedDraftRevision: childDraftConflict.data.series.draftRevision,
        expectedDependencyDigest: staleDigest,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(failPub.status, 422);
    assert.equal(failPub.data.code, 'POLICY_CONFLICT');

    // Privacy lock conflict: child keeps required=true but tries to flip customerDisplayAllowed=true
    const privConflictDraft = await apiJson(
      srv.baseUrl,
      managerCookie,
      'PATCH',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/draft`,
      {
        expectedDraftRevision: childDraftConflict.data.series.draftRevision,
        name: 'Chennai AC Phase 2',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          {
            id: 'safety_audit_note',
            label: 'Mandatory Safety Inspection Note',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: true, // privacy lock conflict!
            order: 0,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(privConflictDraft.status, 200);
    const failPrivPub = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/publish`,
      {
        expectedDraftRevision: privConflictDraft.data.series.draftRevision,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(failPrivPub.status, 422);
    assert.equal(failPrivPub.data.code, 'PRIVACY_LOCK_CONFLICT');

    // 4. Valid EXTEND publish + verify 409 DEPENDENCY_CONFLICT when parent changes between preview & publish
    const validChildDraft = await apiJson(
      srv.baseUrl,
      managerCookie,
      'PATCH',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/draft`,
      {
        expectedDraftRevision: privConflictDraft.data.series.draftRevision,
        name: 'Chennai AC Phase 2',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          {
            id: 'vent_temp_c',
            label: 'AC Vent Temp',
            section: 'INTAKE',
            type: 'NUMBER',
            unit: 'C',
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: true,
            order: 5,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(validChildDraft.status, 200);

    // Concurrently update parent TENANT+ALL after child previewed staleDigest
    const parentV3Draft = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${legacyParent.data.series.id}/draft`,
      {
        expectedDraftRevision: parentV2.data.series.draftRevision,
        name: 'Company Policy Baseline',
        scopeType: 'TENANT',
        serviceType: 'ALL',
        mergeMode: 'REPLACE',
        fields: parentV2.data.version.fields,
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(parentV3Draft.status, 200);
    await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${legacyParent.data.series.id}/publish`,
      {
        expectedDraftRevision: parentV3Draft.data.series.draftRevision,
        mergeMode: 'REPLACE',
        confirmFutureBookingsOnly: true,
      },
    );

    const depConflictPub = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/publish`,
      {
        expectedDraftRevision: validChildDraft.data.series.draftRevision,
        expectedDependencyDigest: staleDigest,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(depConflictPub.status, 409);
    assert.equal(depConflictPub.data.code, 'DEPENDENCY_CONFLICT');

    // Fresh preview digest succeeds and composes COMPANY + BRANCH_SERVICE in EXTEND mode
    const freshPreview = await apiJson(
      srv.baseUrl,
      managerCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    const childV2Pub = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/publish`,
      {
        expectedDraftRevision: validChildDraft.data.series.draftRevision,
        expectedDependencyDigest: freshPreview.data.dependencyDigest,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(childV2Pub.status, 201);

    const composedEff = await apiJson(
      srv.baseUrl,
      managerCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=AC_SYSTEM_REPAIR',
    );
    assert.equal(composedEff.data.effective.mergeModeApplied, 'EXTEND');
    assert.deepEqual(
      composedEff.data.effective.fields.map((f: { id: string }) => f.id),
      ['safety_audit_note', 'company_optional_tag', 'vent_temp_c'],
    );
    assert.deepEqual(
      composedEff.data.appliedLayers.map((l: { layer: string }) => l.layer),
      ['PLATFORM', 'COMPANY', 'BRANCH_SERVICE'],
    );

    // 5. Explicit REPLACE mode drops optional company tag while preserving mandatory/privacy-locked safety_audit_note
    const replaceSeries = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      '/api/workshop-setup/series',
      {
        name: 'Chennai Alignment Replace',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'WHEEL_ALIGNMENT',
        mergeMode: 'REPLACE',
        fields: [
          {
            id: 'toe_in_mm',
            label: 'Front Toe-In',
            section: 'INTAKE',
            type: 'NUMBER',
            unit: 'mm',
            requiredAtIntake: false,
            allowNotApplicable: true,
            customerDisplayAllowed: true,
            order: 2,
            active: true,
          },
        ],
      },
    );
    assert.equal(replaceSeries.status, 201);
    const replacePub = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      `/api/workshop-setup/series/${replaceSeries.data.series.id}/publish`,
      {
        expectedDraftRevision: replaceSeries.data.series.draftRevision,
        mergeMode: 'REPLACE',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(replacePub.status, 201);
    const replaceEff = await apiJson(
      srv.baseUrl,
      managerCookie,
      'GET',
      '/api/workshop-setup/effective?branchId=chennai&serviceType=WHEEL_ALIGNMENT',
    );
    assert.equal(replaceEff.data.effective.mergeModeApplied, 'REPLACE');
    assert.deepEqual(
      replaceEff.data.effective.fields.map((f: { id: string }) => f.id),
      ['safety_audit_note', 'toe_in_mm'],
    );

    // Restore historical version creates a new immutable version (v3 restored from v1)
    const revertRes = await apiJson(
      srv.baseUrl,
      managerCookie,
      'POST',
      `/api/workshop-setup/series/${legacyChild.data.series.id}/revert`,
      {
        versionId: legChildPub.data.version.id,
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(revertRes.status, 201);
    assert.equal(revertRes.data.version.versionNumber, 3);
    assert.equal(revertRes.data.version.restoredFromVersionId, legChildPub.data.version.id);

    // 6. Newly applicable TENANT parent locked rule conflicting with existing Phase 2 BRANCH child rolls back atomically
    const childSnapBefore = srv.ctx.store
      .getSnapshot()
      .workshopSetupSeries.find((s) => s.id === replaceSeries.data.series.id);
    const parentSeriesBefore = srv.ctx.store
      .getSnapshot()
      .workshopSetupSeries.find((s) => s.id === legacyParent.data.series.id)!;
    const prevParentActiveVerId = parentSeriesBefore.activePublishedVersionId;

    const conflictingParentDraft = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${legacyParent.data.series.id}/draft`,
      {
        expectedDraftRevision: parentSeriesBefore.draftRevision,
        name: 'Company Policy Baseline',
        scopeType: 'TENANT',
        serviceType: 'ALL',
        mergeMode: 'REPLACE',
        fields: [
          ...parentV2.data.version.fields,
          {
            id: 'toe_in_mm',
            label: 'Front Toe-In',
            section: 'INTAKE',
            type: 'SHORT_TEXT', // Conflicts with published NUMBER toe_in_mm in Chennai Alignment Replace
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            lockedRequired: true,
            order: 9,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(conflictingParentDraft.status, 200);
    const failParentPub = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${legacyParent.data.series.id}/publish`,
      {
        expectedDraftRevision: conflictingParentDraft.data.series.draftRevision,
        mergeMode: 'REPLACE',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(failParentPub.status, 422);
    assert.equal(failParentPub.data.code, 'POLICY_CONFLICT');

    // Atomic rollback check: active version pointer & child series untouched
    const snapAfterConflict = srv.ctx.store.getSnapshot();
    const parentAfterFail = snapAfterConflict.workshopSetupSeries.find(
      (s) => s.id === legacyParent.data.series.id,
    )!;
    assert.equal(parentAfterFail.activePublishedVersionId, prevParentActiveVerId);
    assert.ok(parentAfterFail.draft, 'Unpublished parent draft stays recoverable after publish rollback');
    const childAfterFail = snapAfterConflict.workshopSetupSeries.find(
      (s) => s.id === replaceSeries.data.series.id,
    )!;
    assert.equal(childAfterFail.activePublishedVersionId, childSnapBefore?.activePublishedVersionId);
  } finally {
    await srv.close();
  }
});

test('Phase 2: Immutable manifests at booking -> job -> multi-task successor manifest at approval & conditional rules (Refinements #1 & #2)', async () => {
  const dataDir = makeTempDataDir('zauto-p2-manifest-');
  const srv = await startTempServer(dataDir);
  let srvClosed = false;
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const advCookie = await demoLogin(srv.baseUrl, 'advisor.chn');
    const qcCookie = await demoLogin(srv.baseUrl, 'qc.demo');

    // Publish AC setup v1
    const setupCreate = await apiJson(srv.baseUrl, adminCookie, 'POST', '/api/workshop-setup/series', {
      name: 'Chennai AC Manifest Setup',
      scopeType: 'BRANCH',
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      mergeMode: 'EXTEND',
      fields: [
        {
          id: 'vent_temp_c',
          label: 'AC Vent Temp',
          section: 'INTAKE',
          type: 'NUMBER',
          unit: 'C',
          requiredAtIntake: true,
          allowNotApplicable: false,
          customerDisplayAllowed: true,
          order: 0,
          active: true,
        },
        {
          id: 'compressor_clutch_gap',
          label: 'Compressor Clutch Gap',
          section: 'DIAGNOSIS',
          type: 'NUMBER',
          unit: 'mm',
          requiredAtIntake: false,
          allowNotApplicable: true,
          customerDisplayAllowed: false,
          order: 1,
          active: true,
        },
      ],
    });
    assert.equal(setupCreate.status, 201);
    const pubV1 = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${setupCreate.data.series.id}/publish`,
      { expectedDraftRevision: 1, mergeMode: 'EXTEND', confirmFutureBookingsOnly: true },
    );
    assert.equal(pubV1.status, 201);

    // Create vehicle + Booking #1 pinned to v1 manifest m1
    const { customerId, vehicleId } = await createVehicleFixture(
      srv.baseUrl,
      advCookie,
      'chennai',
      'TN09P20001',
    );
    const bookingRes = await apiJson(srv.baseUrl, advCookie, 'POST', '/api/bookings', {
      customerId,
      vehicleId,
      branchId: 'chennai',
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'Weak cooling & brake squeak',
      walkIn: true,
    });
    assert.equal(bookingRes.status, 201);
    const bookingId = bookingRes.data.booking.id as string;
    const m1Id = bookingRes.data.booking.configManifestId as string;
    assert.ok(m1Id, 'Booking must pin configManifestId');

    const m1BeforeJson = JSON.stringify(
      srv.ctx.store.getSnapshot().configManifests.find((m) => m.manifestId === m1Id),
    );

    // Publish setup v2 adding a NEW required field AFTER booking #1 was created
    const v2Draft = await apiJson(
      srv.baseUrl,
      adminCookie,
      'PATCH',
      `/api/workshop-setup/series/${setupCreate.data.series.id}/draft`,
      {
        expectedDraftRevision: pubV1.data.series.draftRevision,
        name: 'Chennai AC Manifest Setup',
        scopeType: 'BRANCH',
        branchId: 'chennai',
        serviceType: 'AC_SYSTEM_REPAIR',
        mergeMode: 'EXTEND',
        fields: [
          ...pubV1.data.version.fields,
          {
            id: 'new_v2_required',
            label: 'New V2 Required Only For Future Bookings',
            section: 'INTAKE',
            type: 'SHORT_TEXT',
            requiredAtIntake: true,
            allowNotApplicable: false,
            customerDisplayAllowed: false,
            order: 2,
            active: true,
          },
        ],
        checklistItems: [],
        servicePresets: [],
      },
    );
    assert.equal(v2Draft.status, 200);
    await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${setupCreate.data.series.id}/publish`,
      {
        expectedDraftRevision: v2Draft.data.series.draftRevision,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );

    // Booking #1 inspects using pinned v1 manifest (does NOT require new_v2_required!)
    await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${bookingId}/check-in`, {});
    const inspectRes = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/bookings/${bookingId}/inspect`, {
      odometerKm: 24500,
      fuelLevel: 'HALF',
      notes: 'AC vent warm at idle',
      expectedSetupVersionId: pubV1.data.version.id,
      customFieldValues: [{ fieldId: 'vent_temp_c', value: 18.5 }],
    });
    assert.equal(inspectRes.status, 200);

    // Convert booking #1 -> Job card
    const jobCardRes = await apiJson(
      srv.baseUrl,
      advCookie,
      'POST',
      `/api/bookings/${bookingId}/job-card`,
      {},
    );
    assert.equal(jobCardRes.status, 201);
    const job = jobCardRes.data.job;
    assert.equal(job.configManifestId, m1Id);
    assert.deepEqual(job.manifestHistoryIds, [m1Id]);

    // Record custom diagnosis value
    const diagPatch = await apiJson(srv.baseUrl, advCookie, 'PATCH', `/api/jobs/${job.id}`, {
      expectedRevision: job.revision,
      diagnosis: 'Worn brake pads, low oil, AC check',
      expectedSetupVersionId: pubV1.data.version.id,
      customDiagnosticValues: [{ fieldId: 'compressor_clutch_gap', value: 0.45 }],
    });
    assert.equal(diagPatch.status, 200);

    // Multi-task estimate testing conditional parts rules (Refinement #1):
    // 1. ENGINE_OIL_REPLACEMENT with consumable SKU -> MUST NOT add MATERIAL_ISSUE / PART_CODE
    // 2. GENERAL_INSPECTION with NO parts -> MUST NOT add MATERIAL_ISSUE / PART_CODE
    // 3. BRAKE_PAD_REPLACEMENT with replacement SKU -> MUST add MATERIAL_ISSUE / PART_CODE
    const invRes = await apiJson(srv.baseUrl, advCookie, 'GET', '/api/inventory?branchId=chennai');
    assert.equal(invRes.status, 200);
    const oilItem =
      invRes.data.items.find((i: { sku: string }) => i.sku.includes('OIL')) ?? invRes.data.items[0];
    const brakeItem =
      invRes.data.items.find((i: { sku: string }) => i.sku.includes('BRK') || i.sku.includes('BP')) ??
      invRes.data.items.find((i: { sku: string }) => i.sku !== oilItem.sku) ??
      invRes.data.items[1];

    const estRes = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/jobs/${job.id}/estimate`, {
      expectedRevision: diagPatch.data.job.revision,
      notes: 'Multi-task conditional rules estimate',
      items: [
        {
          repairType: 'ENGINE_OIL_REPLACEMENT',
          description: 'Engine oil & filter service',
          labourPaise: 50000,
          parts: [{ sku: oilItem.sku, qty: 1, unitPricePaise: oilItem.unitPricePaise ?? 120000 }],
        },
        {
          repairType: 'GENERAL_INSPECTION',
          description: 'No-parts safety check',
          labourPaise: 30000,
          noPartsRequired: true,
          parts: [],
        },
        {
          repairType: 'BRAKE_SERVICING',
          description: 'Front brake pad replacement',
          labourPaise: 80000,
          parts: [{ sku: brakeItem.sku, qty: 1, unitPricePaise: brakeItem.unitPricePaise ?? 240000 }],
        },
      ],
    });
    assert.equal(estRes.status, 200);

    const approveRes = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/jobs/${job.id}/approve`, {
      expectedRevision: estRes.data.job.revision,
      decision: 'APPROVED',
      customerName: 'P2 Customer TN09P20001',
      note: 'Approved multi-task',
    });
    assert.equal(approveRes.status, 200);

    // Check genuine manifest immutability: m1 is byte-for-byte unchanged, new successor m2 created!
    const snapAfter = srv.ctx.store.getSnapshot();
    const m1After = snapAfter.configManifests.find((m) => m.manifestId === m1Id);
    assert.equal(JSON.stringify(m1After), m1BeforeJson, 'Initial immutable manifest m1 must NEVER mutate in place');

    const m2Id = approveRes.data.job.configManifestId as string;
    assert.notEqual(m2Id, m1Id);
    assert.deepEqual(approveRes.data.job.manifestHistoryIds, [m1Id, m2Id]);
    const m2 = snapAfter.configManifests.find((m) => m.manifestId === m2Id);
    assert.ok(m2);
    assert.equal(m2.manifestRevision, 2);
    assert.equal(m2.previousManifestId, m1Id);
    assert.equal(m2.reason, 'ESTIMATE_APPROVED');
    assert.equal(m2.estimateVersion, 1);

    // Verify taskConfigRef & conditional rules across all 3 repair tasks
    const tasks = approveRes.data.tasks as Array<{
      id: string;
      repairType: string;
      taskConfigRef?: {
        manifestId: string;
        conditionalPartsApplied: boolean;
        requirementKeys: string[];
        templateSha256: string;
      };
    }>;
    assert.equal(tasks.length, 3);
    const oilTask = tasks.find((t) => t.repairType === 'ENGINE_OIL_REPLACEMENT')!;
    const inspTask = tasks.find((t) => t.repairType === 'GENERAL_INSPECTION')!;
    const brakeTask = tasks.find((t) => t.repairType === 'BRAKE_SERVICING')!;

    assert.equal(oilTask.taskConfigRef?.manifestId, m2Id);
    assert.equal(oilTask.taskConfigRef?.conditionalPartsApplied, false);
    assert.ok(oilTask.taskConfigRef?.requirementKeys.includes('material-issue'));
    assert.ok(!oilTask.taskConfigRef?.requirementKeys.includes('part-code'));
    const oilReqs = snapAfter.jobRequirements.filter((r) => r.taskId === oilTask.id);
    assert.ok(oilReqs.some((r) => r.type === 'MATERIAL_ISSUE'));
    assert.ok(!oilReqs.some((r) => r.type === 'PART_CODE'));

    assert.equal(inspTask.taskConfigRef?.manifestId, m2Id);
    assert.equal(inspTask.taskConfigRef?.conditionalPartsApplied, false);
    assert.ok(!inspTask.taskConfigRef?.requirementKeys.includes('material-issue'));
    assert.ok(!inspTask.taskConfigRef?.requirementKeys.includes('part-code'));
    const inspReqs = snapAfter.jobRequirements.filter((r) => r.taskId === inspTask.id);
    assert.ok(!inspReqs.some((r) => r.type === 'MATERIAL_ISSUE' || r.type === 'PART_CODE'));

    assert.equal(brakeTask.taskConfigRef?.manifestId, m2Id);
    assert.equal(brakeTask.taskConfigRef?.conditionalPartsApplied, true);
    assert.ok(brakeTask.taskConfigRef?.requirementKeys.includes('material-issue'));
    assert.ok(brakeTask.taskConfigRef?.requirementKeys.includes('part-code'));
    assert.ok(brakeTask.taskConfigRef?.templateSha256.length === 64);
    const brakeReqs = snapAfter.jobRequirements.filter((r) => r.taskId === brakeTask.id);
    assert.ok(brakeReqs.some((r) => r.type === 'MATERIAL_ISSUE'));
    assert.ok(brakeReqs.some((r) => r.type === 'PART_CODE'));
    assert.ok(brakeReqs.some((r) => r.type === 'QC_SUPERVISOR'));

    // Repair Passport exposes setup + configManifestId + manifestRevision
    const passportRes = await apiJson(srv.baseUrl, qcCookie, 'GET', `/api/jobs/${job.id}/passport`);
    assert.equal(passportRes.status, 200);
    assert.equal(passportRes.data.workshopSetup.setupVersionId, pubV1.data.version.id);
    assert.equal(passportRes.data.workshopSetup.configManifestId, m2Id);
    assert.equal(passportRes.data.workshopSetup.manifestRevision, 2);

    // Subsequent estimate revision v2 creates immutable successor manifest m3 without mutating m1 or m2
    const m2Json = JSON.stringify(m2);
    const estV2Res = await apiJson(srv.baseUrl, advCookie, 'POST', `/api/jobs/${job.id}/estimate`, {
      expectedRevision: approveRes.data.job.revision,
      notes: 'Revised v2 adding alignment check',
      items: [
        {
          repairType: 'ENGINE_OIL_REPLACEMENT',
          description: 'Engine oil & filter service',
          labourPaise: 50000,
          parts: [{ sku: oilItem.sku, qty: 1, unitPricePaise: oilItem.unitPricePaise ?? 120000 }],
        },
        {
          repairType: 'BRAKE_SERVICING',
          description: 'Front brake pad replacement',
          labourPaise: 85000,
          parts: [{ sku: brakeItem.sku, qty: 1, unitPricePaise: brakeItem.unitPricePaise ?? 240000 }],
        },
        {
          repairType: 'GENERAL_INSPECTION',
          description: 'Post-brake alignment & road check',
          labourPaise: 40000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });
    assert.equal(estV2Res.status, 200);
    assert.equal(estV2Res.data.job.estimateVersion, 2);

    const approveV2Res = await apiJson(
      srv.baseUrl,
      advCookie,
      'POST',
      `/api/jobs/${job.id}/approve`,
      {
        expectedRevision: estV2Res.data.job.revision,
        decision: 'APPROVED',
        customerName: 'P2 Customer TN09P20001',
        note: 'Approved v2 revision',
      },
    );
    assert.equal(approveV2Res.status, 200);
    const m3Id = approveV2Res.data.job.configManifestId as string;
    assert.notEqual(m3Id, m2Id);
    assert.deepEqual(approveV2Res.data.job.manifestHistoryIds, [m1Id, m2Id, m3Id]);

    const snapV2 = srv.ctx.store.getSnapshot();
    assert.equal(
      JSON.stringify(snapV2.configManifests.find((m) => m.manifestId === m1Id)),
      m1BeforeJson,
      'Manifest m1 must remain immutable after estimate v2',
    );
    assert.equal(
      JSON.stringify(snapV2.configManifests.find((m) => m.manifestId === m2Id)),
      m2Json,
      'Manifest m2 must remain immutable after estimate v2',
    );
    const m3 = snapV2.configManifests.find((m) => m.manifestId === m3Id);
    assert.ok(m3);
    assert.equal(m3.manifestRevision, 3);
    assert.equal(m3.previousManifestId, m2Id);
    assert.equal(m3.estimateVersion, 2);
    const v2Tasks = approveV2Res.data.tasks as Array<{
      id: string;
      approvedEstimateVersion: number;
      taskConfigRef?: { manifestId: string; approvedEstimateVersion: number };
    }>;
    assert.ok(
      v2Tasks.filter((t) => t.approvedEstimateVersion === 2).every((t) => t.taskConfigRef?.manifestId === m3Id),
      'Estimate v2 tasks must pin successor manifest m3',
    );

    // Export -> Restore -> Restart preserves configManifests, taskConfigRef & setup versions
    const exportRes = await fetch(`${srv.baseUrl}/api/admin/backup/export`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(exportRes.status, 200);
    const bundle = await exportRes.json();

    const dataDir2 = makeTempDataDir('zauto-p2-restore-');
    const srv2 = await startTempServer(dataDir2);
    try {
      const admin2 = await demoLogin(srv2.baseUrl, 'admin.demo');
      const restoreRes = await apiJson(
        srv2.baseUrl,
        admin2,
        'POST',
        '/api/admin/backup/restore',
        bundle,
      );
      assert.equal(restoreRes.status, 200);
      const restoredSnap = srv2.ctx.store.getSnapshot();
      assert.ok(restoredSnap.configManifests.some((m) => m.manifestId === m1Id));
      assert.ok(restoredSnap.configManifests.some((m) => m.manifestId === m2Id));
      assert.ok(restoredSnap.configManifests.some((m) => m.manifestId === m3Id));
      const restoredBrake = restoredSnap.tasks.find((t) => t.id === brakeTask.id);
      assert.equal(restoredBrake?.taskConfigRef?.manifestId, m2Id);
    } finally {
      await srv2.close();
    }

    // Restart persistence: close server & start fresh on same dataDir
    const preRestartSeriesCount = snapV2.workshopSetupSeries.length;
    const preRestartVerCount = snapV2.workshopSetupVersions.length;
    const preRestartManifestCount = snapV2.configManifests.length;
    await srv.close();
    srvClosed = true;

    const srvRestarted = await startTempServer(dataDir);
    try {
      const restartedSnap = srvRestarted.ctx.store.getSnapshot();
      assert.equal(restartedSnap.workshopSetupSeries.length, preRestartSeriesCount);
      assert.equal(restartedSnap.workshopSetupVersions.length, preRestartVerCount);
      assert.equal(restartedSnap.configManifests.length, preRestartManifestCount);
      assert.ok(restartedSnap.configManifests.some((m) => m.manifestId === m3Id));
      const qcAfterRestart = await demoLogin(srvRestarted.baseUrl, 'qc.demo');
      const passportAfterRestart = await apiJson(
        srvRestarted.baseUrl,
        qcAfterRestart,
        'GET',
        `/api/jobs/${job.id}/passport`,
      );
      assert.equal(passportAfterRestart.status, 200);
      assert.equal(passportAfterRestart.data.workshopSetup.configManifestId, m3Id);
      assert.equal(passportAfterRestart.data.workshopSetup.manifestRevision, 3);
    } finally {
      await srvRestarted.close();
    }
  } finally {
    if (!srvClosed) await srv.close();
  }
});

test('Phase 2: Live rev 68 backup compatibility (JOB-2026-0001 + unpublished Chennai Main AC Setup draft)', async () => {
  const backupDir = preferLocalBackupOrNull(findPrePhase2BackupDir());

  const isolatedDataDir = makeTempDataDir('zauto-p2-rev68-');
  if (backupDir) {
    copyDirRecursive(backupDir, isolatedDataDir);
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p2-syn-' });
    copyDirRecursive(syn.dataDir, isolatedDataDir);
  }

  const srv = await startTempServer(isolatedDataDir);
  try {
    const adminCookie = await demoLogin(srv.baseUrl, 'admin.demo');
    const snap = srv.ctx.store.getSnapshot();

    // JOB-2026-0001 must remain intact and render Repair Passport with zero errors
    const existingJob = snap.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(existingJob, 'Expected historical JOB-2026-0001 in rev 68 backup');
    const passportRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'GET',
      `/api/jobs/${existingJob.id}/passport`,
    );
    assert.equal(passportRes.status, 200);
    assert.equal(passportRes.data.displayNumber, 'JOB-2026-0001');
    assert.equal(passportRes.data.workshopSetup, null);

    // Unpublished Chennai Main AC Setup draft remains intact and can publish cleanly under Phase 2
    const setupList = await apiJson(srv.baseUrl, adminCookie, 'GET', '/api/workshop-setup');
    assert.equal(setupList.status, 200);
    const acDraftSeries = setupList.data.series.find(
      (s: { name: string }) => s.name === 'Chennai Main AC Setup',
    );
    assert.ok(acDraftSeries, 'Expected unpublished Chennai Main AC Setup draft in rev 68 backup');
    assert.ok(acDraftSeries.draft, 'Expected draft content preserved');

    const pubDraftRes = await apiJson(
      srv.baseUrl,
      adminCookie,
      'POST',
      `/api/workshop-setup/series/${acDraftSeries.id}/publish`,
      {
        expectedDraftRevision: acDraftSeries.draftRevision,
        mergeMode: 'EXTEND',
        confirmFutureBookingsOnly: true,
      },
    );
    assert.equal(pubDraftRes.status, 201);
    assert.equal(pubDraftRes.data.version.mergeMode, 'EXTEND');
  } finally {
    await srv.close();
  }
});
