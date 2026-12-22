import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Jimp } from 'jimp';
import { Pool } from 'pg';
import {
  isPostgresConfigured,
  withTenantTransaction,
} from '../src/db/index.ts';
import { allocateNextTenantNumber } from '../src/db/sequences.ts';
import { FirebaseIdentityVerifier } from '../src/server/firebaseAuthGuard.ts';
import {
  PostgresMediaBlobAdapter,
  UnconfiguredObjectStorageAdapter,
} from '../src/server/mediaStorage.ts';

function makeTestPool(): Pool {
  return new Pool({
    host: process.env['SQL_HOST'],
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    max: 12,
    connectionTimeoutMillis: 15000,
  });
}

async function makePng(color = 0x155eefff): Promise<Buffer> {
  const img = new Jimp({ width: 24, height: 24, color });
  return img.getBuffer('image/png');
}

async function makeJpeg(color = 0x0e7490ff): Promise<Buffer> {
  const img = new Jimp({ width: 24, height: 24, color });
  return img.getBuffer('image/jpeg');
}

test(
  'Phase 8B.3: PostgreSQL FORCE RLS, role safety, rollback, concurrency, media adapter, restart persistence & immutability triggers',
  { skip: !isPostgresConfigured() ? 'Cloud SQL SQL_* env vars not configured' : false },
  async () => {
    const liveStatePath = path.resolve(process.cwd(), 'data', 'state.json');
    const liveShaBefore = crypto
      .createHash('sha256')
      .update(fs.readFileSync(liveStatePath))
      .digest('hex');

    const runId = crypto.randomUUID().slice(0, 8);
    const cmpA = `p8b3-cmp-a-${runId}`;
    const cmpB = `p8b3-cmp-b-${runId}`;
    const brA = `br-a-${runId}`;
    const brB = `br-b-${runId}`;
    const custA = `cust-a-${runId}`;
    const custB = `cust-b-${runId}`;
    const vehA = `veh-a-${runId}`;
    const vehB = `veh-b-${runId}`;

    let pool = makeTestPool();

    try {
      // 1. Verify runtime DB role cannot bypass RLS
      const roleRes = await pool.query<{
        current_user: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
      }>(
        `SELECT current_user, r.rolsuper, r.rolbypassrls
         FROM pg_roles r
         WHERE r.rolname = current_user`,
      );
      assert.equal(roleRes.rows.length, 1);
      assert.equal(roleRes.rows[0].rolsuper, false, 'Runtime DB role must NOT be superuser');
      assert.equal(roleRes.rows[0].rolbypassrls, false, 'Runtime DB role must NOT have BYPASSRLS');

      // Verify schema_migrations entry exists
      const migRes = await pool.query<{ version: string }>(
        `SELECT version FROM schema_migrations WHERE version = '0001_phase8b3_rls_and_guards'`,
      );
      assert.equal(migRes.rows.length, 1);

      // Verify FORCE RLS is active on all 37 tenant tables
      const rlsCountRes = await pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity`,
      );
      assert.equal(Number(rlsCountRes.rows[0].cnt), 37);

      // Seed two isolated test companies (companies table is global root; child rows are RLS-scoped)
      await pool.query(
        `INSERT INTO companies (id, slug, display_name, standard_pack_version)
         VALUES ($1, $2, 'P8B3 Test A', 'zauto-std-pack-v1'),
                ($3, $4, 'P8B3 Test B', 'zauto-std-pack-v1')`,
        [cmpA, cmpA, cmpB, cmpB],
      );

      await withTenantTransaction(
        cmpA,
        'tester-a',
        async (client) => {
          await client.query(
            `INSERT INTO branches (company_id, id, name) VALUES ($1, $2, 'Branch A1')`,
            [cmpA, brA],
          );
          await client.query(
            `INSERT INTO customers (company_id, id, branch_id, name, contact, created_by, updated_by)
             VALUES ($1, $2, $3, 'Alice Private', '9000000001', 'tester-a', 'tester-a')`,
            [cmpA, custA, brA],
          );
          await client.query(
            `INSERT INTO vehicles (company_id, id, customer_id, branch_id, registration, registration_norm, make, model, year, engine_variant, fuel, created_by, updated_by)
             VALUES ($1, $2, $3, $4, 'TN09AB1234', 'TN09AB1234', 'Hyundai', 'Creta', 2024, '1.5L', 'PETROL', 'tester-a', 'tester-a')`,
            [cmpA, vehA, custA, brA],
          );
        },
        pool,
      );

      await withTenantTransaction(
        cmpB,
        'tester-b',
        async (client) => {
          await client.query(
            `INSERT INTO branches (company_id, id, name) VALUES ($1, $2, 'Branch B1')`,
            [cmpB, brB],
          );
          await client.query(
            `INSERT INTO customers (company_id, id, branch_id, name, contact, created_by, updated_by)
             VALUES ($1, $2, $3, 'Bob Private', '9000000002', 'tester-b', 'tester-b')`,
            [cmpB, custB, brB],
          );
          // Identical registration_norm succeeds independently in Company B
          await client.query(
            `INSERT INTO vehicles (company_id, id, customer_id, branch_id, registration, registration_norm, make, model, year, engine_variant, fuel, created_by, updated_by)
             VALUES ($1, $2, $3, $4, 'TN09AB1234', 'TN09AB1234', 'Tata', 'Nexon', 2025, '1.2L', 'PETROL', 'tester-b', 'tester-b')`,
            [cmpB, vehB, custB, brB],
          );
        },
        pool,
      );

      // 2. RLS defense-in-depth: OMITTING WHERE company_id still returns ONLY active tenant rows
      const seenByA = await withTenantTransaction(
        cmpA,
        'tester-a',
        async (client) => {
          const r = await client.query<{ id: string; company_id: string }>(
            `SELECT id, company_id FROM customers WHERE id = ANY($1)`,
            [[custA, custB]],
          );
          return r.rows;
        },
        pool,
      );
      assert.deepEqual(
        seenByA,
        [{ id: custA, company_id: cmpA }],
        'RLS must isolate Company A even without explicit WHERE company_id',
      );

      // No app.current_company_id set -> 0 rows visible
      const noCtxRows = await pool.query<{ id: string }>(
        `SELECT id FROM customers WHERE id = ANY($1)`,
        [[custA, custB]],
      );
      assert.equal(noCtxRows.rows.length, 0, 'Without tenant context, RLS must return 0 rows');

      // Cross-company INSERT rejected by RLS WITH CHECK (42501)
      await assert.rejects(
        () =>
          withTenantTransaction(
            cmpA,
            'tester-a',
            async (client) => {
              await client.query(
                `INSERT INTO customers (company_id, id, branch_id, name, contact, created_by, updated_by)
                 VALUES ($1, $2, $3, 'Forged Row', '9999999999', 'attacker', 'attacker')`,
                [cmpB, `forged-${runId}`, brB],
              );
            },
            pool,
          ),
        (err: unknown) => (err as { code?: string }).code === '42501',
      );

      // Inventory negative CHECK constraint rejected
      await assert.rejects(
        () =>
          withTenantTransaction(
            cmpA,
            'tester-a',
            async (client) => {
              await client.query(
                `INSERT INTO inventory_items (company_id, branch_id, sku, name, qty_on_hand, qty_reserved, unit_price_paise)
                 VALUES ($1, $2, 'BAD-SKU', 'Invalid Stock', -1, 0, 100)`,
                [cmpA, brA],
              );
            },
            pool,
          ),
        (err: unknown) => (err as { code?: string }).code === '23514',
      );

      // 3. Transaction rollback atomicity
      const rolledBackCust = `rb-cust-${runId}`;
      await assert.rejects(
        () =>
          withTenantTransaction(
            cmpA,
            'tester-a',
            async (client) => {
              await client.query(
                `INSERT INTO customers (company_id, id, branch_id, name, contact, created_by, updated_by)
                 VALUES ($1, $2, $3, 'Should Roll Back', '9111111111', 'tester-a', 'tester-a')`,
                [cmpA, rolledBackCust, brA],
              );
              throw new Error('INJECTED_ROLLBACK');
            },
            pool,
          ),
        /INJECTED_ROLLBACK/,
      );
      const afterRb = await withTenantTransaction(
        cmpA,
        'tester-a',
        async (client) => {
          const r = await client.query(`SELECT id FROM customers WHERE id = $1`, [rolledBackCust]);
          return r.rows.length;
        },
        pool,
      );
      assert.equal(afterRb, 0);

      // 4. Concurrent atomic tenant_sequences (10 parallel allocations per company)
      const [seqA, seqB] = await Promise.all([
        Promise.all(
          Array.from({ length: 10 }, () =>
            withTenantTransaction(cmpA, 'tester-a', (c) => allocateNextTenantNumber(c, cmpA, 'JOB', 2026), pool),
          ),
        ),
        Promise.all(
          Array.from({ length: 10 }, () =>
            withTenantTransaction(cmpB, 'tester-b', (c) => allocateNextTenantNumber(c, cmpB, 'JOB', 2026), pool),
          ),
        ),
      ]);
      assert.deepEqual(
        seqA.map((s) => s.sequenceValue).sort((x, y) => x - y),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      );
      assert.deepEqual(
        seqB.map((s) => s.sequenceValue).sort((x, y) => x - y),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      );

      // 5. PostgresMediaBlobAdapter: validation, quota, isolation & restart persistence
      const pngBuf = await makePng();
      const jpgBuf = await makeJpeg();
      const mediaIdPng = `med-png-${runId}`;
      const mediaIdJpg = `med-jpg-${runId}`;
      const adapter = new PostgresMediaBlobAdapter({ pool });

      const storedPng = await adapter.putObject({
        companyId: cmpA,
        id: mediaIdPng,
        branchId: brA,
        kind: 'EVIDENCE',
        originalFilename: 'proof.png',
        declaredMime: 'image/png',
        content: pngBuf,
        uploadedBy: 'tester-a',
      });
      assert.equal(storedPng.mimeType, 'image/png');
      assert.equal(storedPng.storageProvider, 'POSTGRES_BLOB');

      // Idempotent repeat write returns same metadata
      const repeatPng = await adapter.putObject({
        companyId: cmpA,
        id: mediaIdPng,
        branchId: brA,
        kind: 'EVIDENCE',
        originalFilename: 'proof.png',
        declaredMime: 'image/png',
        content: pngBuf,
        uploadedBy: 'tester-a',
      });
      assert.equal(repeatPng.sha256, storedPng.sha256);

      // Different content under same ID conflicts (409)
      await assert.rejects(
        () =>
          adapter.putObject({
            companyId: cmpA,
            id: mediaIdPng,
            kind: 'EVIDENCE',
            originalFilename: 'proof2.jpg',
            declaredMime: 'image/jpeg',
            content: jpgBuf,
            uploadedBy: 'tester-a',
          }),
        (err: unknown) => (err as { code?: string }).code === 'MEDIA_ID_CONFLICT',
      );

      // Spoofed/non-image bytes rejected (415)
      await assert.rejects(
        () =>
          adapter.putObject({
            companyId: cmpA,
            id: `bad-${runId}`,
            kind: 'EVIDENCE',
            originalFilename: 'fake.png',
            declaredMime: 'image/png',
            content: Buffer.from('<svg>not-a-png</svg>'),
            uploadedBy: 'tester-a',
          }),
        (err: unknown) => (err as { code?: string }).code === 'UNSUPPORTED_MEDIA_TYPE',
      );

      // Path traversal storage key rejected (400)
      await assert.rejects(
        () =>
          adapter.putObject({
            companyId: cmpA,
            id: `trav-${runId}`,
            kind: 'EVIDENCE',
            originalFilename: 'x.png',
            declaredMime: 'image/png',
            content: pngBuf,
            uploadedBy: 'tester-a',
            storageKey: '../escape.png',
          }),
        (err: unknown) => (err as { code?: string }).code === 'INVALID_STORAGE_KEY',
      );

      // File size cap & quota cap enforced
      const tightFileAdapter = new PostgresMediaBlobAdapter({ pool, maxFileBytes: 10 });
      await assert.rejects(
        () =>
          tightFileAdapter.putObject({
            companyId: cmpA,
            id: `big-${runId}`,
            kind: 'EVIDENCE',
            originalFilename: 'big.png',
            declaredMime: 'image/png',
            content: pngBuf,
            uploadedBy: 'tester-a',
          }),
        (err: unknown) => (err as { code?: string }).code === 'MEDIA_FILE_TOO_LARGE',
      );

      const tightQuotaAdapter = new PostgresMediaBlobAdapter({ pool, maxCompanyQuotaBytes: pngBuf.length });
      await assert.rejects(
        () =>
          tightQuotaAdapter.putObject({
            companyId: cmpA,
            id: mediaIdJpg,
            kind: 'BRANDING_LOGO',
            originalFilename: 'logo.jpg',
            declaredMime: 'image/jpeg',
            content: jpgBuf,
            uploadedBy: 'tester-a',
          }),
        (err: unknown) => (err as { code?: string }).code === 'MEDIA_QUOTA_EXCEEDED',
      );

      // Cross-company media read / verify / delete strictly denied
      assert.equal(await adapter.getObject(cmpB, mediaIdPng), null);
      assert.equal((await adapter.verifyIntegrity(cmpB, mediaIdPng)).exists, false);
      assert.equal(await adapter.deleteObject(cmpB, mediaIdPng), false);

      // Restart persistence check: close pool completely, reconnect with brand-new pool
      await pool.end();
      pool = makeTestPool();
      const restartedAdapter = new PostgresMediaBlobAdapter({ pool });
      const fetched = await restartedAdapter.getObject(cmpA, mediaIdPng);
      assert.ok(fetched);
      assert.equal(Buffer.compare(fetched.content, pngBuf), 0);
      assert.equal((await restartedAdapter.verifyIntegrity(cmpA, mediaIdPng)).valid, true);

      // Unconfigured GCS/S3 adapter fails closed
      const gcsPlaceholder = new UnconfiguredObjectStorageAdapter('GCS');
      await assert.rejects(
        () => gcsPlaceholder.verifyIntegrity(cmpA, mediaIdPng),
        (err: unknown) => (err as { code?: string }).code === 'MEDIA_STORAGE_NOT_CONFIGURED',
      );

      // 6. Append-only immutability triggers tested inside rolled-back transactions
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_company_id', $1, true)", [cmpA]);
        await client.query(
          `INSERT INTO audit_logs (company_id, id, actor_id, actor_role, action, reason, payload)
           VALUES ($1, $2, 'tester-a', 'ADMIN', 'P8B3_TEST', 'Immutability test', '{}'::jsonb)`,
          [cmpA, `aud-${runId}`],
        );
        await client.query('SAVEPOINT sp_upd');
        await assert.rejects(
          () =>
            client.query(`UPDATE audit_logs SET reason = 'tampered' WHERE company_id = $1 AND id = $2`, [
              cmpA,
              `aud-${runId}`,
            ]),
          /IMMUTABLE_RECORD/,
        );
        await client.query('ROLLBACK TO SAVEPOINT sp_upd');

        await client.query('SAVEPOINT sp_del');
        await assert.rejects(
          () =>
            client.query(`DELETE FROM audit_logs WHERE company_id = $1 AND id = $2`, [
              cmpA,
              `aud-${runId}`,
            ]),
          /IMMUTABLE_RECORD/,
        );
        await client.query('ROLLBACK TO SAVEPOINT sp_del');
      } finally {
        await client.query('ROLLBACK').catch(() => undefined);
        client.release();
      }

      // 7. Cleanup mutable isolated test records (zero immutable rows persisted)
      await withTenantTransaction(
        cmpA,
        null,
        async (c) => {
          await c.query(`DELETE FROM media_objects WHERE company_id = $1`, [cmpA]);
          await c.query(`DELETE FROM tenant_sequences WHERE company_id = $1`, [cmpA]);
          await c.query(`DELETE FROM vehicles WHERE company_id = $1`, [cmpA]);
          await c.query(`DELETE FROM customers WHERE company_id = $1`, [cmpA]);
          await c.query(`DELETE FROM branches WHERE company_id = $1`, [cmpA]);
        },
        pool,
      );
      await withTenantTransaction(
        cmpB,
        null,
        async (c) => {
          await c.query(`DELETE FROM tenant_sequences WHERE company_id = $1`, [cmpB]);
          await c.query(`DELETE FROM vehicles WHERE company_id = $1`, [cmpB]);
          await c.query(`DELETE FROM customers WHERE company_id = $1`, [cmpB]);
          await c.query(`DELETE FROM branches WHERE company_id = $1`, [cmpB]);
        },
        pool,
      );
      await pool.query(`DELETE FROM companies WHERE id = ANY($1)`, [[cmpA, cmpB]]);

      // 8. Verify live JSON store untouched during PostgreSQL test run
      const liveShaAfter = crypto
        .createHash('sha256')
        .update(fs.readFileSync(liveStatePath))
        .digest('hex');
      assert.equal(liveShaAfter, liveShaBefore);
    } finally {
      await pool.end().catch(() => undefined);
    }
  },
);

test('Phase 8B.3: FirebaseIdentityVerifier fails closed on missing, unconfigured, or invalid tokens', async () => {
  const verifier = new FirebaseIdentityVerifier();
  await assert.rejects(
    () => verifier.verifyIdToken(''),
    (err: unknown) => (err as { code?: string }).code === 'MISSING_ID_TOKEN',
  );
  const expectedInvalidCode = verifier.configured
    ? 'INVALID_ID_TOKEN'
    : 'AUTH_PROVIDER_NOT_CONFIGURED';
  await assert.rejects(
    () => verifier.verifyIdToken('not-a-valid-firebase-jwt'),
    (err: unknown) => (err as { code?: string }).code === expectedInvalidCode,
  );
});
