import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computePassportPrintReadiness,
  getIntakePhotoStateKey,
  getVisibleIntakePhotos,
  type PassportImageLoadState,
} from '../src/client/ui/passportPrintReadiness.ts';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import type {
  RepairPassportIntakePhotoItem,
  RepairPassportResponse,
} from '../src/shared/types.ts';

function makePhoto(
  overrides: Partial<RepairPassportIntakePhotoItem> = {},
): RepairPassportIntakePhotoItem {
  return {
    fieldId: 'arrival_photo_customer',
    labelSnapshot: 'Odometer photo',
    attachmentId: 'att-cust-1',
    originalFilename: 'odometer.png',
    detectedMime: 'image/png',
    byteSize: 2048,
    caption: 'Odometer at intake',
    uploadedAt: '2026-12-19T12:00:00.000Z',
    customerDisplayAllowed: true,
    isRepairProof: false,
    integrityStatus: 'VERIFIED',
    integrityMessage: 'SHA-256 integrity verified.',
    fileUrl: '/api/bookings/bk-1/attachments/att-cust-1/file',
    ...overrides,
  };
}

function makeTaskEvidence(
  overrides: Partial<RepairPassportResponse['tasks'][number]['acceptedEvidence'][number]> = {},
): RepairPassportResponse['tasks'][number]['acceptedEvidence'][number] {
  return {
    id: 'ev-1',
    requirementId: 'req-1',
    taskId: 'task-1',
    requirementType: 'IMAGE_QUALITY',
    label: 'Repair proof photo',
    version: 1,
    estimateVersion: 1,
    validationStatus: 'PASSED',
    isAcceptedSnapshot: true,
    isActiveAttempt: true,
    reason: 'Sharp and bright',
    syntheticFixture: false,
    uploadedAt: '2026-12-19T12:30:00.000Z',
    uploadedByName: 'Ravi',
    uploadedByRole: 'TECHNICIAN',
    hasFile: true,
    detectedMime: 'image/png',
    originalFilename: 'proof.png',
    byteSize: 4096,
    fileUrl: '/api/evidence/ev-1/file',
    integrity: {
      status: 'VERIFIED',
      message: 'SHA-256 verified',
    },
    metrics: null,
    decodedValue: null,
    matchedSkus: [],
    confidence: null,
    ...overrides,
  };
}

function makePassportFixture(
  intakePhotoItems: RepairPassportIntakePhotoItem[],
  acceptedEvidence = [makeTaskEvidence()],
  bookingId: string | null = 'bk-1',
): Pick<RepairPassportResponse, 'tasks' | 'intake'> {
  return {
    intake: {
      bookingId,
      serviceType: 'AC_SYSTEM_REPAIR',
      complaint: 'AC not cooling',
      complaintDetails: null,
      symptomDuration: null,
      preferredAppointmentAt: null,
      preferredDeliveryAt: null,
      odometerKm: 42000,
      fuelLevel: 'Half',
      existingCondition: null,
      damageNotes: null,
      inspectionChecklist: [],
      inspectionNotes: null,
      checkedInAt: null,
      inspectedAt: null,
      customFieldValues: [],
      customChecklistValues: [],
      intakePhotoItems,
    },
    tasks: [
      {
        id: 'task-1',
        repairType: 'AC_SYSTEM_REPAIR',
        description: 'Inspect condenser',
        status: 'COMPLETED',
        actualWork: 'Replaced O-ring',
        completedByName: 'Ravi',
        completedAt: '2026-12-19T12:45:00.000Z',
        requiredParts: [],
        issuedParts: [],
        partsConsumed: [],
        acceptedEvidence,
        attemptHistory: [],
      },
    ],
  };
}

test('Immediate printing blocked synchronously when enabling approved custom fields in Customer Preview', () => {
  const approvedPhoto = makePhoto({
    fieldId: 'cust_odometer',
    attachmentId: 'att-cust-1',
    customerDisplayAllowed: true,
  });
  const passport = makePassportFixture([approvedPhoto]);
  const loadedEv: Record<string, PassportImageLoadState> = {
    'ev-1': { status: 'loaded', url: 'blob:ev-1', error: null },
  };
  const selectedShareIds = new Set(['ev-1']);

  // Before enabling opt-in: photo is hidden and does not block customer print
  const beforeOptIn = computePassportPrintReadiness({
    passport,
    customerPreview: true,
    includeApprovedCustomFields: false,
    selectedShareIds,
    imageStates: loadedEv,
    intakeImageStates: {},
  });
  assert.equal(beforeOptIn.stillLoading, false);
  assert.equal(beforeOptIn.loadingIntakeCount, 0);
  assert.equal(beforeOptIn.hasIncompleteReportWarning, false);
  assert.equal(beforeOptIn.printMode, 'CUSTOMER_SAFE');
  assert.equal(beforeOptIn.printButtonLabel, 'Print Customer Report');

  // Immediately after checking opt-in (before fetch starts): MUST block printing synchronously
  const immediatelyAfterOptIn = computePassportPrintReadiness({
    passport,
    customerPreview: true,
    includeApprovedCustomFields: true,
    selectedShareIds,
    imageStates: loadedEv,
    intakeImageStates: {},
  });
  assert.equal(immediatelyAfterOptIn.stillLoading, true);
  assert.equal(immediatelyAfterOptIn.loadingIntakeCount, 1);
  assert.equal(immediatelyAfterOptIn.printButtonLabel, 'Loading Image (1)...');

  // While blob fetch/decode is in flight: MUST remain blocked
  const photoKey = getIntakePhotoStateKey(approvedPhoto);
  const whileLoading = computePassportPrintReadiness({
    passport,
    customerPreview: true,
    includeApprovedCustomFields: true,
    selectedShareIds,
    imageStates: loadedEv,
    intakeImageStates: {
      [photoKey]: { status: 'loading', url: null, error: null },
    },
  });
  assert.equal(whileLoading.stillLoading, true);
  assert.equal(whileLoading.loadingIntakeCount, 1);

  // Once blob is fetched AND decoded: Customer Report printing becomes enabled
  const afterLoaded = computePassportPrintReadiness({
    passport,
    customerPreview: true,
    includeApprovedCustomFields: true,
    selectedShareIds,
    imageStates: loadedEv,
    intakeImageStates: {
      [photoKey]: { status: 'loaded', url: 'blob:att-cust-1', error: null },
    },
  });
  assert.equal(afterLoaded.stillLoading, false);
  assert.equal(afterLoaded.hasIncompleteReportWarning, false);
  assert.equal(afterLoaded.printButtonLabel, 'Print Customer Report');
});

test('Failed visible intake image loading/decoding raises explicit warning and never looks complete', () => {
  const approvedPhoto = makePhoto({
    fieldId: 'cust_odometer',
    attachmentId: 'att-cust-1',
    customerDisplayAllowed: true,
  });
  const photoKey = getIntakePhotoStateKey(approvedPhoto);
  const passport = makePassportFixture([approvedPhoto]);

  const failedCustomer = computePassportPrintReadiness({
    passport,
    customerPreview: true,
    includeApprovedCustomFields: true,
    selectedShareIds: new Set(['ev-1']),
    imageStates: { 'ev-1': { status: 'loaded', url: 'blob:ev-1', error: null } },
    intakeImageStates: {
      [photoKey]: { status: 'error', url: null, error: 'Image failed to decode.' },
    },
  });
  assert.equal(failedCustomer.stillLoading, false);
  assert.equal(failedCustomer.failedIntakeCount, 1);
  assert.equal(failedCustomer.hasIncompleteReportWarning, true);
  assert.equal(failedCustomer.printButtonLabel, 'Print Customer Report (Warnings)');

  // Missing bookingId or fileUrl on a VERIFIED visible photo must also fail explicitly (never spin forever)
  const missingUrlPhoto = makePhoto({
    fieldId: 'cust_missing_url',
    attachmentId: 'att-cust-2',
    customerDisplayAllowed: true,
    fileUrl: null,
  });
  const missingUrlReadiness = computePassportPrintReadiness({
    passport: makePassportFixture([missingUrlPhoto]),
    customerPreview: true,
    includeApprovedCustomFields: true,
    selectedShareIds: new Set(['ev-1']),
    imageStates: { 'ev-1': { status: 'loaded', url: 'blob:ev-1', error: null } },
    intakeImageStates: {},
  });
  assert.equal(missingUrlReadiness.stillLoading, false);
  assert.equal(missingUrlReadiness.failedIntakeCount, 1);
  assert.equal(missingUrlReadiness.hasIncompleteReportWarning, true);
});

test('Hidden internal-only photos NEVER affect Customer Preview readiness or leak warnings', () => {
  const internalBroken = makePhoto({
    fieldId: 'internal_tampered',
    attachmentId: 'att-int-1',
    customerDisplayAllowed: false,
    integrityStatus: 'INTEGRITY_MISMATCH',
    integrityMessage: 'SHA-256 mismatch',
    fileUrl: null,
  });
  const internalLoading = makePhoto({
    fieldId: 'internal_loading',
    attachmentId: 'att-int-2',
    customerDisplayAllowed: false,
    integrityStatus: 'VERIFIED',
  });
  const internalFailed = makePhoto({
    fieldId: 'internal_failed',
    attachmentId: 'att-int-3',
    customerDisplayAllowed: false,
    integrityStatus: 'VERIFIED',
  });
  const customerOk = makePhoto({
    fieldId: 'cust_ok',
    attachmentId: 'att-cust-1',
    customerDisplayAllowed: true,
    integrityStatus: 'VERIFIED',
  });
  const passport = makePassportFixture([
    internalBroken,
    internalLoading,
    internalFailed,
    customerOk,
  ]);
  const loadedEv = { 'ev-1': { status: 'loaded' as const, url: 'blob:ev-1', error: null } };
  const intakeImageStates: Record<string, PassportImageLoadState> = {
    [getIntakePhotoStateKey(internalLoading)]: { status: 'loading', url: null, error: null },
    [getIntakePhotoStateKey(internalFailed)]: { status: 'error', url: null, error: 'HTTP 403' },
    [getIntakePhotoStateKey(customerOk)]: { status: 'loaded', url: 'blob:cust-1', error: null },
  };

  // Customer Preview (with opt-in enabled) MUST ignore all three internal-only photos completely
  const visibleForCustomer = getVisibleIntakePhotos(passport.intake.intakePhotoItems, true, true);
  assert.deepEqual(
    visibleForCustomer.map((p) => p.fieldId),
    ['cust_ok'],
  );

  const customerReadiness = computePassportPrintReadiness({
    passport,
    customerPreview: true,
    includeApprovedCustomFields: true,
    selectedShareIds: new Set(['ev-1']),
    imageStates: loadedEv,
    intakeImageStates,
  });
  assert.equal(customerReadiness.stillLoading, false);
  assert.equal(customerReadiness.loadingIntakeCount, 0);
  assert.equal(customerReadiness.failedIntakeCount, 0);
  assert.equal(customerReadiness.missingIntakeIntegrityCount, 0);
  assert.equal(customerReadiness.hasIncompleteReportWarning, false);
  assert.equal(customerReadiness.printMode, 'CUSTOMER_SAFE');
  assert.equal(customerReadiness.printButtonLabel, 'Print Customer Report');

  // Staff View MUST see and account for all internal-only photos AND clearly label print mode as STAFF_INTERNAL
  const staffReadiness = computePassportPrintReadiness({
    passport,
    customerPreview: false,
    includeApprovedCustomFields: false,
    selectedShareIds: new Set(['ev-1']),
    imageStates: loadedEv,
    intakeImageStates,
  });
  assert.equal(staffReadiness.stillLoading, true);
  assert.equal(staffReadiness.loadingIntakeCount, 1);
  assert.equal(staffReadiness.failedIntakeCount, 1);
  assert.equal(staffReadiness.missingIntakeIntegrityCount, 1);
  assert.equal(staffReadiness.hasIncompleteReportWarning, true);
  assert.equal(staffReadiness.printMode, 'STAFF_INTERNAL');
  assert.match(staffReadiness.printButtonLabel, /Loading Image/i);
});

test('Staff printing distinguishes internal copy label and duplicate attachmentId across fields tracked independently', () => {
  const sharedA = makePhoto({
    fieldId: 'front_photo',
    attachmentId: 'same-att',
    customerDisplayAllowed: false,
  });
  const sharedB = makePhoto({
    fieldId: 'side_photo',
    attachmentId: 'same-att',
    customerDisplayAllowed: false,
  });
  const passport = makePassportFixture([sharedA, sharedB]);
  const loadedEv = { 'ev-1': { status: 'loaded' as const, url: 'blob:ev-1', error: null } };

  const onlyFirstLoaded = computePassportPrintReadiness({
    passport,
    customerPreview: false,
    includeApprovedCustomFields: false,
    selectedShareIds: new Set(['ev-1']),
    imageStates: loadedEv,
    intakeImageStates: {
      [getIntakePhotoStateKey(sharedA)]: { status: 'loaded', url: 'blob:same', error: null },
    },
  });
  assert.equal(onlyFirstLoaded.stillLoading, true);
  assert.equal(onlyFirstLoaded.loadingIntakeCount, 1);

  const bothLoaded = computePassportPrintReadiness({
    passport,
    customerPreview: false,
    includeApprovedCustomFields: false,
    selectedShareIds: new Set(['ev-1']),
    imageStates: loadedEv,
    intakeImageStates: {
      [getIntakePhotoStateKey(sharedA)]: { status: 'loaded', url: 'blob:same', error: null },
      [getIntakePhotoStateKey(sharedB)]: { status: 'loaded', url: 'blob:same', error: null },
    },
  });
  assert.equal(bothLoaded.stillLoading, false);
  assert.equal(bothLoaded.hasIncompleteReportWarning, false);
  assert.equal(bothLoaded.printMode, 'STAFF_INTERNAL');
  assert.equal(bothLoaded.printButtonLabel, 'Print Staff Copy (Internal)');
});

test('Unchecked task evidence stays excluded in Customer Preview while verified integrity failures remain flagged', () => {
  const brokenEv = makeTaskEvidence({
    id: 'ev-broken',
    integrity: { status: 'INTEGRITY_MISMATCH', message: 'Tampered bytes' },
    fileUrl: null,
  });
  const uncheckedEv = makeTaskEvidence({ id: 'ev-unchecked' });
  const passport = makePassportFixture([], [brokenEv, uncheckedEv]);

  const readiness = computePassportPrintReadiness({
    passport,
    customerPreview: true,
    includeApprovedCustomFields: false,
    selectedShareIds: new Set(),
    imageStates: {},
    intakeImageStates: {},
  });
  assert.equal(readiness.stillLoading, false);
  assert.equal(readiness.missingIntegrityCount, 1);
  assert.equal(readiness.hasIncompleteReportWarning, true);
});

test('Historical JOB-2026-0001 passport preserves zero intake photo interference in disposable backup copy', async () => {
  const backupDir = preferLocalBackupOrNull(
    path.resolve('backups/data-backup-pre-setup-2026-12-19T16-20-03-780Z'),
  );
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zauto-print-ready-'));
  const dataDir = path.join(tmpRoot, 'data');
  if (backupDir) {
    fs.cpSync(backupDir, dataDir, { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'evidence'), { recursive: true });
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-print-syn-' });
    fs.cpSync(syn.dataDir, dataDir, { recursive: true });
  }

  const ctx = await createApiServer({ dataDir, demoMode: true });
  const server = http.createServer(ctx.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'advisor.chn' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const oldJob = ctx.store.getSnapshot().jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(oldJob);

    const passRes = await fetch(`${baseUrl}/api/jobs/${oldJob.id}/passport`, {
      headers: { Cookie: cookie },
    });
    assert.equal(passRes.status, 200);
    const passport = (await passRes.json()) as RepairPassportResponse;
    assert.equal(passport.workshopSetup, null);
    assert.equal(passport.intake.intakePhotoItems?.length ?? 0, 0);

    const imageStates: Record<string, PassportImageLoadState> = {};
    const selectedShareIds = new Set<string>();
    for (const t of passport.tasks) {
      for (const ev of t.acceptedEvidence) {
        if (ev.hasFile && ev.integrity.status === 'VERIFIED') {
          imageStates[ev.id] = { status: 'loaded', url: `blob:${ev.id}`, error: null };
          selectedShareIds.add(ev.id);
        }
      }
    }

    const customerReady = computePassportPrintReadiness({
      passport,
      customerPreview: true,
      includeApprovedCustomFields: true,
      selectedShareIds,
      imageStates,
      intakeImageStates: {},
    });
    assert.equal(customerReady.stillLoading, false);
    assert.equal(customerReady.hasIncompleteReportWarning, false);
    assert.equal(customerReady.printButtonLabel, 'Print Customer Report');

    const staffReady = computePassportPrintReadiness({
      passport,
      customerPreview: false,
      includeApprovedCustomFields: false,
      selectedShareIds,
      imageStates,
      intakeImageStates: {},
    });
    assert.equal(staffReady.stillLoading, false);
    assert.equal(staffReady.hasIncompleteReportWarning, false);
    assert.equal(staffReady.printButtonLabel, 'Print Staff Copy (Internal)');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
