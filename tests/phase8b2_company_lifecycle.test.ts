import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { getSyntheticLegacyFixtureCopy, preferLocalBackupOrNull } from './helpers/syntheticFixtures.ts';
import {
  provisionCompanyInDraft,
  STANDARD_CONFIG_PACK_VERSION,
} from '../src/server/companyLifecycle.ts';
import { resolveAppConfig } from '../src/server/config.ts';
import { assertDevIdentityAllowed } from '../src/server/identityProvider.ts';
import type { StoreState } from '../src/server/schema.ts';
import {
  assertProductionDemoModeGuard,
  isPlatformAdminUser,
} from '../src/server/tenantSecurity.ts';
import { getDefaultReportTemplateContent } from '../src/server/reportDesigner.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

async function listen(app: Parameters<typeof http.createServer>[1]) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function apiJson(
  baseUrl: string,
  token: string | null,
  method: string,
  route: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(extraHeaders ?? {}),
  };
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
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

async function login(baseUrl: string, username: string, password: string) {
  const res = await apiJson(baseUrl, null, 'POST', '/api/auth/login', { username, password });
  assert.equal(res.status, 200, `Login failed for ${username}: ${JSON.stringify(res.json)}`);
  assert.ok(typeof res.json.sessionToken === 'string' && res.json.sessionToken.length > 0);
  return {
    token: res.json.sessionToken as string,
    user: res.json.user as Record<string, unknown>,
  };
}

test('Phase 8B.2: full two-company provisioning, config isolation, invitations, transfers, multi-role QC, and session revocation', async () => {
  const root = makeTempDir('zauto-p8b2-');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const cacheDir = path.resolve(process.cwd(), '.cache');

  const ctx = await createApiServer({
    dataDir,
    cacheDir,
    demoMode: true,
    computeEmbedding: async () => makeUnitVec(11),
  });
  const srv = await listen(ctx.app);

  try {
    // ------------------------------------------------------------------
    // Scenario 1, 2 & 4: Atomic idempotent provisioning of Company A & B
    // ------------------------------------------------------------------
    const idemA = `idem-apex-${crypto.randomUUID()}`;
    const provA = await apiJson(srv.baseUrl, null, 'POST', '/api/onboarding/companies', {
      idempotencyKey: idemA,
      companyName: 'Apex Auto Care',
      slug: 'apex-auto',
      firstBranchName: 'Apex Central',
      firstBranchCode: 'CEN',
      firstBranchCity: 'Chennai',
      countryCode: 'IN',
      currencyCode: 'INR',
      timezone: 'Asia/Kolkata',
      ownerName: 'Asha Owner',
      ownerEmail: 'asha@apexauto.example',
      ownerUsername: 'asha_apex',
      ownerPassword: 'ApexOwnerPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(provA.status, 201, JSON.stringify(provA.json));
    assert.equal(provA.json.idempotentReplay, false);
    assert.equal(provA.json.standardPackVersion, STANDARD_CONFIG_PACK_VERSION);
    const compA = provA.json.company as Record<string, unknown>;
    const branchA1 = provA.json.firstBranch as Record<string, unknown>;
    const ownerA = provA.json.ownerUser as Record<string, unknown>;
    const ownerAToken = provA.json.sessionToken as string;
    const compAId = compA.id as string;
    const branchA1Id = branchA1.id as string;
    assert.ok(ownerAToken);
    assert.equal(ownerA.tenantId, compAId);
    assert.deepEqual(ownerA.roles, ['ADMIN']);

    // Owner must NEVER receive platformAdmin: true
    const rawOwnerA = ctx.store.getSnapshot().users.find((u) => u.id === ownerA.id);
    assert.ok(rawOwnerA);
    assert.equal(rawOwnerA.platformAdmin, false);
    assert.equal(isPlatformAdminUser(rawOwnerA, ctx.config), false);

    // Duplicate request with same idempotencyKey replays without creating duplicates
    const replayA = await apiJson(srv.baseUrl, null, 'POST', '/api/onboarding/companies', {
      idempotencyKey: idemA,
      companyName: 'Apex Auto Care',
      slug: 'apex-auto',
      firstBranchName: 'Apex Central',
      countryCode: 'IN',
      currencyCode: 'INR',
      timezone: 'Asia/Kolkata',
      ownerName: 'Asha Owner',
      ownerEmail: 'asha@apexauto.example',
      ownerUsername: 'asha_apex',
      ownerPassword: 'ApexOwnerPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(replayA.status, 200, JSON.stringify(replayA.json));
    assert.equal(replayA.json.idempotentReplay, true);
    assert.equal((replayA.json.company as Record<string, unknown>).id, compAId);
    assert.equal(
      (ctx.store.getSnapshot().companies ?? []).filter((c) => c.slug === 'apex-auto').length,
      1,
    );

    // Different idempotency key with duplicate slug fails 409 COMPANY_SLUG_EXISTS
    const dupSlug = await apiJson(srv.baseUrl, null, 'POST', '/api/onboarding/companies', {
      idempotencyKey: `idem-dup-${crypto.randomUUID()}`,
      companyName: 'Apex Duplicate',
      slug: 'apex-auto',
      firstBranchName: 'Dup Branch',
      countryCode: 'IN',
      currencyCode: 'INR',
      timezone: 'Asia/Kolkata',
      ownerName: 'Dup Owner',
      ownerEmail: 'dup@apexauto.example',
      ownerUsername: 'dup_apex',
      ownerPassword: 'DupOwnerPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(dupSlug.status, 409);
    assert.equal(dupSlug.json.code, 'COMPANY_SLUG_EXISTS');

    // Provision Company B
    const provB = await apiJson(srv.baseUrl, null, 'POST', '/api/onboarding/companies', {
      idempotencyKey: `idem-beacon-${crypto.randomUUID()}`,
      companyName: 'Beacon Motors',
      slug: 'beacon-motors',
      firstBranchName: 'Beacon West',
      firstBranchCode: 'WST',
      firstBranchCity: 'Bengaluru',
      countryCode: 'IN',
      currencyCode: 'INR',
      timezone: 'Asia/Kolkata',
      ownerName: 'Bala Owner',
      ownerEmail: 'bala@beacon.example',
      ownerUsername: 'bala_beacon',
      ownerPassword: 'BeaconOwnerPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(provB.status, 201, JSON.stringify(provB.json));
    const compB = provB.json.company as Record<string, unknown>;
    const branchB1 = provB.json.firstBranch as Record<string, unknown>;
    const ownerBToken = provB.json.sessionToken as string;
    const compBId = compB.id as string;
    const branchB1Id = branchB1.id as string;

    // Verify independent standard config packs and zeroed tenantSequences
    const snapAfterProv = ctx.store.getSnapshot();
    const setupA = (snapAfterProv.workshopSetupSeries ?? []).filter((s) => s.tenantId === compAId);
    const setupB = (snapAfterProv.workshopSetupSeries ?? []).filter((s) => s.tenantId === compBId);
    const mastersA = (snapAfterProv.dropdownMasterSeries ?? []).filter((s) => s.tenantId === compAId);
    const mastersB = (snapAfterProv.dropdownMasterSeries ?? []).filter((s) => s.tenantId === compBId);
    const brandA = (snapAfterProv.brandingSeries ?? []).filter((s) => s.tenantId === compAId);
    const brandB = (snapAfterProv.brandingSeries ?? []).filter((s) => s.tenantId === compBId);
    const tplA = (snapAfterProv.reportTemplateSeries ?? []).filter((s) => s.tenantId === compAId);
    const tplB = (snapAfterProv.reportTemplateSeries ?? []).filter((s) => s.tenantId === compBId);
    assert.equal(setupA.length, 1);
    assert.equal(setupB.length, 1);
    assert.equal(mastersA.length, 1);
    assert.equal(mastersB.length, 1);
    assert.equal(brandA.length, 1);
    assert.equal(brandB.length, 1);
    assert.equal(tplA.length, 1);
    assert.equal(tplB.length, 1);
    assert.notEqual(setupA[0].id, setupB[0].id);
    assert.notEqual(mastersA[0].id, mastersB[0].id);
    assert.notEqual(brandA[0].id, brandB[0].id);
    assert.notEqual(tplA[0].id, tplB[0].id);

    const year = String(new Date().getUTCFullYear());
    assert.equal(snapAfterProv.tenantSequences?.[compAId]?.job?.[year], 0);
    assert.equal(snapAfterProv.tenantSequences?.[compBId]?.job?.[year], 0);

    // ------------------------------------------------------------------
    // Scenario 3: Failed provisioning rolls back atomically (0 partial rows)
    // ------------------------------------------------------------------
    const beforeRollback = ctx.store.getSnapshot();
    const companyCountBefore = (beforeRollback.companies ?? []).length;
    const branchCountBefore = beforeRollback.branches.length;
    const userCountBefore = beforeRollback.users.length;
    const membershipCountBefore = (beforeRollback.companyMemberships ?? []).length;
    await assert.rejects(
      () =>
        ctx.store.mutate((draft: StoreState) =>
          provisionCompanyInDraft(draft, {
            idempotencyKey: `idem-fail-${crypto.randomUUID()}`,
            companyName: 'Broken Garage',
            slug: 'broken-garage',
            firstBranchName: 'Broken Main',
            countryCode: 'IN',
            currencyCode: 'INR',
            timezone: 'Asia/Kolkata',
            ownerName: 'Fail Owner',
            ownerEmail: 'fail@broken.example',
            ownerUsername: 'fail_broken',
            ownerPassword: 'FailOwnerPass#1!',
            devIdentityConfirmed: true,
            __testInjectFailureAfterCompanyInsert: true,
          }),
        ),
      /Simulated mid-provisioning failure/,
    );
    const afterRollback = ctx.store.getSnapshot();
    assert.equal((afterRollback.companies ?? []).length, companyCountBefore);
    assert.equal(afterRollback.branches.length, branchCountBefore);
    assert.equal(afterRollback.users.length, userCountBefore);
    assert.equal((afterRollback.companyMemberships ?? []).length, membershipCountBefore);
    assert.equal(
      (afterRollback.companies ?? []).some((c) => c.slug === 'broken-garage'),
      false,
    );

    // ------------------------------------------------------------------
    // Scenario 5: Company A customizes setup/dropdown/branding/report without affecting Company B
    // ------------------------------------------------------------------
    // Save & publish custom master in Company A
    const masterASeries = mastersA[0];
    const mDraft = await apiJson(
      srv.baseUrl,
      ownerAToken,
      'PATCH',
      `/api/workshop-setup/masters/${masterASeries.id}/draft`,
      {
        expectedDraftRevision: 0,
        name: 'Apex Custom Concern Categories',
        description: 'Company A custom categories',
        scopeType: 'TENANT',
        branchId: null,
        items: [
          { id: 'cooling_issue', label: 'Apex Cooling Check', active: true, sortOrder: 0 },
          { id: 'ev_thermal', label: 'EV Thermal Alert', active: true, sortOrder: 1 },
        ],
        changeSummary: 'Company A custom master update',
      },
    );
    assert.equal(mDraft.status, 200, JSON.stringify(mDraft.json));
    const mPub = await apiJson(
      srv.baseUrl,
      ownerAToken,
      'POST',
      `/api/workshop-setup/masters/${masterASeries.id}/publish`,
      { expectedDraftRevision: 1, changeSummary: 'Publish Company A master' },
    );
    assert.equal(mPub.status, 201, JSON.stringify(mPub.json));

    // Save & publish custom branding in Company A
    const brandASeries = brandA[0];
    const bDraft = await apiJson(
      srv.baseUrl,
      ownerAToken,
      'PUT',
      `/api/workshop-setup/branding/${brandASeries.id}/draft`,
      {
        expectedDraftRevision: 0,
        name: 'Apex Brand v2',
        scopeType: 'TENANT',
        branchId: null,
        displayWorkshopName: 'Apex Precision Auto',
        primaryColor: '#0E7490',
        secondaryColor: '#0F172A',
        contactPhone: '9000011111',
        contactEmail: 'care@apexauto.example',
        addressText: 'Apex Central, Chennai',
        registrationNote: 'GST-APEX-1',
        logoAssetId: null,
        typographyPreset: 'INTER',
        layoutPreset: 'EXECUTIVE_A4',
        headerNote: 'Apex header',
        footerNote: 'Apex footer',
        customerInstructions: 'Apex instructions',
        warrantyNotes: 'Apex warranty',
        changeSummary: 'Company A brand customization',
      },
    );
    assert.equal(bDraft.status, 200, JSON.stringify(bDraft.json));
    const bPub = await apiJson(
      srv.baseUrl,
      ownerAToken,
      'POST',
      `/api/workshop-setup/branding/${brandASeries.id}/publish`,
      { expectedDraftRevision: 1, changeSummary: 'Publish Apex Brand v2' },
    );
    assert.ok([200, 201].includes(bPub.status), JSON.stringify(bPub.json));

    // Save & publish custom report template in Company A
    const tplASeries = tplA[0];
    const defaultTpl = getDefaultReportTemplateContent();
    const tDraft = await apiJson(
      srv.baseUrl,
      ownerAToken,
      'PUT',
      `/api/workshop-setup/report-templates/${tplASeries.id}/draft`,
      {
        ...defaultTpl,
        expectedDraftRevision: 0,
        name: 'Apex Passport Layout v2',
        scopeType: 'TENANT',
        branchId: null,
        serviceType: null,
        sections: defaultTpl.sections.map((s) =>
          s.sectionId === 'repair_evidence' ? { ...s, displayLabel: 'Apex Verified Proof' } : s,
        ),
        changeSummary: 'Customize Apex report label',
      },
    );
    assert.equal(tDraft.status, 200, JSON.stringify(tDraft.json));
    const tPub = await apiJson(
      srv.baseUrl,
      ownerAToken,
      'POST',
      `/api/workshop-setup/report-templates/${tplASeries.id}/publish`,
      { expectedDraftRevision: 1, changeSummary: 'Publish Apex template v2' },
    );
    assert.ok([200, 201].includes(tPub.status), JSON.stringify(tPub.json));

    // Verify Company B configs remain completely unchanged
    const rdB = await apiJson(srv.baseUrl, ownerBToken, 'GET', '/api/workshop-setup/report-designer');
    assert.equal(rdB.status, 200, JSON.stringify(rdB.json));
    const brandListB = rdB.json.brandingSeries as Array<Record<string, unknown>>;
    assert.equal(brandListB.length, 1);
    assert.equal(brandListB[0].name, 'Beacon Motors Default Branding');
    const tplListB = rdB.json.reportTemplateSeries as Array<Record<string, unknown>>;
    assert.equal(tplListB.length, 1);
    assert.equal(tplListB[0].name, 'Beacon Motors Default Passport Template');

    // Cross-company read/edit of Company A config by Company B admin denied (404/403)
    const crossEditBrand = await apiJson(
      srv.baseUrl,
      ownerBToken,
      'PUT',
      `/api/workshop-setup/branding/${brandASeries.id}/draft`,
      {
        expectedDraftRevision: 0,
        name: 'Hijack Attempt',
        scopeType: 'TENANT',
        branchId: null,
        displayWorkshopName: 'Hijacked',
        primaryColor: '#DC2626',
        secondaryColor: '#000000',
        logoAssetId: null,
      },
    );
    assert.ok([403, 404].includes(crossEditBrand.status), `Expected 403/404, got ${crossEditBrand.status}`);

    const crossEditMaster = await apiJson(
      srv.baseUrl,
      ownerBToken,
      'PATCH',
      `/api/workshop-setup/masters/${masterASeries.id}/draft`,
      {
        expectedDraftRevision: 0,
        name: 'Hijack Master',
        scopeType: 'TENANT',
        branchId: null,
        items: [{ id: 'bad', label: 'Bad', active: true, sortOrder: 0 }],
      },
    );
    assert.ok([403, 404].includes(crossEditMaster.status), `Expected 403/404, got ${crossEditMaster.status}`);

    // Company A admin cannot access platform backup/seed routes (403)
    const backupCheck = await apiJson(srv.baseUrl, ownerAToken, 'GET', '/api/admin/backup/status');
    assert.equal(backupCheck.status, 403);

    // ------------------------------------------------------------------
    // Scenario 6 & 7: Branch creation, invitations, token hashing,
    // expiry/invalid/revoked/replay/email-mismatch checks, multi-company switch
    // ------------------------------------------------------------------
    const branchA2Res = await apiJson(srv.baseUrl, ownerAToken, 'POST', '/api/company/branches', {
      name: 'Apex South',
      code: 'STH',
      city: 'Chennai',
    });
    assert.equal(branchA2Res.status, 201, JSON.stringify(branchA2Res.json));
    const branchA2Id = (branchA2Res.json.branch as Record<string, unknown>).id as string;

    // Invite a Manager scoped to branch A1 only
    const mgrInvite = await apiJson(srv.baseUrl, ownerAToken, 'POST', '/api/company/invitations', {
      email: 'mgr@apexauto.example',
      role: 'MANAGER',
      roles: ['MANAGER'],
      branchIds: [branchA1Id],
      expiresInHours: 48,
    });
    assert.equal(mgrInvite.status, 201, JSON.stringify(mgrInvite.json));
    assert.equal(mgrInvite.json.emailSent, false);
    const mgrTokenPlain = mgrInvite.json.devInviteToken as string;
    assert.ok(mgrTokenPlain && mgrTokenPlain.length >= 24);

    // Plaintext token MUST NOT appear in state.json — only SHA-256 hash
    const persistedJson = fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8');
    assert.equal(persistedJson.includes(mgrTokenPlain), false);
    const expectedHash = crypto.createHash('sha256').update(mgrTokenPlain, 'utf8').digest('hex');
    assert.equal(persistedJson.includes(expectedHash), true);

    // Wrong email rejected (403)
    const badEmailAccept = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: mgrTokenPlain,
      email: 'other@apexauto.example',
      displayName: 'Impostor',
      username: 'impostor_x',
      password: 'ImpostorPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(badEmailAccept.status, 403);
    assert.equal(badEmailAccept.json.code, 'INVITATION_EMAIL_MISMATCH');

    // Invalid token rejected (404)
    const invalidToken = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: 'not-a-real-token-value-1234567890',
      email: 'mgr@apexauto.example',
      displayName: 'Mani Manager',
      username: 'mani_apex',
      password: 'ManagerPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(invalidToken.status, 404);

    // Valid acceptance works
    const mgrAccept = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: mgrTokenPlain,
      email: 'mgr@apexauto.example',
      displayName: 'Mani Manager',
      username: 'mani_apex',
      password: 'ManagerPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(mgrAccept.status, 200, JSON.stringify(mgrAccept.json));
    const mgrToken = mgrAccept.json.sessionToken as string;
    const mgrMembershipId = (mgrAccept.json.membership as Record<string, unknown>).id as string;

    // Replay of already-accepted token rejected (409)
    const replayInvite = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: mgrTokenPlain,
      email: 'mgr@apexauto.example',
      displayName: 'Mani Again',
      username: 'mani_again',
      password: 'ManagerPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(replayInvite.status, 409);
    assert.equal(replayInvite.json.code, 'INVITATION_ALREADY_ACCEPTED');

    // Revoked invitation rejected (410)
    const toRevoke = await apiJson(srv.baseUrl, ownerAToken, 'POST', '/api/company/invitations', {
      email: 'revoked@apexauto.example',
      role: 'ADVISOR',
      roles: ['ADVISOR'],
      branchIds: [branchA1Id],
    });
    assert.equal(toRevoke.status, 201);
    const revokeInvId = (toRevoke.json.invitation as Record<string, unknown>).id as string;
    const revokeTokenPlain = toRevoke.json.devInviteToken as string;
    const revokeRes = await apiJson(
      srv.baseUrl,
      ownerAToken,
      'POST',
      `/api/company/invitations/${revokeInvId}/revoke`,
    );
    assert.equal(revokeRes.status, 200);
    const acceptRevoked = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: revokeTokenPlain,
      email: 'revoked@apexauto.example',
      displayName: 'Revoked User',
      username: 'revoked_u',
      password: 'RevokedPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(acceptRevoked.status, 410);
    assert.equal(acceptRevoked.json.code, 'INVITATION_REVOKED');

    // Expired invitation rejected (410)
    const expInv = await apiJson(srv.baseUrl, ownerAToken, 'POST', '/api/company/invitations', {
      email: 'expired@apexauto.example',
      role: 'ADVISOR',
      roles: ['ADVISOR'],
      branchIds: [branchA1Id],
    });
    assert.equal(expInv.status, 201);
    const expInvId = (expInv.json.invitation as Record<string, unknown>).id as string;
    const expTokenPlain = expInv.json.devInviteToken as string;
    await ctx.store.mutate((draft) => {
      const target = (draft.membershipInvitations ?? []).find((i) => i.id === expInvId);
      assert.ok(target);
      target.expiresAt = new Date(Date.now() - 60_000).toISOString();
    });
    const acceptExpired = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: expTokenPlain,
      email: 'expired@apexauto.example',
      displayName: 'Expired User',
      username: 'expired_u',
      password: 'ExpiredPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(acceptExpired.status, 410);
    assert.equal(acceptExpired.json.code, 'INVITATION_EXPIRED');

    // Existing owner A creates a second company & switches active company cleanly
    const provAExtra = await apiJson(srv.baseUrl, ownerAToken, 'POST', '/api/onboarding/companies', {
      idempotencyKey: `idem-apex2-${crypto.randomUUID()}`,
      companyName: 'Apex Fleet Services',
      slug: 'apex-fleet',
      firstBranchName: 'Fleet Depot',
      countryCode: 'IN',
      currencyCode: 'INR',
      timezone: 'Asia/Kolkata',
    });
    assert.equal(provAExtra.status, 201, JSON.stringify(provAExtra.json));
    const compFleetId = (provAExtra.json.company as Record<string, unknown>).id as string;

    const switchRes = await apiJson(srv.baseUrl, ownerAToken, 'POST', '/api/auth/switch-company', {
      targetCompanyId: compFleetId,
    });
    assert.equal(switchRes.status, 200, JSON.stringify(switchRes.json));
    const fleetToken = switchRes.json.sessionToken as string;
    assert.equal((switchRes.json.user as Record<string, unknown>).tenantId, compFleetId);
    // Old owner token was rotated/revoked during switch
    const oldCheck = await apiJson(srv.baseUrl, ownerAToken, 'GET', '/api/auth/me');
    assert.equal(oldCheck.status, 401);
    // Switch back to Apex Auto Care for remaining assertions
    const switchBack = await apiJson(srv.baseUrl, fleetToken, 'POST', '/api/auth/switch-company', {
      targetCompanyId: compAId,
    });
    assert.equal(switchBack.status, 200);
    const activeOwnerAToken = switchBack.json.sessionToken as string;

    // ------------------------------------------------------------------
    // Scenario 8: Role escalation & last-admin protection
    // ------------------------------------------------------------------
    // Manager cannot invite ADMIN
    const mgrEscalate = await apiJson(srv.baseUrl, mgrToken, 'POST', '/api/company/invitations', {
      email: 'evil-admin@apexauto.example',
      role: 'ADMIN',
      roles: ['ADMIN'],
      branchIds: [branchA1Id],
    });
    assert.equal(mgrEscalate.status, 403);
    assert.equal(mgrEscalate.json.code, 'FORBIDDEN_ROLE_ESCALATION');

    // Manager cannot invite into a branch they don't hold (branchA2) or foreign company (branchB1)
    const mgrWrongBranch = await apiJson(srv.baseUrl, mgrToken, 'POST', '/api/company/invitations', {
      email: 'sth-tech@apexauto.example',
      role: 'TECHNICIAN',
      roles: ['TECHNICIAN'],
      branchIds: [branchA2Id],
    });
    assert.equal(mgrWrongBranch.status, 403);
    assert.equal(mgrWrongBranch.json.code, 'FORBIDDEN_BRANCH');

    const mgrForeignBranch = await apiJson(srv.baseUrl, mgrToken, 'POST', '/api/company/invitations', {
      email: 'b-tech@apexauto.example',
      role: 'TECHNICIAN',
      roles: ['TECHNICIAN'],
      branchIds: [branchB1Id],
    });
    assert.equal(mgrForeignBranch.status, 403);

    // Last-admin deactivation & demotion rejected (409 LAST_ADMIN_PROTECTED)
    const ownerAMemId = (provA.json.membership as Record<string, unknown>).id as string;
    const lastAdminDeact = await apiJson(
      srv.baseUrl,
      activeOwnerAToken,
      'POST',
      `/api/company/memberships/${ownerAMemId}/status`,
      { status: 'DEACTIVATED', reason: 'Attempt to lock out company' },
    );
    assert.equal(lastAdminDeact.status, 409);
    assert.equal(lastAdminDeact.json.code, 'LAST_ADMIN_PROTECTED');

    const lastAdminDemote = await apiJson(
      srv.baseUrl,
      activeOwnerAToken,
      'PATCH',
      `/api/company/memberships/${ownerAMemId}`,
      { role: 'MANAGER', roles: ['MANAGER'], branchIds: [branchA1Id], reason: 'Demote sole admin' },
    );
    assert.equal(lastAdminDemote.status, 409);
    assert.equal(lastAdminDemote.json.code, 'LAST_ADMIN_PROTECTED');

    // ------------------------------------------------------------------
    // Scenario 11: Cross-company employee administration denied (404/403)
    // ------------------------------------------------------------------
    const crossEditMember = await apiJson(
      srv.baseUrl,
      ownerBToken,
      'PATCH',
      `/api/company/memberships/${mgrMembershipId}`,
      { role: 'ADVISOR', roles: ['ADVISOR'], branchIds: [branchB1Id] },
    );
    assert.ok([403, 404].includes(crossEditMember.status));

    const crossDeactMember = await apiJson(
      srv.baseUrl,
      ownerBToken,
      'POST',
      `/api/company/memberships/${mgrMembershipId}/status`,
      { status: 'SUSPENDED', reason: 'Cross tenant attack' },
    );
    assert.ok([403, 404].includes(crossDeactMember.status));

    const crossTransfer = await apiJson(
      srv.baseUrl,
      ownerBToken,
      'POST',
      `/api/company/memberships/${mgrMembershipId}/transfer`,
      { toBranchIds: [branchB1Id], reason: 'Cross tenant transfer' },
    );
    assert.ok([403, 404].includes(crossTransfer.status));

    const crossRevoke = await apiJson(
      srv.baseUrl,
      ownerBToken,
      'POST',
      `/api/company/invitations/${expInvId}/revoke`,
    );
    assert.ok([403, 404].includes(crossRevoke.status));

    // ------------------------------------------------------------------
    // Scenario 12 & 14: Core workflow in newly provisioned Company A +
    // multi-role ['TECHNICIAN', 'QC'] blocked from self-QC
    // ------------------------------------------------------------------
    // Invite dual-role TECHNICIAN + QC and independent QC reviewer in Company A
    const dualInv = await apiJson(srv.baseUrl, activeOwnerAToken, 'POST', '/api/company/invitations', {
      email: 'dual@apexauto.example',
      role: 'TECHNICIAN',
      roles: ['TECHNICIAN', 'QC'],
      branchIds: [branchA1Id],
    });
    assert.equal(dualInv.status, 201);
    const dualAccept = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: dualInv.json.devInviteToken,
      email: 'dual@apexauto.example',
      displayName: 'Dev Dual TechQC',
      username: 'dev_dual',
      password: 'DualUserPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(dualAccept.status, 200);
    const dualToken = dualAccept.json.sessionToken as string;
    const dualUserId = (dualAccept.json.user as Record<string, unknown>).id as string;
    const dualMembershipId = (dualAccept.json.membership as Record<string, unknown>).id as string;

    const qcInv = await apiJson(srv.baseUrl, activeOwnerAToken, 'POST', '/api/company/invitations', {
      email: 'qc@apexauto.example',
      role: 'QC',
      roles: ['QC'],
      branchIds: [branchA1Id],
    });
    assert.equal(qcInv.status, 201);
    const qcAccept = await apiJson(srv.baseUrl, null, 'POST', '/api/invitations/accept', {
      token: qcInv.json.devInviteToken,
      email: 'qc@apexauto.example',
      displayName: 'Priya Independent QC',
      username: 'priya_qc',
      password: 'QcUserPass#1!',
      devIdentityConfirmed: true,
    });
    assert.equal(qcAccept.status, 200);
    const qcToken = qcAccept.json.sessionToken as string;

    // Seed a customer & vehicle in Company A branch A1 and create a booking -> job -> estimate -> approve -> assign -> QC
    const custId = `CUST-A-${crypto.randomUUID().slice(0, 6)}`;
    const vehId = `VEH-A-${crypto.randomUUID().slice(0, 6)}`;
    await ctx.store.mutate((draft) => {
      const ts = new Date().toISOString();
      draft.customers.push({
        id: custId,
        tenantId: compAId,
        branchId: branchA1Id,
        name: 'Karthik Customer',
        contact: '9888877777',
        demo: false,
        createdAt: ts,
        updatedAt: ts,
        createdBy: ownerA.id as string,
        updatedBy: ownerA.id as string,
      });
      draft.vehicles.push({
        id: vehId,
        tenantId: compAId,
        branchId: branchA1Id,
        customerId: custId,
        registration: 'TN09AX2026',
        make: 'Hyundai',
        model: 'Creta',
        year: 2024,
        engineVariant: '1.5L MPi',
        fuel: 'PETROL',
        demo: false,
        createdAt: ts,
        updatedAt: ts,
        createdBy: ownerA.id as string,
        updatedBy: ownerA.id as string,
      });
    });

    const bookingRes = await apiJson(srv.baseUrl, mgrToken, 'POST', '/api/bookings', {
      branchId: branchA1Id,
      customerId: custId,
      vehicleId: vehId,
      serviceType: 'GENERAL_SERVICE',
      scheduledDate: new Date().toISOString().slice(0, 10),
      complaint: 'Periodic service check and brake noise inspection',
    });
    assert.equal(bookingRes.status, 201, JSON.stringify(bookingRes.json));
    const bookingId = (bookingRes.json.booking as Record<string, unknown>).id as string;

    // Check-in, inspect, and create job card
    const checkInRes = await apiJson(srv.baseUrl, mgrToken, 'POST', `/api/bookings/${bookingId}/check-in`, {
      odometerKm: 18500,
      fuelLevel: 'HALF',
    });
    assert.equal(checkInRes.status, 200, JSON.stringify(checkInRes.json));

    const inspectRes = await apiJson(srv.baseUrl, mgrToken, 'POST', `/api/bookings/${bookingId}/inspect`, {
      odometerKm: 18500,
      fuelLevel: 'HALF',
      notes: 'Clean arrival condition',
    });
    assert.equal(inspectRes.status, 200, JSON.stringify(inspectRes.json));

    const jobCardRes = await apiJson(srv.baseUrl, mgrToken, 'POST', `/api/bookings/${bookingId}/job-card`, {});
    assert.equal(jobCardRes.status, 201, JSON.stringify(jobCardRes.json));
    const jobObj = jobCardRes.json.job as Record<string, unknown>;
    const jobAId = jobObj.id as string;
    let jobRev = Number(jobObj.revision);

    // Company B admin cannot view Company A's job card or passport
    const crossJob = await apiJson(srv.baseUrl, ownerBToken, 'GET', `/api/jobs/${jobAId}`);
    assert.ok([403, 404].includes(crossJob.status));
    const crossPassport = await apiJson(srv.baseUrl, ownerBToken, 'GET', `/api/jobs/${jobAId}/passport`);
    assert.ok([403, 404].includes(crossPassport.status));

    // Estimate -> approve -> assign dual-role technician
    const estRes = await apiJson(srv.baseUrl, mgrToken, 'POST', `/api/jobs/${jobAId}/estimate`, {
      expectedRevision: jobRev,
      diagnosis: 'Periodic service check required',
      notes: 'Standard periodic estimate',
      items: [
        {
          repairType: 'GENERAL_INSPECTION',
          description: 'Periodic inspection and service',
          labourPaise: 120000,
          noPartsRequired: true,
          parts: [],
        },
      ],
    });
    assert.equal(estRes.status, 200, JSON.stringify(estRes.json));
    jobRev = Number(((estRes.json.job ?? estRes.json) as Record<string, unknown>).revision);

    const approveRes = await apiJson(srv.baseUrl, mgrToken, 'POST', `/api/jobs/${jobAId}/approve`, {
      expectedRevision: jobRev,
      decision: 'APPROVED',
      customerName: 'Karthik Customer',
      note: 'Customer approved in workshop',
    });
    assert.equal(approveRes.status, 200, JSON.stringify(approveRes.json));
    jobRev = Number(((approveRes.json.job ?? approveRes.json) as Record<string, unknown>).revision);

    // Multi-role TECHNICIAN+QC can be assigned to the job
    const assignRes = await apiJson(srv.baseUrl, mgrToken, 'POST', `/api/jobs/${jobAId}/assign`, {
      expectedRevision: jobRev,
      assignedTechnicianId: dualUserId,
      bay: 'BAY-1',
    });
    assert.equal(assignRes.status, 200, JSON.stringify(assignRes.json));
    jobRev = Number(((assignRes.json.job ?? assignRes.json) as Record<string, unknown>).revision);

    // Verify passport works cleanly inside newly provisioned company
    const passportRes = await apiJson(srv.baseUrl, mgrToken, 'GET', `/api/jobs/${jobAId}/passport`);
    assert.equal(passportRes.status, 200, JSON.stringify(passportRes.json));

    // Advance job to QC_PENDING with completed task for isolated assertion of QC independence
    await ctx.store.mutate((draft) => {
      const j = draft.jobs.find((item) => item.id === jobAId);
      assert.ok(j);
      j.stage = 'QC_PENDING';
      const nowIso = new Date().toISOString();
      for (const t of draft.tasks.filter((item) => item.jobId === jobAId)) {
        t.status = 'COMPLETED';
        t.completedAt = nowIso;
        t.completedBy = dualUserId;
      }
    });

    // Dual-role TECHNICIAN+QC MUST be blocked from approving QC on own job (403 FORBIDDEN_SELF_QC)
    const selfQc = await apiJson(srv.baseUrl, dualToken, 'POST', `/api/jobs/${jobAId}/qc-review`, {
      expectedRevision: jobRev,
      decision: 'APPROVED',
      physicalInspectionConfirmed: true,
      notes: 'Attempting self approval',
    });
    assert.equal(selfQc.status, 403, JSON.stringify(selfQc.json));
    assert.equal(selfQc.json.code, 'FORBIDDEN_SELF_QC');

    // Independent QC reviewer passes independence check (blocked only by missing evidence on APPROVED, NOT self-QC)
    const indepApproveGate = await apiJson(srv.baseUrl, qcToken, 'POST', `/api/jobs/${jobAId}/qc-review`, {
      expectedRevision: jobRev,
      decision: 'APPROVED',
      physicalInspectionConfirmed: true,
      notes: 'Checking independence gate before evidence upload',
    });
    assert.notEqual(indepApproveGate.json.code, 'FORBIDDEN_SELF_QC');
    assert.equal(indepApproveGate.status, 409, JSON.stringify(indepApproveGate.json));
    assert.equal(indepApproveGate.json.code, 'QC_APPROVAL_BLOCKED');

    // Independent QC reviewer can submit a real review decision (REJECTED -> QC_REWORK, 200 OK)
    const indepQc = await apiJson(srv.baseUrl, qcToken, 'POST', `/api/jobs/${jobAId}/qc-review`, {
      expectedRevision: jobRev,
      decision: 'REJECTED',
      physicalInspectionConfirmed: true,
      notes: 'Independently checked; returning for mandatory evidence upload',
    });
    assert.equal(indepQc.status, 200, JSON.stringify(indepQc.json));

    // ------------------------------------------------------------------
    // Scenario 10: Audited branch transfer flags open assigned jobs & revokes sessions
    // ------------------------------------------------------------------
    const transferRes = await apiJson(
      srv.baseUrl,
      activeOwnerAToken,
      'POST',
      `/api/company/memberships/${dualMembershipId}/transfer`,
      {
        toBranchIds: [branchA2Id],
        reason: 'Seasonal capacity transfer to Apex South',
      },
    );
    assert.equal(transferRes.status, 200, JSON.stringify(transferRes.json));
    const tLog = transferRes.json.transferLog as Record<string, unknown>;
    assert.equal(tLog.openJobsFlaggedForReview, 1);
    assert.deepEqual(tLog.fromBranchIds, [branchA1Id]);
    assert.deepEqual(tLog.toBranchIds, [branchA2Id]);

    // Old dual-role session is IMMEDIATELY revoked (401)
    const staleDual = await apiJson(srv.baseUrl, dualToken, 'GET', '/api/auth/me');
    assert.equal(staleDual.status, 401);

    // Re-authenticated dual-role user is scoped to branchA2Id and denied branchA1Id
    const dualRelogin = await login(srv.baseUrl, 'dev_dual', 'DualUserPass#1!');
    assert.deepEqual(dualRelogin.user.allowedBranchIds, [branchA2Id]);
    const oldBranchDenied = await apiJson(srv.baseUrl, dualRelogin.token, 'GET', `/api/jobs/${jobAId}`);
    assert.equal(oldBranchDenied.status, 403);

    // Role change updates authorization after re-auth and revokes old session
    const roleUpdate = await apiJson(
      srv.baseUrl,
      activeOwnerAToken,
      'PATCH',
      `/api/company/memberships/${dualMembershipId}`,
      {
        role: 'ADVISOR',
        roles: ['ADVISOR'],
        branchIds: [branchA2Id],
        reason: 'Moved to front-desk advisor role',
      },
    );
    assert.equal(roleUpdate.status, 200, JSON.stringify(roleUpdate.json));
    const staleAfterRoleChange = await apiJson(srv.baseUrl, dualRelogin.token, 'GET', '/api/auth/me');
    assert.equal(staleAfterRoleChange.status, 401);
    const dualAdvisor = await login(srv.baseUrl, 'dev_dual', 'DualUserPass#1!');
    assert.deepEqual(dualAdvisor.user.roles, ['ADVISOR']);

    // ------------------------------------------------------------------
    // Scenario 9: Membership deactivation bumps membershipVersion & revokes sessions
    // ------------------------------------------------------------------
    const prevVersion = Number((roleUpdate.json.membership as Record<string, unknown>).membershipVersion);
    const deactRes = await apiJson(
      srv.baseUrl,
      activeOwnerAToken,
      'POST',
      `/api/company/memberships/${dualMembershipId}/status`,
      { status: 'DEACTIVATED', reason: 'Employee resigned' },
    );
    assert.equal(deactRes.status, 200, JSON.stringify(deactRes.json));
    const nextVersion = Number((deactRes.json.membership as Record<string, unknown>).membershipVersion);
    assert.equal(nextVersion, prevVersion + 1);
    const staleDeact = await apiJson(srv.baseUrl, dualAdvisor.token, 'GET', '/api/auth/me');
    assert.equal(staleDeact.status, 401);
  } finally {
    await srv.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Phase 8B.2: production mode enforces DEMO_MODE=false and disables demo identity & platformAdmin shim', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const root = makeTempDir('zauto-p8b2-prod-');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const cacheDir = path.resolve(process.cwd(), '.cache');

  try {
    // NODE_ENV=production && DEMO_MODE=true must throw
    assert.throws(
      () => assertProductionDemoModeGuard(resolveAppConfig({ dataDir, cacheDir, demoMode: true })),
      /DEMO_MODE/i,
    );

    const prodConfig = resolveAppConfig({ dataDir, cacheDir, demoMode: false });
    assert.throws(() => assertDevIdentityAllowed(prodConfig), /DEMO_MODE_DISABLED|disabled/i);

    // Legacy demo ADMIN shim must be FALSE in production
    assert.equal(
      isPlatformAdminUser(
        {
          id: 'USR-DEMO-ADMIN',
          username: 'admin',
          displayName: 'Demo Admin',
          role: 'ADMIN',
          allowedBranchIds: ['chennai-main'],
          active: true,
          demo: true,
        },
        prodConfig,
      ),
      false,
    );

    const ctx = await createApiServer({ dataDir, cacheDir, demoMode: false });
    const srv = await listen(ctx.app);
    try {
      const demoAccounts = await apiJson(srv.baseUrl, null, 'GET', '/api/auth/demo-accounts');
      assert.equal(demoAccounts.status, 200);
      assert.equal(demoAccounts.json.demoMode, false);
      assert.deepEqual(demoAccounts.json.accounts, []);

      const demoLogin = await apiJson(srv.baseUrl, null, 'POST', '/api/auth/demo-login', {
        username: 'admin',
      });
      assert.equal(demoLogin.status, 403);
      assert.equal(demoLogin.json.code, 'DEMO_MODE_DISABLED');

      const devIdProv = await apiJson(srv.baseUrl, null, 'POST', '/api/onboarding/companies', {
        idempotencyKey: `idem-prod-${crypto.randomUUID()}`,
        companyName: 'Prod Guard Co',
        slug: 'prod-guard',
        firstBranchName: 'Main',
        countryCode: 'IN',
        currencyCode: 'INR',
        timezone: 'Asia/Kolkata',
        ownerName: 'Owner',
        ownerEmail: 'owner@prodguard.example',
        ownerUsername: 'owner_prod',
        ownerPassword: 'ProdOwnerPass#1!',
        devIdentityConfirmed: true,
      });
      assert.equal(devIdProv.status, 403);
      assert.equal(devIdProv.json.code, 'DEMO_MODE_DISABLED');

      const status = await apiJson(srv.baseUrl, null, 'GET', '/api/auth/provider-status');
      assert.equal(status.status, 200);
      assert.equal(status.json.googleSignInConfigured, false);
      assert.equal(status.json.emailDeliveryConfigured, false);
      assert.equal(status.json.demoModeEnabled, false);
    } finally {
      await srv.close();
    }
  } finally {
    process.env.NODE_ENV = prevEnv;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Phase 8B.2: immutable rev-70 backup preserves JOB-2026-0001, unpublished draft, repair cases, and evidence files; live data stays unchanged', async () => {
  const rev70BackupDir = preferLocalBackupOrNull(
    path.resolve(
      process.cwd(),
      'backups',
      'data-backup-pre-phase8b2-2026-12-20T13-49-34-142Z',
    ),
  );
  const usingRealBackup = Boolean(rev70BackupDir);
  const liveStateCandidate = path.resolve(process.cwd(), 'data', 'state.json');
  const sourceStatePath =
    usingRealBackup && fs.existsSync(liveStateCandidate) ? liveStateCandidate : null;

  const root = makeTempDir('zauto-p8b2-rev70copy-');
  const copyData = path.join(root, 'data');
  let watchStatePath: string;
  if (rev70BackupDir) {
    copyDirRecursive(rev70BackupDir, copyData);
    watchStatePath = sourceStatePath ?? path.join(rev70BackupDir, 'state.json');
  } else {
    const syn = await getSyntheticLegacyFixtureCopy({ prefix: 'zauto-p8b2-syn-' });
    copyDirRecursive(syn.dataDir, copyData);
    watchStatePath = syn.sourceStateFile;
  }

  const liveShaBefore = crypto
    .createHash('sha256')
    .update(fs.readFileSync(watchStatePath))
    .digest('hex');

  const ctx = await createApiServer({
    dataDir: copyData,
    cacheDir: path.resolve(process.cwd(), '.cache'),
    demoMode: true,
  });

  try {
    const snap = ctx.store.getSnapshot();
    if (usingRealBackup) {
      assert.equal(snap.revision, 70);
    } else {
      assert.ok(snap.revision > 0);
    }

    const job = snap.jobs.find((j) => j.displayNumber === 'JOB-2026-0001');
    assert.ok(job, 'JOB-2026-0001 missing from rev-70 backup copy');
    assert.equal(job.stage, 'DELIVERED');

    const srv = await listen(ctx.app);
    try {
      const adminDemo = await apiJson(srv.baseUrl, null, 'POST', '/api/auth/demo-login', {
        username: 'admin.demo',
      });
      assert.equal(adminDemo.status, 200, JSON.stringify(adminDemo.json));
      const passportRes = await apiJson(
        srv.baseUrl,
        adminDemo.json.sessionToken as string,
        'GET',
        `/api/jobs/${job.id}/passport`,
      );
      assert.equal(passportRes.status, 200, JSON.stringify(passportRes.json));
      const reportMeta = passportRes.json.reportMeta as Record<string, unknown> | undefined;
      assert.equal(reportMeta?.issuanceMode, 'LEGACY_RECONSTRUCTED');
    } finally {
      await srv.close();
    }

    const draftSeries = (snap.workshopSetupSeries ?? []).find(
      (s) => s.name === 'Chennai Main AC Setup',
    );
    assert.ok(draftSeries, 'Unpublished Chennai Main AC Setup series missing');
    assert.ok(draftSeries.draft, 'Chennai Main AC Setup draft missing');
    assert.equal(draftSeries.activePublishedVersionId, null);

    assert.equal(snap.repairCases.length, 77);
    const evFiles = fs
      .readdirSync(path.join(copyData, 'evidence'))
      .filter((f) => f.toLowerCase().endsWith('.png'));
    assert.equal(evFiles.length, 4);

    // Separately verify watched source state.json was untouched during the test (no hardcoded live revision)
    const liveShaAfter = crypto
      .createHash('sha256')
      .update(fs.readFileSync(watchStatePath))
      .digest('hex');
    assert.equal(liveShaAfter, liveShaBefore, 'Source state.json must not change during isolated tests');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
