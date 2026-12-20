import crypto from 'crypto';
import fs from 'fs/promises';
import type { AppConfig } from './config.ts';
import {
  EvidenceTemplatesSeedFileSchema,
  RepairCasesSeedFileSchema,
  type StoreState,
} from './schema.ts';
import type { Branch, UserRole } from '../shared/types.ts';

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export interface DemoUserDefinition {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  allowedBranchIds: string[];
}

export const DEMO_USER_DEFINITIONS: DemoUserDefinition[] = [
  {
    id: 'USR-ADVISOR-CHN',
    username: 'advisor.chn',
    displayName: 'Arun Karthik (Service Advisor — Chennai)',
    role: 'ADVISOR',
    allowedBranchIds: ['chennai'],
  },
  {
    id: 'USR-ADVISOR-CBE',
    username: 'advisor.cbe',
    displayName: 'Deepa Krishnan (Service Advisor — Coimbatore)',
    role: 'ADVISOR',
    allowedBranchIds: ['coimbatore'],
  },
  {
    id: 'USR-MANAGER-DEMO',
    username: 'manager.demo',
    displayName: 'Vikram Menon (Workshop Manager — All Branches)',
    role: 'MANAGER',
    allowedBranchIds: ['chennai', 'coimbatore'],
  },
  {
    id: 'USR-TECH-CHN',
    username: 'tech.chn',
    displayName: 'Suresh Babu (Lead Technician — Chennai)',
    role: 'TECHNICIAN',
    allowedBranchIds: ['chennai'],
  },
  {
    id: 'USR-TECH-CBE',
    username: 'tech.cbe',
    displayName: 'Prakash Raj (Lead Technician — Coimbatore)',
    role: 'TECHNICIAN',
    allowedBranchIds: ['coimbatore'],
  },
  {
    id: 'USR-PARTS-CHN',
    username: 'parts.chn',
    displayName: 'Meena Sundaram (Parts Coordinator — Chennai)',
    role: 'PARTS',
    allowedBranchIds: ['chennai'],
  },
  {
    id: 'USR-PARTS-CBE',
    username: 'parts.cbe',
    displayName: 'Karthik Rajendran (Parts Coordinator — Coimbatore)',
    role: 'PARTS',
    allowedBranchIds: ['coimbatore'],
  },
  {
    id: 'USR-QC-DEMO',
    username: 'qc.demo',
    displayName: 'Ramesh Iyer (QC Supervisor — All Branches)',
    role: 'QC',
    allowedBranchIds: ['chennai', 'coimbatore'],
  },
  {
    id: 'USR-BILLING-CHN',
    username: 'billing.chn',
    displayName: 'Kavitha Nair (Billing Desk — Chennai)',
    role: 'BILLING',
    allowedBranchIds: ['chennai'],
  },
  {
    id: 'USR-ADMIN-DEMO',
    username: 'admin.demo',
    displayName: 'System Admin (Demo Tenant)',
    role: 'ADMIN',
    allowedBranchIds: ['chennai', 'coimbatore'],
  },
];

export const DEFAULT_BRANCHES: Branch[] = [
  {
    id: 'chennai',
    name: 'Chennai Service Hub',
    tenantId: 'tenant-demo',
    demo: true,
  },
  {
    id: 'coimbatore',
    name: 'Coimbatore Service Hub',
    tenantId: 'tenant-demo',
    demo: true,
  },
];

export const CURRENT_REPAIR_CASES_ENRICHMENT_VERSION = 2;

export interface SeedImportSummary {
  addedBranches: number;
  addedUsers: number;
  addedTemplates: number;
  skippedTemplates: number;
  addedInventory: number;
  skippedInventory: number;
  addedCases: number;
  enrichedCases: number;
  skippedCases: number;
  totalCases: number;
  eligibleCases: number;
}

export async function applyIdempotentSeed(
  draft: StoreState,
  config: AppConfig,
  actorId: string = 'SYSTEM',
  actorRole: UserRole | 'SYSTEM' = 'SYSTEM',
): Promise<SeedImportSummary> {
  const now = new Date().toISOString();
  const demoPassword = process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026';

  // 1. Branches
  let addedBranches = 0;
  const existingBranchIds = new Set(draft.branches.map((b) => b.id));
  for (const branch of DEFAULT_BRANCHES) {
    if (!existingBranchIds.has(branch.id)) {
      draft.branches.push(branch);
      existingBranchIds.add(branch.id);
      addedBranches++;
    }
  }

  // 2. Demo Users (hashed with scrypt + unique random salt)
  let addedUsers = 0;
  const existingUsernames = new Set(draft.users.map((u) => u.username));
  for (const def of DEMO_USER_DEFINITIONS) {
    if (!existingUsernames.has(def.username)) {
      const { hash, salt } = hashPassword(demoPassword);
      draft.users.push({
        ...def,
        passwordHash: hash,
        salt,
        active: true,
        demo: true,
      });
      existingUsernames.add(def.username);
      addedUsers++;
    }
  }
  if (!draft.seedMeta.usersSeededAt && draft.users.length > 0) {
    draft.seedMeta.usersSeededAt = now;
  }

  // 3. Evidence Templates & Demo Inventory
  const rawTemplates = await fs.readFile(config.seedEvidenceTemplatesPath, 'utf8');
  const parsedTemplates = EvidenceTemplatesSeedFileSchema.parse(JSON.parse(rawTemplates));

  if (parsedTemplates.templates.length !== parsedTemplates.metadata.templateCount) {
    throw new Error(
      `Evidence templates count mismatch: expected ${parsedTemplates.metadata.templateCount}, found ${parsedTemplates.templates.length}`,
    );
  }

  let addedTemplates = 0;
  let skippedTemplates = 0;
  const existingTemplateKeys = new Set(
    draft.evidenceTemplates.map((t) => `${t.repairType}::v${t.version}`),
  );
  for (const tpl of parsedTemplates.templates) {
    const key = `${tpl.repairType}::v${tpl.version}`;
    if (!existingTemplateKeys.has(key)) {
      draft.evidenceTemplates.push(tpl);
      existingTemplateKeys.add(key);
      addedTemplates++;
    } else {
      skippedTemplates++;
    }
  }

  const existingCondKeys = new Set(
    draft.conditionalPartRequirements.map((r) => r.requirementKey),
  );
  for (const reqItem of parsedTemplates.conditionalPartRequirements) {
    if (!existingCondKeys.has(reqItem.requirementKey)) {
      draft.conditionalPartRequirements.push(reqItem);
      existingCondKeys.add(reqItem.requirementKey);
    }
  }

  let addedInventory = 0;
  let skippedInventory = 0;
  const existingInvKeys = new Set(draft.inventory.map((i) => `${i.branchId}::${i.sku}`));
  for (const inv of parsedTemplates.demoInventory) {
    const key = `${inv.branchId}::${inv.sku}`;
    if (!existingInvKeys.has(key)) {
      draft.inventory.push(inv);
      existingInvKeys.add(key);
      addedInventory++;
    } else {
      skippedInventory++;
    }
  }

  draft.seedMeta.evidenceTemplatesImportedAt =
    draft.seedMeta.evidenceTemplatesImportedAt ?? now;
  draft.seedMeta.evidenceTemplatesCount = draft.evidenceTemplates.length;

  // 4. Repair Cases (idempotent insert + versioned SYNTHETIC_SEED enrichment migration)
  const rawCases = await fs.readFile(config.seedRepairCasesPath, 'utf8');
  const parsedCases = RepairCasesSeedFileSchema.parse(JSON.parse(rawCases));

  if (parsedCases.cases.length !== parsedCases.metadata.recordCount) {
    throw new Error(
      `Repair cases count mismatch: expected ${parsedCases.metadata.recordCount}, found ${parsedCases.cases.length}`,
    );
  }
  const seedEligibleCount = parsedCases.cases.filter((c) => c.eligibleForRetrieval).length;
  if (seedEligibleCount !== parsedCases.metadata.eligibleCount) {
    throw new Error(
      `Repair cases eligible count mismatch: expected ${parsedCases.metadata.eligibleCount}, found ${seedEligibleCount}`,
    );
  }

  const seedEnrichmentVersion =
    parsedCases.metadata.enrichmentVersion ?? CURRENT_REPAIR_CASES_ENRICHMENT_VERSION;

  let addedCases = 0;
  let enrichedCases = 0;
  let skippedCases = 0;
  const existingById = new Map(draft.repairCases.map((c) => [c.id, c]));

  for (const rc of parsedCases.cases) {
    const existing = existingById.get(rc.id);
    if (!existing) {
      const inserted = {
        ...rc,
        tenantId: parsedCases.metadata.tenantId,
      };
      draft.repairCases.push(inserted);
      existingById.set(rc.id, inserted);
      addedCases++;
      continue;
    }

    // Never overwrite user-created WORKSHOP_JOB or non-seed records
    if (
      existing.source === 'SYNTHETIC_SEED' &&
      (existing.enrichmentVersion ?? 1) < (rc.enrichmentVersion ?? seedEnrichmentVersion)
    ) {
      const wasFlaggedAtRuntime = existing.repeatComplaint && !rc.repeatComplaint;
      const mergedFollowUp = wasFlaggedAtRuntime
        ? {
            status: 'CONFIRMED_REPEAT' as const,
            followUpDate: existing.followUpStatus?.followUpDate ?? null,
            repeatComplaint: true,
            repeatFlagReason:
              existing.followUpStatus?.repeatFlagReason ??
              'Flagged as repeat complaint in workshop',
            flaggedAt: existing.followUpStatus?.flaggedAt ?? null,
          }
        : (rc.followUpStatus ?? existing.followUpStatus ?? null);

      Object.assign(existing, {
        ...rc,
        tenantId: existing.tenantId ?? parsedCases.metadata.tenantId,
        // Preserve runtime status flags and exclusions
        qualityStatus: wasFlaggedAtRuntime ? existing.qualityStatus : rc.qualityStatus,
        repeatComplaint: wasFlaggedAtRuntime ? true : rc.repeatComplaint,
        eligibleForRetrieval: wasFlaggedAtRuntime ? false : rc.eligibleForRetrieval,
        followUpStatus: mergedFollowUp,
        embeddingMetadata: existing.embeddingMetadata,
        indexStatus: wasFlaggedAtRuntime
          ? 'EXCLUDED'
          : existing.eligibleForRetrieval
            ? 'PENDING'
            : 'EXCLUDED',
        enrichmentVersion: rc.enrichmentVersion ?? seedEnrichmentVersion,
      });
      enrichedCases++;
    } else {
      skippedCases++;
    }
  }

  const eligibleCases = draft.repairCases.filter((c) => c.eligibleForRetrieval).length;
  draft.seedMeta.repairCasesImportedAt = draft.seedMeta.repairCasesImportedAt ?? now;
  draft.seedMeta.repairCasesCount = draft.repairCases.length;
  draft.seedMeta.repairCasesEligibleCount = eligibleCases;
  draft.seedMeta.repairCasesEnrichmentVersion = Math.max(
    draft.seedMeta.repairCasesEnrichmentVersion ?? 0,
    seedEnrichmentVersion,
  );

  draft.auditLogs.push({
    id: crypto.randomUUID(),
    actorId,
    actorRole,
    branchId: null,
    action: 'SEED_IMPORT',
    jobId: null,
    beforeStage: null,
    afterStage: null,
    reason: `Idempotent seed import: +${addedCases} added, ${enrichedCases} enriched (v${seedEnrichmentVersion}), ${skippedCases} skipped, +${addedTemplates} templates, +${addedInventory} inventory, +${addedUsers} users`,
    timestamp: now,
    requestId: crypto.randomUUID(),
  });

  return {
    addedBranches,
    addedUsers,
    addedTemplates,
    skippedTemplates,
    addedInventory,
    skippedInventory,
    addedCases,
    enrichedCases,
    skippedCases,
    totalCases: draft.repairCases.length,
    eligibleCases,
  };
}
