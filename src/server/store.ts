import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import type { AppConfig } from './config.ts';
import { StoreStateSchema, type StoreState } from './schema.ts';

export class StoreCorruptedError extends Error {
  public readonly details: string;
  constructor(message: string, details: string) {
    super(message);
    this.name = 'StoreCorruptedError';
    this.details = details;
  }
}

export class RevisionConflictError extends Error {
  public readonly expected: number;
  public readonly actual: number;
  constructor(expected: number, actual: number) {
    super(`Revision conflict: expected ${expected}, actual ${actual}`);
    this.name = 'RevisionConflictError';
    this.expected = expected;
    this.actual = actual;
  }
}

export async function atomicWriteFile(targetPath: string, data: string | Buffer): Promise<void> {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `${path.basename(targetPath)}.tmp.${crypto.randomUUID()}`);
  let handle: fsp.FileHandle | null = null;
  try {
    handle = await fsp.open(tempPath, 'w', 0o600);
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = null;
    await fsp.rename(tempPath, targetPath);
    // Best-effort directory fsync so atomic rename metadata is flushed to disk
    let dirHandle: fsp.FileHandle | null = null;
    try {
      dirHandle = await fsp.open(dir, 'r');
      await dirHandle.sync();
    } catch {
      // Ignore on filesystems that disallow fsync on directory handles
    } finally {
      if (dirHandle) {
        await dirHandle.close().catch(() => undefined);
      }
    }
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => undefined);
    }
    await fsp.unlink(tempPath).catch(() => undefined);
    throw err;
  }
}

export function migrateParsedStoreState(raw: unknown): StoreState {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (obj.schemaVersion === 1 || obj.schemaVersion === 2) {
      const normalized = {
        ...obj,
        schemaVersion: 2,
        workLogs: Array.isArray(obj.workLogs) ? obj.workLogs : [],
        workshopSetupSeries: Array.isArray(obj.workshopSetupSeries) ? obj.workshopSetupSeries : [],
        workshopSetupVersions: Array.isArray(obj.workshopSetupVersions) ? obj.workshopSetupVersions : [],
        dropdownMasterSeries: Array.isArray(obj.dropdownMasterSeries) ? obj.dropdownMasterSeries : [],
        dropdownMasterVersions: Array.isArray(obj.dropdownMasterVersions) ? obj.dropdownMasterVersions : [],
      };
      return StoreStateSchema.parse(normalized);
    }
  }
  return StoreStateSchema.parse(raw);
}

export function createEmptyStoreState(tenantId: string): StoreState {
  const now = new Date().toISOString();
  return {
    schemaVersion: 2,
    revision: 0,
    tenantId,
    lastSavedAt: now,
    branches: [],
    users: [],
    customers: [],
    vehicles: [],
    bookings: [],
    jobs: [],
    tasks: [],
    inventory: [],
    reservations: [],
    repairCases: [],
    evidenceTemplates: [],
    conditionalPartRequirements: [],
    jobRequirements: [],
    evidence: [],
    qcReviews: [],
    invoices: [],
    deliveries: [],
    feedback: [],
    workLogs: [],
    workshopSetupSeries: [],
    workshopSetupVersions: [],
    dropdownMasterSeries: [],
    dropdownMasterVersions: [],
    configManifests: [],
    brandingAssets: [],
    brandingSeries: [],
    brandingVersions: [],
    reportTemplateSeries: [],
    reportTemplateVersions: [],
    issuedReports: [],
    reportAmendments: [],
    companies: [],
    companyProvisioningRequests: [],
    companyMemberships: [],
    membershipInvitations: [],
    branchTransferLogs: [],
    auditLogs: [],
    seedMeta: {
      schemaVersion: 1,
      repairCasesImportedAt: null,
      repairCasesEnrichmentVersion: 0,
      repairCasesCount: 0,
      repairCasesEligibleCount: 0,
      evidenceTemplatesImportedAt: null,
      evidenceTemplatesCount: 0,
      usersSeededAt: null,
    },
  };
}

export class PersistentStore {
  private readonly config: AppConfig;
  private state: StoreState | null = null;
  private corruptedError: string | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(config: AppConfig) {
    this.config = config;
  }

  public getConfig(): AppConfig {
    return this.config;
  }

  public isReady(): boolean {
    return this.state !== null && this.corruptedError === null;
  }

  public isCorrupted(): boolean {
    return this.corruptedError !== null;
  }

  public getCorruptionError(): string | null {
    return this.corruptedError;
  }

  public evidenceDirExists(): boolean {
    return fs.existsSync(this.config.evidenceDir);
  }

  public backupExists(): boolean {
    return fs.existsSync(this.config.backupFile);
  }

  public async init(initialSeeder: (draft: StoreState) => Promise<void> | void): Promise<void> {
    await fsp.mkdir(this.config.dataDir, { recursive: true });
    await fsp.mkdir(this.config.evidenceDir, { recursive: true });

    if (fs.existsSync(this.config.stateFile)) {
      try {
        const raw = await fsp.readFile(this.config.stateFile, 'utf8');
        if (!raw.trim()) {
          throw new Error('state.json is empty');
        }
        const parsed = JSON.parse(raw);
        const validated = migrateParsedStoreState(parsed);
        this.state = validated;
        this.corruptedError = null;
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.state = null;
        this.corruptedError = `Failed to load or validate state.json: ${message}`;
        throw new StoreCorruptedError(
          'Persistent store state.json is corrupted or invalid schema. Refusing to overwrite.',
          this.corruptedError,
        );
      }
    }

    // Never silently overwrite with fresh seed if a valid backup snapshot exists
    if (fs.existsSync(this.config.backupFile)) {
      try {
        const bakRaw = await fsp.readFile(this.config.backupFile, 'utf8');
        const bakParsed = JSON.parse(bakRaw);
        const recovered = migrateParsedStoreState(bakParsed);
        await atomicWriteFile(this.config.stateFile, JSON.stringify(recovered, null, 2));
        this.state = recovered;
        this.corruptedError = null;
        console.warn('[Z Auto] state.json was missing; recovered existing data from state.json.bak.');
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.state = null;
        this.corruptedError = `state.json is missing and state.json.bak failed validation: ${message}`;
        throw new StoreCorruptedError(
          'Persistent store state.json is missing and state.json.bak is invalid. Refusing to overwrite.',
          this.corruptedError,
        );
      }
    }

    // First-run initialization only when both state.json and state.json.bak are missing
    const fresh = createEmptyStoreState(this.config.tenantId);
    await initialSeeder(fresh);
    fresh.revision = 1;
    fresh.lastSavedAt = new Date().toISOString();
    const validated = StoreStateSchema.parse(fresh);
    const serialized = JSON.stringify(validated, null, 2);
    await atomicWriteFile(this.config.stateFile, serialized);
    await atomicWriteFile(this.config.backupFile, serialized);
    this.state = validated;
    this.corruptedError = null;
  }

  public getSnapshot(): StoreState {
    if (this.corruptedError) {
      throw new StoreCorruptedError('Store is in corrupted state', this.corruptedError);
    }
    if (!this.state) {
      throw new Error('Store has not been initialized');
    }
    return structuredClone(this.state);
  }

  public async mutate<T>(
    mutator: (draft: StoreState) => Promise<T> | T,
    expectedRevision?: number,
  ): Promise<{ state: StoreState; result: T }> {
    const task = this.writeQueue.then(async () => {
      if (this.corruptedError) {
        throw new StoreCorruptedError('Store is in corrupted state', this.corruptedError);
      }
      if (!this.state) {
        throw new Error('Store has not been initialized');
      }
      if (typeof expectedRevision === 'number' && expectedRevision !== this.state.revision) {
        throw new RevisionConflictError(expectedRevision, this.state.revision);
      }

      const draft = structuredClone(this.state);
      const result = await mutator(draft);
      draft.revision = this.state.revision + 1;
      draft.lastSavedAt = new Date().toISOString();

      const validated = StoreStateSchema.parse(draft);
      const serialized = JSON.stringify(validated, null, 2);
      await atomicWriteFile(this.config.stateFile, serialized);
      await atomicWriteFile(this.config.backupFile, serialized);
      this.state = validated;

      return { state: structuredClone(validated), result };
    });

    // Keep queue alive even if one mutation rejects
    this.writeQueue = task.then(
      () => undefined,
      () => undefined,
    );

    return task;
  }

  public async restoreFromBackup(): Promise<StoreState> {
    const task = this.writeQueue.then(async () => {
      if (!fs.existsSync(this.config.backupFile)) {
        throw new Error('Backup file state.json.bak does not exist');
      }
      const raw = await fsp.readFile(this.config.backupFile, 'utf8');
      const parsed = JSON.parse(raw);
      const validated = migrateParsedStoreState(parsed);
      await atomicWriteFile(this.config.stateFile, JSON.stringify(validated, null, 2));
      this.state = validated;
      this.corruptedError = null;
      return structuredClone(validated);
    });
    this.writeQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  public async replaceState(
    nextRawState: unknown,
    onPrepare?: (validated: StoreState) => void | Promise<void>,
  ): Promise<StoreState> {
    const task = this.writeQueue.then(async () => {
      const validated = migrateParsedStoreState(nextRawState);
      if (onPrepare) {
        await onPrepare(validated);
      }
      validated.revision = Math.max(
        validated.revision,
        this.state ? this.state.revision + 1 : 1,
      );
      validated.lastSavedAt = new Date().toISOString();
      const finalState = StoreStateSchema.parse(validated);
      const serialized = JSON.stringify(finalState, null, 2);
      await atomicWriteFile(this.config.stateFile, serialized);
      await atomicWriteFile(this.config.backupFile, serialized);
      this.state = finalState;
      this.corruptedError = null;
      return structuredClone(finalState);
    });
    this.writeQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }
}
