import {
  boolean,
  check,
  customType,
  doublePrecision,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/** Binary BYTEA column helper for interim PostgreSQL media_blobs storage. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
  toDriver(val: Buffer): Buffer {
    return val;
  },
  fromDriver(val: Buffer): Buffer {
    return Buffer.isBuffer(val) ? val : Buffer.from(val);
  },
});

// ============================================================================
// 1. Platform & Migration Metadata (non-tenant global tables)
// ============================================================================

export const schemaMigrations = pgTable('schema_migrations', {
  version: text('version').primaryKey(),
  checksumSha256: text('checksum_sha256').notNull(),
  description: text('description').notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }).defaultNow().notNull(),
});

export const migrationRuns = pgTable('migration_runs', {
  runId: text('run_id').primaryKey(),
  sourceStateSha256: text('source_state_sha256').notNull(),
  targetCompanyId: text('target_company_id').notNull(),
  mode: text('mode').notNull(), // DRY_RUN | COMMIT
  status: text('status').notNull(), // RUNNING | COMMITTED | FAILED
  countsJson: jsonb('counts_json').$type<Record<string, number>>().notNull(),
  errorMessage: text('error_message'),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});

export const platformEvidenceTemplates = pgTable('platform_evidence_templates', {
  id: text('id').primaryKey(),
  repairType: text('repair_type').notNull(),
  version: integer('version').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const platformConditionalPartRequirements = pgTable(
  'platform_conditional_part_requirements',
  {
    id: text('id').primaryKey(),
    repairType: text('repair_type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
);

export const platformRepairKnowledge = pgTable('platform_repair_knowledge', {
  id: text('id').primaryKey(),
  approvedForCrossCompany: boolean('approved_for_cross_company').notNull().default(false),
  repairType: text('repair_type').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  embedding: real('embedding').array(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// 2. Companies, Branches, Users, Memberships & Sessions
// ============================================================================

export const companies = pgTable('companies', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  displayName: text('display_name').notNull(),
  countryCode: text('country_code').notNull().default('IN'),
  currencyCode: text('currency_code').notNull().default('INR'),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED
  standardPackVersion: text('standard_pack_version').notNull(),
  isLegacyImport: boolean('is_legacy_import').notNull().default(false),
  isDemo: boolean('is_demo').notNull().default(false),
  createdBy: text('created_by'),
  updatedBy: text('updated_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const branches = pgTable(
  'branches',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    name: text('name').notNull(),
    code: text('code'),
    city: text('city'),
    active: boolean('active').notNull().default(true),
    isDemo: boolean('is_demo').notNull().default(false),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  externalAuthUid: text('external_auth_uid').unique(),
  authProvider: text('auth_provider').notNull().default('LOCAL_PASSWORD'),
  username: text('username').notNull().unique(),
  email: text('email'),
  emailVerified: boolean('email_verified').notNull().default(false),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash'),
  salt: text('salt'),
  isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
  isDemo: boolean('is_demo').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const companyMemberships = pgTable(
  'company_memberships',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    primaryRole: text('primary_role').notNull(),
    rolesJson: jsonb('roles_json').$type<string[]>().notNull(),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED | DEACTIVATED
    membershipVersion: integer('membership_version').notNull().default(1),
    isLegacyDerived: boolean('is_legacy_derived').notNull().default(false),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    uniqueIndex('uq_company_memberships_company_user').on(t.companyId, t.userId),
  ],
);

export const membershipBranches = pgTable(
  'membership_branches',
  {
    companyId: text('company_id').notNull(),
    membershipId: text('membership_id').notNull(),
    branchId: text('branch_id').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.membershipId, t.branchId] }),
    foreignKey({
      columns: [t.companyId, t.membershipId],
      foreignColumns: [companyMemberships.companyId, companyMemberships.id],
    }),
    foreignKey({
      columns: [t.companyId, t.branchId],
      foreignColumns: [branches.companyId, branches.id],
    }),
  ],
);

export const membershipInvitations = pgTable(
  'membership_invitations',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    email: text('email').notNull(),
    primaryRole: text('primary_role').notNull(),
    rolesJson: jsonb('roles_json').$type<string[]>().notNull(),
    branchIdsJson: jsonb('branch_ids_json').$type<string[]>().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    status: text('status').notNull().default('PENDING'), // PENDING | ACCEPTED | REVOKED | EXPIRED
    deliveryMode: text('delivery_mode').notNull().default('EMAIL_NOT_CONFIGURED'),
    invitedBy: text('invited_by').notNull(),
    invitedByName: text('invited_by_name').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: text('accepted_by_user_id'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: text('revoked_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const branchTransferLogs = pgTable(
  'branch_transfer_logs',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    membershipId: text('membership_id').notNull(),
    userId: text('user_id').notNull(),
    userDisplayName: text('user_display_name').notNull(),
    fromBranchIdsJson: jsonb('from_branch_ids_json').$type<string[]>().notNull(),
    toBranchIdsJson: jsonb('to_branch_ids_json').$type<string[]>().notNull(),
    reason: text('reason').notNull(),
    approvedBy: text('approved_by').notNull(),
    approvedByName: text('approved_by_name').notNull(),
    openJobsFlaggedForReview: integer('open_jobs_flagged_for_review').notNull().default(0),
    effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const companyProvisioningRequests = pgTable('company_provisioning_requests', {
  idempotencyKey: text('idempotency_key').primaryKey(),
  actorUserId: text('actor_user_id').notNull(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'restrict' }),
  branchId: text('branch_id').notNull(),
  membershipId: text('membership_id').notNull(),
  slug: text('slug').notNull(),
  status: text('status').notNull().default('COMPLETED'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const authSessions = pgTable('auth_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  activeCompanyId: text('active_company_id').notNull(),
  membershipId: text('membership_id'),
  membershipVersion: integer('membership_version').notNull().default(1),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const companySeedMeta = pgTable('company_seed_meta', {
  companyId: text('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'restrict' }),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// 3. Atomic Per-Company Numbering Sequences
// ============================================================================

export const tenantSequences = pgTable(
  'tenant_sequences',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(), // JOB | INVOICE | REPORT | AMENDMENT
    year: integer('year').notNull(),
    lastValue: integer('last_value').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.kind, t.year] }),
    check('chk_tenant_sequences_non_negative', sql`${t.lastValue} >= 0`),
  ],
);

// ============================================================================
// 4. Private Media Storage Metadata + Interim PostgreSQL BYTEA Blobs
// ============================================================================

export const mediaObjects = pgTable(
  'media_objects',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    branchId: text('branch_id'),
    kind: text('kind').notNull(), // EVIDENCE | INTAKE | BRANDING_LOGO
    storageProvider: text('storage_provider').notNull(), // POSTGRES_BLOB | LOCAL_DISK | GCS | S3
    storageKey: text('storage_key').notNull(),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(), // image/png | image/jpeg
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    uploadedBy: text('uploaded_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    uniqueIndex('uq_media_objects_company_key').on(t.companyId, t.storageKey),
    check('chk_media_objects_size', sql`${t.byteSize} > 0 AND ${t.byteSize} <= 5242880`),
    check('chk_media_objects_mime', sql`${t.mimeType} IN ('image/png', 'image/jpeg')`),
  ],
);

/**
 * Interim PostgreSQL binary storage behind MediaStorageAdapter (Phase 8B.3 staging/demo).
 * Isolated from operational JSON rows so replacing it with GCS/S3 only swaps the adapter.
 */
export const mediaBlobs = pgTable(
  'media_blobs',
  {
    companyId: text('company_id').notNull(),
    mediaObjectId: text('media_object_id').notNull(),
    mimeType: text('mime_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    content: bytea('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.mediaObjectId] }),
    foreignKey({
      columns: [t.companyId, t.mediaObjectId],
      foreignColumns: [mediaObjects.companyId, mediaObjects.id],
    }).onDelete('cascade'),
    check('chk_media_blobs_size', sql`${t.byteSize} > 0 AND ${t.byteSize} <= 5242880`),
  ],
);

// ============================================================================
// 5. Core Operational Domain Tables (composite tenant-aware PKs & FKs)
// ============================================================================

export const customers = pgTable(
  'customers',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    branchId: text('branch_id').notNull(),
    name: text('name').notNull(),
    contact: text('contact').notNull(),
    contactNormalized: text('contact_normalized'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.branchId],
      foreignColumns: [branches.companyId, branches.id],
    }),
  ],
);

export const vehicles = pgTable(
  'vehicles',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    customerId: text('customer_id').notNull(),
    branchId: text('branch_id').notNull(),
    registration: text('registration').notNull(),
    registrationNorm: text('registration_norm').notNull(),
    make: text('make').notNull(),
    model: text('model').notNull(),
    year: integer('year').notNull(),
    engineVariant: text('engine_variant').notNull(),
    fuel: text('fuel').notNull(),
    isDemo: boolean('is_demo').notNull().default(false),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    uniqueIndex('uq_vehicles_company_reg').on(t.companyId, t.registrationNorm),
    foreignKey({
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    foreignKey({
      columns: [t.companyId, t.branchId],
      foreignColumns: [branches.companyId, branches.id],
    }),
  ],
);

export const bookings = pgTable(
  'bookings',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    branchId: text('branch_id').notNull(),
    customerId: text('customer_id').notNull(),
    vehicleId: text('vehicle_id').notNull(),
    stage: text('stage').notNull(),
    serviceType: text('service_type'),
    complaint: text('complaint').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    configManifestId: text('config_manifest_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.branchId],
      foreignColumns: [branches.companyId, branches.id],
    }),
    foreignKey({
      columns: [t.companyId, t.customerId],
      foreignColumns: [customers.companyId, customers.id],
    }),
    foreignKey({
      columns: [t.companyId, t.vehicleId],
      foreignColumns: [vehicles.companyId, vehicles.id],
    }),
  ],
);

export const jobs = pgTable(
  'jobs',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    branchId: text('branch_id').notNull(),
    bookingId: text('booking_id').notNull(),
    customerId: text('customer_id').notNull(),
    vehicleId: text('vehicle_id').notNull(),
    displayNumber: text('display_number').notNull(),
    stage: text('stage').notNull(),
    revision: integer('revision').notNull().default(1),
    assignedTechnicianId: text('assigned_technician_id'),
    configManifestId: text('config_manifest_id'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    uniqueIndex('uq_jobs_company_display_number').on(t.companyId, t.displayNumber),
    foreignKey({
      columns: [t.companyId, t.branchId],
      foreignColumns: [branches.companyId, branches.id],
    }),
    foreignKey({
      columns: [t.companyId, t.bookingId],
      foreignColumns: [bookings.companyId, bookings.id],
    }),
  ],
);

export const repairTasks = pgTable(
  'repair_tasks',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    jobId: text('job_id').notNull(),
    branchId: text('branch_id').notNull(),
    estimateVersion: integer('estimate_version').notNull(),
    repairType: text('repair_type').notNull(),
    status: text('status').notNull(),
    completedBy: text('completed_by'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const inventoryItems = pgTable(
  'inventory_items',
  {
    companyId: text('company_id').notNull(),
    branchId: text('branch_id').notNull(),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    qtyOnHand: integer('qty_on_hand').notNull().default(0),
    qtyReserved: integer('qty_reserved').notNull().default(0),
    unitPricePaise: integer('unit_price_paise').notNull().default(0),
    meta: jsonb('meta').$type<Record<string, unknown>>().default({}).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.branchId, t.sku] }),
    foreignKey({
      columns: [t.companyId, t.branchId],
      foreignColumns: [branches.companyId, branches.id],
    }),
    check('chk_inventory_qty_on_hand_non_negative', sql`${t.qtyOnHand} >= 0`),
    check('chk_inventory_qty_reserved_non_negative', sql`${t.qtyReserved} >= 0`),
  ],
);

export const inventoryReservations = pgTable(
  'inventory_reservations',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    branchId: text('branch_id').notNull(),
    jobId: text('job_id').notNull(),
    taskId: text('task_id'),
    sku: text('sku').notNull(),
    qty: integer('qty').notNull(),
    status: text('status').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
    foreignKey({
      columns: [t.companyId, t.branchId, t.sku],
      foreignColumns: [inventoryItems.companyId, inventoryItems.branchId, inventoryItems.sku],
    }),
    check('chk_reservation_qty_positive', sql`${t.qty} > 0`),
  ],
);

export const jobRequirements = pgTable(
  'job_requirements',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    jobId: text('job_id').notNull(),
    taskId: text('task_id').notNull(),
    branchId: text('branch_id').notNull(),
    estimateVersion: integer('estimate_version').notNull(),
    requirementType: text('requirement_type').notNull(),
    required: boolean('required').notNull().default(true),
    validationStatus: text('validation_status').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const evidenceRecords = pgTable(
  'evidence_records',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    jobId: text('job_id').notNull(),
    taskId: text('task_id').notNull(),
    requirementId: text('requirement_id').notNull(),
    branchId: text('branch_id').notNull(),
    mediaObjectId: text('media_object_id'),
    validationStatus: text('validation_status').notNull(),
    sha256: text('sha256'),
    uploadedBy: text('uploaded_by').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const qcReviews = pgTable(
  'qc_reviews',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    jobId: text('job_id').notNull(),
    branchId: text('branch_id').notNull(),
    reviewerId: text('reviewer_id').notNull(),
    decision: text('decision').notNull(),
    notes: text('notes').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    branchId: text('branch_id').notNull(),
    jobId: text('job_id').notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    estimateVersion: integer('estimate_version').notNull(),
    labourTotalPaise: integer('labour_total_paise').notNull(),
    partsTotalPaise: integer('parts_total_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    paymentStatus: text('payment_status').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    uniqueIndex('uq_invoices_company_number').on(t.companyId, t.invoiceNumber),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const deliveries = pgTable(
  'deliveries',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    branchId: text('branch_id').notNull(),
    jobId: text('job_id').notNull(),
    publishedCaseId: text('published_case_id'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const feedbackRecords = pgTable(
  'feedback_records',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    branchId: text('branch_id').notNull(),
    jobId: text('job_id').notNull(),
    deliveryId: text('delivery_id').notNull(),
    outcome: text('outcome').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const workLogs = pgTable(
  'work_logs',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    branchId: text('branch_id'),
    jobId: text('job_id'),
    taskId: text('task_id'),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    branchId: text('branch_id'),
    actorId: text('actor_id').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    jobId: text('job_id'),
    reason: text('reason').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

// ============================================================================
// 6. LCNC Configuration, Branding, Report Designer & Historical Preservation
// ============================================================================

export const workshopSetupSeries = pgTable(
  'workshop_setup_series',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    scopeType: text('scope_type').notNull(),
    branchId: text('branch_id'),
    serviceType: text('service_type').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('ACTIVE'),
    draftRevision: integer('draft_revision').notNull().default(0),
    draftJson: jsonb('draft_json').$type<Record<string, unknown> | null>(),
    activePublishedVersionId: text('active_published_version_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const workshopSetupVersions = pgTable(
  'workshop_setup_versions',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    seriesId: text('series_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    contentSha256: text('content_sha256'),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.seriesId],
      foreignColumns: [workshopSetupSeries.companyId, workshopSetupSeries.id],
    }),
  ],
);

export const dropdownMasterSeries = pgTable(
  'dropdown_master_series',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    machineKey: text('machine_key').notNull(),
    scopeType: text('scope_type').notNull(),
    branchId: text('branch_id'),
    parentMasterId: text('parent_master_id'),
    name: text('name').notNull(),
    status: text('status').notNull().default('ACTIVE'),
    draftRevision: integer('draft_revision').notNull().default(0),
    draftJson: jsonb('draft_json').$type<Record<string, unknown> | null>(),
    activePublishedVersionId: text('active_published_version_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const dropdownMasterVersions = pgTable(
  'dropdown_master_versions',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    masterId: text('master_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    sha256: text('sha256').notNull(),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.masterId],
      foreignColumns: [dropdownMasterSeries.companyId, dropdownMasterSeries.id],
    }),
  ],
);

export const configManifests = pgTable(
  'config_manifests',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    manifestId: text('manifest_id').notNull(),
    branchId: text('branch_id'),
    serviceType: text('service_type'),
    previousManifestId: text('previous_manifest_id'),
    manifestHash: text('manifest_hash').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.manifestId] })],
);

export const brandingAssets = pgTable(
  'branding_assets',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    scopeType: text('scope_type').notNull(),
    branchId: text('branch_id'),
    mediaObjectId: text('media_object_id'),
    sha256: text('sha256').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const brandingSeries = pgTable(
  'branding_series',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    scopeType: text('scope_type').notNull(),
    branchId: text('branch_id'),
    name: text('name').notNull(),
    status: text('status').notNull().default('ACTIVE'),
    draftRevision: integer('draft_revision').notNull().default(0),
    draftJson: jsonb('draft_json').$type<Record<string, unknown> | null>(),
    activePublishedVersionId: text('active_published_version_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const brandingVersions = pgTable(
  'branding_versions',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    seriesId: text('series_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    logoSha256Snapshot: text('logo_sha256_snapshot'),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.seriesId],
      foreignColumns: [brandingSeries.companyId, brandingSeries.id],
    }),
  ],
);

export const reportTemplateSeries = pgTable(
  'report_template_series',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    scopeType: text('scope_type').notNull(),
    branchId: text('branch_id'),
    serviceType: text('service_type'),
    name: text('name').notNull(),
    status: text('status').notNull().default('ACTIVE'),
    draftRevision: integer('draft_revision').notNull().default(0),
    draftJson: jsonb('draft_json').$type<Record<string, unknown> | null>(),
    activePublishedVersionId: text('active_published_version_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);

export const reportTemplateVersions = pgTable(
  'report_template_versions',
  {
    companyId: text('company_id').notNull(),
    id: text('id').notNull(),
    seriesId: text('series_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.seriesId],
      foreignColumns: [reportTemplateSeries.companyId, reportTemplateSeries.id],
    }),
  ],
);

export const issuedReports = pgTable(
  'issued_reports',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    reportNumber: text('report_number').notNull(),
    jobId: text('job_id').notNull(),
    branchId: text('branch_id').notNull(),
    deliveryId: text('delivery_id').notNull(),
    reportSchemaVersion: integer('report_schema_version').notNull().default(1),
    snapshotSha256: text('snapshot_sha256').notNull(),
    pinnedTemplateJson: jsonb('pinned_template_json').$type<Record<string, unknown>>().notNull(),
    pinnedBrandingJson: jsonb('pinned_branding_json').$type<Record<string, unknown>>().notNull(),
    frozenFactsJson: jsonb('frozen_facts_json').$type<Record<string, unknown>>().notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    uniqueIndex('uq_issued_reports_company_number').on(t.companyId, t.reportNumber),
    foreignKey({
      columns: [t.companyId, t.jobId],
      foreignColumns: [jobs.companyId, jobs.id],
    }),
  ],
);

export const reportAmendments = pgTable(
  'report_amendments',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    amendmentNumber: text('amendment_number').notNull(),
    originalReportId: text('original_report_id').notNull(),
    jobId: text('job_id').notNull(),
    branchId: text('branch_id').notNull(),
    amendmentType: text('amendment_type').notNull(),
    summary: text('summary').notNull(),
    reason: text('reason').notNull(),
    auditLogId: text('audit_log_id'),
    createdByUserId: text('created_by_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.id] }),
    foreignKey({
      columns: [t.companyId, t.originalReportId],
      foreignColumns: [issuedReports.companyId, issuedReports.id],
    }),
  ],
);

// ============================================================================
// 7. Tenant-Isolated Repair Intelligence Cases
// ============================================================================

export const repairCases = pgTable(
  'repair_cases',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    id: text('id').notNull(),
    branchId: text('branch_id'),
    synthetic: boolean('synthetic').notNull().default(false),
    qualityStatus: text('quality_status').notNull(),
    repeatComplaint: boolean('repeat_complaint').notNull().default(false),
    eligibleForRetrieval: boolean('eligible_for_retrieval').notNull().default(false),
    indexStatus: text('index_status').notNull().default('PENDING'),
    embedding: doublePrecision('embedding').array(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.id] })],
);
