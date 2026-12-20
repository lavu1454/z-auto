import type { PoolClient } from 'pg';

export type SequenceKind = 'JOB' | 'INVOICE' | 'REPORT' | 'AMENDMENT';

const PREFIX_BY_KIND: Record<SequenceKind, string> = {
  JOB: 'JOB',
  INVOICE: 'INV',
  REPORT: 'RPT',
  AMENDMENT: 'AMD',
};

/**
 * Atomically allocates the next sequential document number for a company and year
 * using PostgreSQL row-level locking on `tenant_sequences` inside the caller's transaction.
 */
export async function allocateNextTenantNumber(
  client: PoolClient,
  companyId: string,
  kind: SequenceKind,
  year: number = new Date().getUTCFullYear(),
): Promise<{ sequenceValue: number; formattedNumber: string }> {
  const res = await client.query<{ last_value: number }>(
    `INSERT INTO tenant_sequences (company_id, kind, year, last_value, updated_at)
     VALUES ($1, $2, $3, 1, NOW())
     ON CONFLICT (company_id, kind, year)
     DO UPDATE SET last_value = tenant_sequences.last_value + 1, updated_at = NOW()
     RETURNING last_value`,
    [companyId, kind, year],
  );
  const value = Number(res.rows[0]?.last_value ?? 0);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Failed to allocate sequence number for ${companyId}/${kind}/${year}`);
  }
  const padded = String(value).padStart(4, '0');
  return {
    sequenceValue: value,
    formattedNumber: `${PREFIX_BY_KIND[kind]}-${year}-${padded}`,
  };
}
