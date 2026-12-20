-- Phase 8B.3 Forward-Only Hardening Migration
-- Idempotent PostgreSQL Row-Level Security (FORCE RLS) + Append-Only Immutability Guards
-- Applied after Drizzle schema push and tracked in schema_migrations.

-- 1. Helper trigger blocking UPDATE / DELETE on immutable audit/historical tables
CREATE OR REPLACE FUNCTION zauto_forbid_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RECORD: % rows in % cannot be modified or deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

-- 2. Apply ENABLE + FORCE ROW LEVEL SECURITY and tenant isolation policy to every tenant-owned table
DO $$
DECLARE
  tbl text;
  tenant_tables text[] := ARRAY[
    'branches',
    'company_memberships',
    'membership_branches',
    'membership_invitations',
    'branch_transfer_logs',
    'company_seed_meta',
    'tenant_sequences',
    'media_objects',
    'media_blobs',
    'customers',
    'vehicles',
    'bookings',
    'jobs',
    'repair_tasks',
    'inventory_items',
    'inventory_reservations',
    'job_requirements',
    'evidence_records',
    'qc_reviews',
    'invoices',
    'deliveries',
    'feedback_records',
    'work_logs',
    'audit_logs',
    'workshop_setup_series',
    'workshop_setup_versions',
    'dropdown_master_series',
    'dropdown_master_versions',
    'config_manifests',
    'branding_assets',
    'branding_series',
    'branding_versions',
    'report_template_series',
    'report_template_versions',
    'issued_reports',
    'report_amendments',
    'repair_cases'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I
       USING (company_id = current_setting(''app.current_company_id'', true))
       WITH CHECK (company_id = current_setting(''app.current_company_id'', true))',
      tbl
    );
  END LOOP;
END $$;

-- 3. Immutable append-only triggers on historical records
DO $$
DECLARE
  tbl text;
  immutable_tables text[] := ARRAY[
    'issued_reports',
    'audit_logs',
    'work_logs',
    'branch_transfer_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY immutable_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_immutable ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_immutable
       BEFORE UPDATE OR DELETE ON %I
       FOR EACH ROW EXECUTE FUNCTION zauto_forbid_mutation()',
      tbl, tbl
    );
  END LOOP;
END $$;

-- 4. Record forward migration version idempotently
INSERT INTO schema_migrations (version, checksum_sha256, description)
VALUES (
  '0001_phase8b3_rls_and_guards',
  'phase8b3-rls-and-immutability-v1',
  'Enable FORCE ROW LEVEL SECURITY across all 37 tenant-owned tables and append-only immutability triggers on issued_reports, audit_logs, work_logs, and branch_transfer_logs.'
)
ON CONFLICT (version) DO NOTHING;
