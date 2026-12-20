import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import type {
  Booking,
  Customer,
  InventoryItem,
  InventoryReservation,
  JobDetailResponse,
  JobListItem,
  PublicUser,
  Vehicle,
} from '../src/shared/types.ts';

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

async function loginAs(
  baseUrl: string,
  username: string,
  password: string,
): Promise<{ cookie: string; user: PublicUser }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `Expected login 200 for ${username}, got ${res.status}`);
  const cookie = extractCookie(res);
  const body = (await res.json()) as { user: PublicUser };
  return { cookie, user: body.user };
}

async function apiJson<T>(
  baseUrl: string,
  method: string,
  route: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; data: T & { code?: string; message?: string } }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Cookie: cookie,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await res.json()) as T & { code?: string; message?: string };
  return { status: res.status, data };
}

test('T07–T15: Complete Phase 2 core workshop workflow, guards, concurrency, and persistence', async () => {
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-phase2-data-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const demoPassword = process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026';
  const openServers: Array<{ close: () => Promise<void> }> = [];

  try {
    const srv1 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv1);

    const advisorChn = await loginAs(srv1.baseUrl, 'advisor.chn', demoPassword);
    const advisorCbe = await loginAs(srv1.baseUrl, 'advisor.cbe', demoPassword);
    const manager = await loginAs(srv1.baseUrl, 'manager.demo', demoPassword);
    const techChn = await loginAs(srv1.baseUrl, 'tech.chn', demoPassword);
    const techCbe = await loginAs(srv1.baseUrl, 'tech.cbe', demoPassword);
    const partsChn = await loginAs(srv1.baseUrl, 'parts.chn', demoPassword);

    // =========================================================================
    // T07: Customer and vehicle registration + edit + server-generated UUIDs
    // =========================================================================
    const createCust = await apiJson<{ customer: Customer }>(
      srv1.baseUrl,
      'POST',
      '/api/customers',
      advisorChn.cookie,
      {
        name: 'Ananya Sundaram',
        contact: '+91-98401-55210',
        branchId: 'chennai',
      },
    );
    assert.equal(createCust.status, 201);
    const cust1 = createCust.data.customer;
    assert.match(cust1.id, /^[0-9a-f-]{36}$/i);

    const patchCust = await apiJson<{ customer: Customer }>(
      srv1.baseUrl,
      'PATCH',
      `/api/customers/${cust1.id}`,
      advisorChn.cookie,
      { name: 'Ananya S.Sundaram', contact: '+91-98401-55299' },
    );
    assert.equal(patchCust.status, 200);
    assert.equal(patchCust.data.customer.name, 'Ananya S.Sundaram');

    const createVeh = await apiJson<{ vehicle: Vehicle }>(
      srv1.baseUrl,
      'POST',
      '/api/vehicles',
      advisorChn.cookie,
      {
        customerId: cust1.id,
        branchId: 'chennai',
        registration: 'tn 09 ab 4421',
        make: 'Hyundai',
        model: 'i20',
        year: 2021,
        engineVariant: '1.2L Petrol',
        fuel: 'Petrol',
      },
    );
    assert.equal(createVeh.status, 201);
    const veh1 = createVeh.data.vehicle;
    assert.match(veh1.id, /^[0-9a-f-]{36}$/i);
    assert.equal(veh1.registration, 'TN09AB4421');

    const patchVeh = await apiJson<{ vehicle: Vehicle }>(
      srv1.baseUrl,
      'PATCH',
      `/api/vehicles/${veh1.id}`,
      advisorChn.cookie,
      { engineVariant: '1.2L Kappa Petrol' },
    );
    assert.equal(patchVeh.status, 200);
    assert.equal(patchVeh.data.vehicle.engineVariant, '1.2L Kappa Petrol');

    // Cross-branch customer/vehicle access denied
    const crossCust = await apiJson<{ customers: Customer[] }>(
      srv1.baseUrl,
      'GET',
      '/api/customers',
      advisorCbe.cookie,
    );
    assert.equal(crossCust.status, 200);
    assert.equal(crossCust.data.customers.some((c) => c.id === cust1.id), false);

    // =========================================================================
    // T10: Validation errors & duplicate registration check
    // =========================================================================
    const invalidCust = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      '/api/customers',
      advisorChn.cookie,
      { name: '', contact: '', branchId: 'chennai' },
    );
    assert.equal(invalidCust.status, 400);
    assert.equal(invalidCust.data.code, 'VALIDATION_ERROR');

    const dupVeh = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      '/api/vehicles',
      advisorChn.cookie,
      {
        customerId: cust1.id,
        branchId: 'chennai',
        registration: 'TN-09 AB 4421'.replace('-', ''),
        make: 'Hyundai',
        model: 'i20',
        year: 2021,
        engineVariant: '1.2L Petrol',
        fuel: 'Petrol',
      },
    );
    assert.equal(dupVeh.status, 409);
    assert.equal(dupVeh.data.code, 'DUPLICATE_REGISTRATION');

    // =========================================================================
    // T08: Regular booking -> check-in -> initial inspection -> job card creation
    // =========================================================================
    const bookingRes = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn.cookie,
      {
        customerId: cust1.id,
        vehicleId: veh1.id,
        branchId: 'chennai',
        complaint: 'AC cooling weak in city traffic and minor engine oil filter service due.',
        walkIn: false,
      },
    );
    assert.equal(bookingRes.status, 201);
    const booking1 = bookingRes.data.booking;
    assert.equal(booking1.status, 'BOOKED');
    assert.equal(booking1.walkIn, false);

    // T09/stage-gate check: cannot inspect or create job card before check-in
    const earlyInspect = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${booking1.id}/inspect`,
      advisorChn.cookie,
      { odometerKm: 34210, fuelLevel: 'HALF', notes: 'Attempting early inspect' },
    );
    assert.equal(earlyInspect.status, 409);
    assert.equal(earlyInspect.data.code, 'INVALID_STAGE');

    const earlyJobCard = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${booking1.id}/job-card`,
      advisorChn.cookie,
      {},
    );
    assert.equal(earlyJobCard.status, 409);
    assert.equal(earlyJobCard.data.code, 'INVALID_STAGE');

    const checkIn1 = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${booking1.id}/check-in`,
      advisorChn.cookie,
      {},
    );
    assert.equal(checkIn1.status, 200);
    assert.equal(checkIn1.data.booking.status, 'CHECKED_IN');

    const inspect1 = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${booking1.id}/inspect`,
      advisorChn.cookie,
      { odometerKm: 34210, fuelLevel: 'HALF', notes: 'Front bumper minor scuff; AC airflow weak.' },
    );
    assert.equal(inspect1.status, 200);
    assert.equal(inspect1.data.booking.status, 'INSPECTED');

    const createJob1 = await apiJson<{ booking: Booking; job: { id: string; displayNumber: string; stage: string; revision: number } }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${booking1.id}/job-card`,
      advisorChn.cookie,
      {},
    );
    assert.equal(createJob1.status, 201);
    assert.equal(createJob1.data.booking.status, 'JOB_CREATED');
    assert.equal(createJob1.data.booking.jobId, createJob1.data.job.id);
    assert.equal(createJob1.data.job.stage, 'JOB_CREATED');
    assert.match(createJob1.data.job.displayNumber, /^JOB-\d{4}-0001$/);
    const job1Id = createJob1.data.job.id;

    // =========================================================================
    // T09: Walk-in booking follows same check-in & inspection flow (no bypass)
    // =========================================================================
    const walkInVeh = await apiJson<{ vehicle: Vehicle }>(
      srv1.baseUrl,
      'POST',
      '/api/vehicles',
      advisorChn.cookie,
      {
        customerId: cust1.id,
        branchId: 'chennai',
        registration: 'TN09XY7788',
        make: 'Maruti Suzuki',
        model: 'Swift',
        year: 2020,
        engineVariant: '1.2L K12M',
        fuel: 'Petrol',
      },
    );
    assert.equal(walkInVeh.status, 201);

    const walkInBookingRes = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn.cookie,
      {
        customerId: cust1.id,
        vehicleId: walkInVeh.data.vehicle.id,
        branchId: 'chennai',
        complaint: 'AC compressor clutch noisy on idle (walk-in).',
        walkIn: true,
      },
    );
    assert.equal(walkInBookingRes.status, 201);
    const walkInId = walkInBookingRes.data.booking.id;
    assert.equal(walkInBookingRes.data.booking.status, 'BOOKED');
    assert.equal(walkInBookingRes.data.booking.walkIn, true);

    // Cannot create job card directly on walk-in without check-in & inspect
    const walkInBypass = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${walkInId}/job-card`,
      advisorChn.cookie,
      {},
    );
    assert.equal(walkInBypass.status, 409);

    const walkInCheckIn = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${walkInId}/check-in`,
      advisorChn.cookie,
      {},
    );
    assert.equal(walkInCheckIn.status, 200);
    const walkInInspect = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${walkInId}/inspect`,
      techChn.cookie,
      { odometerKm: 41800, fuelLevel: 'THREE_QUARTERS', notes: 'AC blower warm at idle.' },
    );
    assert.equal(walkInInspect.status, 200);
    const walkInJob = await apiJson<{ job: { id: string; displayNumber: string } }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${walkInId}/job-card`,
      advisorChn.cookie,
      {},
    );
    assert.equal(walkInJob.status, 201);
    const job2NoPartsId = walkInJob.data.job.id;

    // =========================================================================
    // T11: Invalid stage transition (assign or start before approval) rejected
    // =========================================================================
    let detail1 = (await apiJson<JobDetailResponse>(srv1.baseUrl, 'GET', `/api/jobs/${job1Id}`, advisorChn.cookie)).data;
    const preApprovalAssign = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/assign`,
      manager.cookie,
      {
        expectedRevision: detail1.job.revision,
        assignedTechnicianId: techChn.user.id,
        bay: 'Bay 1',
      },
    );
    assert.equal(preApprovalAssign.status, 409);
    assert.equal(preApprovalAssign.data.code, 'INVALID_STAGE');

    const preApprovalStart = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/start`,
      techChn.cookie,
      { expectedRevision: detail1.job.revision },
    );
    assert.equal(preApprovalStart.status, 409);
    assert.equal(preApprovalStart.data.code, 'INVALID_STAGE');

    // =========================================================================
    // T12: Versioned estimates, customer decline -> revise -> approve + snapshot
    // =========================================================================
    // First update diagnosis & DTC on the single connected job card
    const diagPatch = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${job1Id}`,
      advisorChn.cookie,
      {
        expectedRevision: detail1.job.revision,
        dtc: ['P0530', 'U0100'],
        diagnosis: 'Low refrigerant charge and clogged oil filter assembly.',
      },
    );
    assert.equal(diagPatch.status, 200);
    detail1 = diagPatch.data;

    // Estimate v1
    const estV1 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/estimate`,
      advisorChn.cookie,
      {
        expectedRevision: detail1.job.revision,
        notes: 'Initial estimate v1 with AC check and oil filter replacement.',
        items: [
          {
            repairType: 'AC_SYSTEM_REPAIR',
            description: 'AC condenser flush and pressure check (no replacement parts)',
            labourPaise: 150000,
            noPartsRequired: true,
            parts: [],
          },
          {
            repairType: 'OIL_FILTER_REPLACEMENT',
            description: 'Replace engine oil filter cartridge',
            labourPaise: 60000,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1, unitPricePaise: 45000 }],
          },
        ],
      },
    );
    assert.equal(estV1.status, 200);
    assert.equal(estV1.data.job.stage, 'ESTIMATED');
    assert.equal(estV1.data.job.estimateVersion, 1);
    assert.equal(estV1.data.job.estimate?.totalPaise, 255000);
    detail1 = estV1.data;

    // Customer DECLINES v1 -> stays ESTIMATED, recorded in approvalHistory
    const declineV1 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/approve`,
      advisorChn.cookie,
      {
        expectedRevision: detail1.job.revision,
        decision: 'DECLINED',
        customerName: 'Ananya S.Sundaram',
        note: 'Requested lower AC labour charge.',
      },
    );
    assert.equal(declineV1.status, 200);
    assert.equal(declineV1.data.job.stage, 'ESTIMATED');
    assert.equal(declineV1.data.job.approvalHistory.length, 1);
    assert.equal(declineV1.data.job.approval?.decision, 'DECLINED');
    assert.equal(declineV1.data.tasks.length, 0);
    detail1 = declineV1.data;

    // Revise to Estimate v2
    const estV2 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/estimate`,
      advisorChn.cookie,
      {
        expectedRevision: detail1.job.revision,
        notes: 'Revised v2 with discounted AC inspection labour.',
        items: [
          {
            repairType: 'AC_SYSTEM_REPAIR',
            description: 'AC condenser flush and pressure check (no replacement parts)',
            labourPaise: 120000,
            noPartsRequired: true,
            parts: [],
          },
          {
            repairType: 'OIL_FILTER_REPLACEMENT',
            description: 'Replace engine oil filter cartridge',
            labourPaise: 60000,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-FILTER-I20-A', qty: 1, unitPricePaise: 45000 }],
          },
        ],
      },
    );
    assert.equal(estV2.status, 200);
    assert.equal(estV2.data.job.estimateVersion, 2);
    assert.equal(estV2.data.job.estimateHistory.length, 2);
    assert.equal(estV2.data.job.estimate?.totalPaise, 225000);
    detail1 = estV2.data;

    // Customer APPROVES v2 -> tasks & snapshotted jobRequirements created
    const approveV2 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/approve`,
      advisorChn.cookie,
      {
        expectedRevision: detail1.job.revision,
        decision: 'APPROVED',
        customerName: 'Ananya S.Sundaram',
        note: 'Approved v2 over phone.',
      },
    );
    assert.equal(approveV2.status, 200);
    assert.equal(approveV2.data.job.stage, 'APPROVED');
    assert.equal(approveV2.data.job.approvalHistory.length, 2);
    assert.equal(approveV2.data.tasks.length, 2);
    const oilTask = approveV2.data.tasks.find((t) => t.repairType === 'OIL_FILTER_REPLACEMENT')!;
    assert.ok(oilTask, 'OIL_FILTER_REPLACEMENT task should exist');
    assert.equal(
      approveV2.data.requirements.filter(
        (r) =>
          r.taskId === oilTask.id &&
          r.type === 'PART_CODE' &&
          r.requirementKey === 'part-code' &&
          r.estimateVersion === 2,
      ).length,
      1,
      'Snapshotted requirements must include conditional PART_CODE exactly once without duplication',
    );
    assert.equal(
      approveV2.data.requirements.filter(
        (r) =>
          r.taskId === oilTask.id &&
          r.type === 'MATERIAL_ISSUE' &&
          r.requirementKey === 'material-issue' &&
          r.estimateVersion === 2,
      ).length,
      1,
      'Snapshotted requirements must include MATERIAL_ISSUE exactly once for replacement SKU task',
    );
    detail1 = approveV2.data;

    // =========================================================================
    // T13: Role & branch validation for technician assignment
    // =========================================================================
    // Unauthorized role (TECHNICIAN) cannot assign
    const unauthAssign = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/assign`,
      techChn.cookie,
      {
        expectedRevision: detail1.job.revision,
        assignedTechnicianId: techChn.user.id,
        bay: 'Bay 2',
      },
    );
    assert.equal(unauthAssign.status, 403);

    // Cross-branch technician (tech.cbe on chennai job) rejected
    const wrongBranchTech = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/assign`,
      manager.cookie,
      {
        expectedRevision: detail1.job.revision,
        assignedTechnicianId: techCbe.user.id,
        bay: 'Bay 2',
      },
    );
    assert.equal(wrongBranchTech.status, 403);
    assert.equal(wrongBranchTech.data.code, 'FORBIDDEN_TECH_BRANCH');

    // Valid assignment
    const assignOk = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/assign`,
      manager.cookie,
      {
        expectedRevision: detail1.job.revision,
        assignedTechnicianId: techChn.user.id,
        bay: 'Bay 2',
      },
    );
    assert.equal(assignOk.status, 200);
    assert.equal(assignOk.data.job.stage, 'ASSIGNED');
    assert.equal(assignOk.data.job.assignedTechnicianId, techChn.user.id);
    detail1 = assignOk.data;

    // =========================================================================
    // T14: Parts reservation, double-submit guard, stock insufficiency, no-parts
    // =========================================================================
    const invBeforeRes = await apiJson<{ items: InventoryItem[] }>(
      srv1.baseUrl,
      'GET',
      '/api/inventory',
      partsChn.cookie,
    );
    const filterBefore = invBeforeRes.data.items.find(
      (i) => i.branchId === 'chennai' && i.sku === 'DEMO-FILTER-I20-A',
    )!;
    assert.ok(filterBefore && filterBefore.availableQty >= 1);

    // Non-PARTS role blocked from allocating physical parts
    const advisorPartsDenied = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/allocate-parts`,
      advisorChn.cookie,
      { expectedRevision: detail1.job.revision, noPartsRequired: false },
    );
    assert.equal(advisorPartsDenied.status, 403);

    // PARTS role allocates required SKU
    const allocRevisionBefore = detail1.job.revision;
    const allocOk = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/allocate-parts`,
      partsChn.cookie,
      { expectedRevision: allocRevisionBefore, noPartsRequired: false },
    );
    assert.equal(allocOk.status, 200);
    assert.equal(allocOk.data.job.stage, 'PARTS_READY');
    assert.equal(allocOk.data.job.partsMode, 'ALLOCATED');
    assert.equal(allocOk.data.reservations.length, 1);
    assert.equal(allocOk.data.reservations[0].state, 'ISSUED');
    detail1 = allocOk.data;

    // Double-submit protection (using stale revision or already PARTS_READY stage) -> 409, no extra decrement
    const doubleAlloc = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/allocate-parts`,
      partsChn.cookie,
      { expectedRevision: allocRevisionBefore, noPartsRequired: false },
    );
    assert.equal(doubleAlloc.status, 409);

    const invAfterRes = await apiJson<{ items: InventoryItem[]; reservations: InventoryReservation[] }>(
      srv1.baseUrl,
      'GET',
      '/api/inventory',
      partsChn.cookie,
    );
    const filterAfter = invAfterRes.data.items.find(
      (i) => i.branchId === 'chennai' && i.sku === 'DEMO-FILTER-I20-A',
    )!;
    assert.equal(filterAfter.availableQty, filterBefore.availableQty - 1);
    assert.equal(filterAfter.reservedQty, filterBefore.reservedQty + 1);

    // Insufficient stock rejection on a fresh job requiring qty > available stock
    const overStockBooking = await apiJson<{ booking: Booking }>(
      srv1.baseUrl,
      'POST',
      '/api/bookings',
      advisorChn.cookie,
      {
        customerId: cust1.id,
        vehicleId: veh1.id,
        branchId: 'chennai',
        complaint: 'Bulk brake pad check exceeding available stock',
        walkIn: false,
      },
    );
    await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${overStockBooking.data.booking.id}/check-in`, advisorChn.cookie, {});
    await apiJson(srv1.baseUrl, 'POST', `/api/bookings/${overStockBooking.data.booking.id}/inspect`, advisorChn.cookie, {
      odometerKm: 34215,
      fuelLevel: 'HALF',
      notes: 'Stock boundary check',
    });
    const overJobCreated = await apiJson<{ job: { id: string; revision: number } }>(
      srv1.baseUrl,
      'POST',
      `/api/bookings/${overStockBooking.data.booking.id}/job-card`,
      advisorChn.cookie,
      {},
    );
    const overJobId = overJobCreated.data.job.id;
    const overEst = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${overJobId}/estimate`,
      advisorChn.cookie,
      {
        expectedRevision: overJobCreated.data.job.revision,
        notes: 'Exceeds stock intentionally',
        items: [
          {
            repairType: 'OIL_FILTER_REPLACEMENT',
            description: 'Excessive filter qty test',
            labourPaise: 50000,
            noPartsRequired: false,
            parts: [{ sku: 'DEMO-FILTER-I20-A', qty: 99, unitPricePaise: 45000 }],
          },
        ],
      },
    );
    const overApp = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${overJobId}/approve`,
      advisorChn.cookie,
      { expectedRevision: overEst.data.job.revision, decision: 'APPROVED', customerName: 'Ananya', note: '' },
    );
    const overAssign = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${overJobId}/assign`,
      manager.cookie,
      { expectedRevision: overApp.data.job.revision, assignedTechnicianId: techChn.user.id, bay: 'Bay 4' },
    );
    const overAlloc = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${overJobId}/allocate-parts`,
      partsChn.cookie,
      { expectedRevision: overAssign.data.job.revision, noPartsRequired: false },
    );
    assert.equal(overAlloc.status, 409);
    assert.equal(overAlloc.data.code, 'INSUFFICIENT_STOCK');

    // Explicit NO-PARTS repair workflow on walk-in job2NoPartsId
    let detail2 = (await apiJson<JobDetailResponse>(srv1.baseUrl, 'GET', `/api/jobs/${job2NoPartsId}`, advisorChn.cookie)).data;
    detail2 = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${job2NoPartsId}/estimate`, advisorChn.cookie, {
        expectedRevision: detail2.job.revision,
        notes: 'AC electrical relay cleaning only — zero spare parts.',
        items: [
          {
            repairType: 'AC_SYSTEM_REPAIR',
            description: 'AC clutch relay contact cleaning and airflow test',
            labourPaise: 90000,
            noPartsRequired: true,
            parts: [],
          },
        ],
      })
    ).data;
    detail2 = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${job2NoPartsId}/approve`, advisorChn.cookie, {
        expectedRevision: detail2.job.revision,
        decision: 'APPROVED',
        customerName: 'Ananya S.Sundaram',
        note: 'Approved walk-in repair',
      })
    ).data;
    detail2 = (
      await apiJson<JobDetailResponse>(srv1.baseUrl, 'POST', `/api/jobs/${job2NoPartsId}/assign`, advisorChn.cookie, {
        expectedRevision: detail2.job.revision,
        assignedTechnicianId: techChn.user.id,
        bay: 'Bay 3',
      })
    ).data;

    // Confirming without noPartsRequired=true is rejected 422
    const missingNoPartsConfirm = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job2NoPartsId}/allocate-parts`,
      partsChn.cookie,
      { expectedRevision: detail2.job.revision, noPartsRequired: false },
    );
    assert.equal(missingNoPartsConfirm.status, 422);

    const noPartsOk = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job2NoPartsId}/allocate-parts`,
      manager.cookie,
      { expectedRevision: detail2.job.revision, noPartsRequired: true },
    );
    assert.equal(noPartsOk.status, 200);
    assert.equal(noPartsOk.data.job.partsMode, 'NO_PARTS');
    assert.equal(noPartsOk.data.job.stage, 'PARTS_READY');
    detail2 = noPartsOk.data;

    // Technician starts repair & completes tasks on job1 and job2
    const startJob1 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/start`,
      techChn.cookie,
      { expectedRevision: detail1.job.revision },
    );
    assert.equal(startJob1.status, 200);
    assert.equal(startJob1.data.job.stage, 'IN_REPAIR');
    detail1 = startJob1.data;

    const completeTask1 = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/complete-task`,
      techChn.cookie,
      {
        expectedRevision: detail1.job.revision,
        taskId: detail1.tasks[0].id,
        actualWork: 'Flushed AC condenser fins and verified pressure gauges.',
        actualCause: 'Blocked condenser airflow and aged oil filter.',
      },
    );
    assert.equal(completeTask1.status, 200);
    assert.equal(completeTask1.data.tasks[0].status, 'COMPLETED');
    detail1 = completeTask1.data;

    // =========================================================================
    // T15: Optimistic concurrency conflict (409) & restart persistence check
    // =========================================================================
    const sharedRevision = detail1.job.revision;
    const editA = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${job1Id}`,
      techChn.cookie,
      {
        expectedRevision: sharedRevision,
        repairSummary: 'AC pressure restored; oil filter replacement in progress.',
      },
    );
    assert.equal(editA.status, 200);
    assert.equal(editA.data.job.revision, sharedRevision + 1);

    // Concurrent edit B using stale sharedRevision must fail with 409 REVISION_CONFLICT
    const editB = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'PATCH',
      `/api/jobs/${job1Id}`,
      advisorChn.cookie,
      {
        expectedRevision: sharedRevision,
        diagnosis: 'Stale overwrite attempt that must be rejected.',
      },
    );
    assert.equal(editB.status, 409);
    assert.equal(editB.data.code, 'REVISION_CONFLICT');

    // Verify Phase 5 endpoints enforce real RBAC & release preconditions (no longer 501 locked)
    const phase5InvoiceForbidden = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/invoice`,
      advisorChn.cookie,
      {},
    );
    assert.equal(phase5InvoiceForbidden.status, 403);
    assert.equal(phase5InvoiceForbidden.data.code, 'FORBIDDEN_ROLE');

    const phase5ReleaseBlocked = await apiJson<Record<string, unknown>>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${job1Id}/release`,
      advisorChn.cookie,
      {},
    );
    assert.equal(phase5ReleaseBlocked.status, 409);
    assert.equal(phase5ReleaseBlocked.data.code, 'RELEASE_BLOCKED');

    // Cancelling overJobId releases nothing since allocation failed (0 issued reservations)
    const cancelOver = await apiJson<JobDetailResponse>(
      srv1.baseUrl,
      'POST',
      `/api/jobs/${overJobId}/cancel`,
      manager.cookie,
      { expectedRevision: overAssign.data.job.revision, reason: 'Stock insufficient test cleanup' },
    );
    assert.equal(cancelOver.status, 200);
    assert.equal(cancelOver.data.job.stage, 'CANCELLED');

    await srv1.close();

    // --- Restart server on SAME DATA_DIR and verify complete Phase 2 persistence ---
    const srv2 = await startTestHttpServer(tmpDataDir, cacheDir);
    openServers.push(srv2);
    const jobsList = await apiJson<{ jobs: JobListItem[] }>(
      srv2.baseUrl,
      'GET',
      '/api/jobs?branchId=chennai',
      advisorChn.cookie,
    );
    assert.equal(jobsList.status, 200);
    assert.equal(jobsList.data.jobs.length, 3);

    const persistedJob1 = await apiJson<JobDetailResponse>(
      srv2.baseUrl,
      'GET',
      `/api/jobs/${job1Id}`,
      advisorChn.cookie,
    );
    assert.equal(persistedJob1.status, 200);
    assert.equal(persistedJob1.data.customer.name, 'Ananya S.Sundaram');
    assert.equal(persistedJob1.data.vehicle.engineVariant, '1.2L Kappa Petrol');
    assert.equal(persistedJob1.data.job.stage, 'IN_REPAIR');
    assert.equal(persistedJob1.data.job.estimateVersion, 2);
    assert.equal(persistedJob1.data.job.approvalHistory.length, 2);
    assert.equal(persistedJob1.data.job.partsMode, 'ALLOCATED');
    assert.equal(persistedJob1.data.reservations[0].state, 'ISSUED');
    assert.equal(
      persistedJob1.data.job.repairSummary,
      'AC pressure restored; oil filter replacement in progress.',
    );

    const persistedInv = await apiJson<{ items: InventoryItem[] }>(
      srv2.baseUrl,
      'GET',
      '/api/inventory',
      partsChn.cookie,
    );
    const persistedFilter = persistedInv.data.items.find(
      (i) => i.branchId === 'chennai' && i.sku === 'DEMO-FILTER-I20-A',
    )!;
    assert.equal(persistedFilter.availableQty, filterBefore.availableQty - 1);
    assert.equal(persistedFilter.reservedQty, filterBefore.reservedQty + 1);

    await srv2.close();
  } finally {
    await Promise.allSettled(openServers.map((s) => s.close()));
    await fsp.rm(tmpDataDir, { recursive: true, force: true });
  }
});
