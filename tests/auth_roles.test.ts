import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiServer } from '../src/server/app.ts';
import { hashPassword } from '../src/server/seed.ts';
import type { DemoAccountsResponse, HealthResponse, PublicUser, UserRole } from '../src/shared/types.ts';

async function startTestHttpServer(
  dataDir: string,
  cacheDir: string,
  options?: { demoMode?: boolean; demoUserPassword?: string },
) {
  const ctx = await createApiServer({
    dataDir,
    cacheDir,
    demoMode: options?.demoMode,
    demoUserPassword: options?.demoUserPassword,
  });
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

function extractSetCookie(res: Response): string {
  const raw = res.headers.get('set-cookie');
  assert.ok(raw, 'Expected Set-Cookie header');
  return raw;
}

function extractCookiePair(setCookieHeader: string): string {
  return setCookieHeader.split(';')[0];
}

const EXPECTED_DEMO_ROLES: Array<{
  username: string;
  role: UserRole;
  allowedBranchIds: string[];
}> = [
  { username: 'advisor.chn', role: 'ADVISOR', allowedBranchIds: ['chennai'] },
  { username: 'advisor.cbe', role: 'ADVISOR', allowedBranchIds: ['coimbatore'] },
  { username: 'manager.demo', role: 'MANAGER', allowedBranchIds: ['chennai', 'coimbatore'] },
  { username: 'tech.chn', role: 'TECHNICIAN', allowedBranchIds: ['chennai'] },
  { username: 'tech.cbe', role: 'TECHNICIAN', allowedBranchIds: ['coimbatore'] },
  { username: 'parts.chn', role: 'PARTS', allowedBranchIds: ['chennai'] },
  { username: 'parts.cbe', role: 'PARTS', allowedBranchIds: ['coimbatore'] },
  { username: 'qc.demo', role: 'QC', allowedBranchIds: ['chennai', 'coimbatore'] },
  { username: 'billing.chn', role: 'BILLING', allowedBranchIds: ['chennai'] },
  { username: 'admin.demo', role: 'ADMIN', allowedBranchIds: ['chennai', 'coimbatore'] },
];

test('Auth accessibility, cookies, demo-mode guard, role switching, and RBAC across all 10 demo roles', async () => {
  const demoDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-auth-demo-'));
  const prodDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zauto-auth-prod-'));
  const cacheDir = path.resolve(process.cwd(), '.cache');
  const demoPassword = process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026';
  const openServers: Array<{ close: () => Promise<void> }> = [];

  try {
    // -------------------------------------------------------------------------
    // 1. Demo Mode ENABLED server
    // -------------------------------------------------------------------------
    const srvDemo = await startTestHttpServer(demoDir, cacheDir, { demoMode: true });
    openServers.push(srvDemo);

    const healthRes = await fetch(`${srvDemo.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as HealthResponse;
    assert.equal(health.counts.users, 10);
    assert.equal(health.runtime.demoMode, true);

    const demoAcctsRes = await fetch(`${srvDemo.baseUrl}/api/auth/demo-accounts`);
    assert.equal(demoAcctsRes.status, 200);
    const demoAccts = (await demoAcctsRes.json()) as DemoAccountsResponse;
    assert.equal(demoAccts.demoMode, true);
    assert.equal(demoAccts.accounts.length, 10);

    // Verify HTTPS proxy cookie flags (HttpOnly; Secure; Partitioned; SameSite=None)
    const httpsLoginRes = await fetch(`${srvDemo.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https, http',
      },
      body: JSON.stringify({ username: 'advisor.chn', password: demoPassword }),
    });
    assert.equal(httpsLoginRes.status, 200);
    const httpsSetCookie = extractSetCookie(httpsLoginRes);
    assert.match(httpsSetCookie, /HttpOnly/i);
    assert.match(httpsSetCookie, /Secure/i);
    assert.match(httpsSetCookie, /Partitioned/i);
    assert.match(httpsSetCookie, /SameSite=None/i);
    const httpsCookie = extractCookiePair(httpsSetCookie);

    // Verify logout revokes the session token even when sent as Bearer fallback
    const httpsBody = (await httpsLoginRes.json()) as { sessionToken: string };
    const logoutRes = await fetch(`${srvDemo.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: httpsCookie },
    });
    assert.equal(logoutRes.status, 200);

    const postLogoutMe = await fetch(`${srvDemo.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${httpsBody.sessionToken}` },
    });
    assert.equal(postLogoutMe.status, 401);

    // Wrong password rejected 401
    const badLogin = await fetch(`${srvDemo.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'advisor.chn', password: 'WrongPassword!' }),
    });
    assert.equal(badLogin.status, 401);

    // Non-demo user rejected by /api/auth/demo-login even in demo mode
    await srvDemo.ctx.store.mutate((draft) => {
      const { hash, salt } = hashPassword('PrivateStaffPass#999');
      draft.users.push({
        id: 'USR-PRIVATE-NON-DEMO',
        username: 'private.staff',
        displayName: 'Private Staff User',
        role: 'MANAGER',
        allowedBranchIds: ['chennai'],
        passwordHash: hash,
        salt,
        active: true,
        demo: false,
      });
    });

    const nonDemoReject = await fetch(`${srvDemo.baseUrl}/api/auth/demo-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'private.staff' }),
    });
    assert.equal(nonDemoReject.status, 401);

    // Verify EVERY SINGLE ONE of the 10 demo roles through:
    // (a) Standard password login (/api/auth/login)
    // (b) One-click demo login (/api/auth/demo-login) + /api/auth/me
    // (c) Role switching via logout -> reauthentication revoking prior cookie
    // (d) Exact RBAC & branch isolation enforcement for that role
    let previousCookie: string | null = null;
    for (const expected of EXPECTED_DEMO_ROLES) {
      // Standard credential check
      const pwLogin = await fetch(`${srvDemo.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: expected.username, password: demoPassword }),
      });
      assert.equal(pwLogin.status, 200, `Expected password login 200 for ${expected.username}`);
      const pwCookie = extractCookiePair(extractSetCookie(pwLogin));
      await fetch(`${srvDemo.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: pwCookie },
      });

      // Role switch via logout + demo-login
      if (previousCookie) {
        const activePrevCookie: string = previousCookie;
        const switchLogout: Response = await fetch(`${srvDemo.baseUrl}/api/auth/logout`, {
          method: 'POST',
          headers: { Cookie: activePrevCookie },
        });
        assert.equal(switchLogout.status, 200);
        const staleCheck: Response = await fetch(`${srvDemo.baseUrl}/api/auth/me`, {
          headers: { Cookie: activePrevCookie },
        });
        assert.equal(staleCheck.status, 401, 'Prior session must be revoked on role switch');
      }

      const demoLoginRes = await fetch(`${srvDemo.baseUrl}/api/auth/demo-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: expected.username }),
      });
      assert.equal(demoLoginRes.status, 200, `Expected demo-login 200 for ${expected.username}`);
      const cookie = extractCookiePair(extractSetCookie(demoLoginRes));

      const meRes = await fetch(`${srvDemo.baseUrl}/api/auth/me`, {
        headers: { Cookie: cookie },
      });
      assert.equal(meRes.status, 200);
      const me = (await meRes.json()) as { user: PublicUser };
      assert.equal(me.user.username, expected.username);
      assert.equal(me.user.role, expected.role);
      assert.deepEqual(me.user.allowedBranchIds, expected.allowedBranchIds);

      // Branch isolation verification
      const authorizedBranch = expected.allowedBranchIds[0];
      const okDash = await fetch(`${srvDemo.baseUrl}/api/dashboard?branchId=${authorizedBranch}`, {
        headers: { Cookie: cookie },
      });
      assert.equal(okDash.status, 200);

      if (!expected.allowedBranchIds.includes('coimbatore')) {
        const deniedCbe = await fetch(`${srvDemo.baseUrl}/api/dashboard?branchId=coimbatore`, {
          headers: { Cookie: cookie },
        });
        assert.equal(deniedCbe.status, 403);
      }
      if (!expected.allowedBranchIds.includes('chennai')) {
        const deniedChn = await fetch(`${srvDemo.baseUrl}/api/dashboard?branchId=chennai`, {
          headers: { Cookie: cookie },
        });
        assert.equal(deniedChn.status, 403);
      }

      // RBAC check on privileged seed-import route (ADMIN only)
      const seedRes = await fetch(`${srvDemo.baseUrl}/api/admin/seed-import`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (expected.role === 'ADMIN') {
        assert.equal(seedRes.status, 200);
      } else {
        assert.equal(seedRes.status, 403);
      }

      // RBAC check on customer creation (ADVISOR, MANAGER, ADMIN only)
      const custCreateRes = await fetch(`${srvDemo.baseUrl}/api/customers`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `Role Test ${expected.username}`,
          contact: '+91-98000-00000',
          branchId: authorizedBranch,
        }),
      });
      if (['ADVISOR', 'MANAGER', 'ADMIN'].includes(expected.role)) {
        assert.equal(custCreateRes.status, 201);
      } else {
        assert.equal(custCreateRes.status, 403);
      }

      previousCookie = cookie;
    }

    await srvDemo.close();

    // -------------------------------------------------------------------------
    // 2. Demo Mode DISABLED server (conveniences strictly blocked; manual login works)
    // -------------------------------------------------------------------------
    const srvProd = await startTestHttpServer(prodDir, cacheDir, { demoMode: false });
    openServers.push(srvProd);

    const prodHealth = (await (await fetch(`${srvProd.baseUrl}/api/health`)).json()) as HealthResponse;
    assert.equal(prodHealth.runtime.demoMode, false);

    const prodDemoAccts = (await (
      await fetch(`${srvProd.baseUrl}/api/auth/demo-accounts`)
    ).json()) as DemoAccountsResponse;
    assert.equal(prodDemoAccts.demoMode, false);
    assert.deepEqual(prodDemoAccts.accounts, []);

    const prodDemoLoginBlocked = await fetch(`${srvProd.baseUrl}/api/auth/demo-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'advisor.chn' }),
    });
    assert.equal(prodDemoLoginBlocked.status, 403);
    const blockedBody = (await prodDemoLoginBlocked.json()) as { code: string };
    assert.equal(blockedBody.code, 'DEMO_MODE_DISABLED');

    // Standard credential login still succeeds cleanly when credentials are supplied
    const prodStandardLogin = await fetch(`${srvProd.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'advisor.chn', password: demoPassword }),
    });
    assert.equal(prodStandardLogin.status, 200);
    await srvProd.close();
  } finally {
    await Promise.allSettled(openServers.map((s) => s.close()));
    await fsp.rm(demoDir, { recursive: true, force: true });
    await fsp.rm(prodDir, { recursive: true, force: true });
  }
});
