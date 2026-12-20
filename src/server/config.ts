import path from 'path';

export interface AppConfig {
  port: number;
  dataDir: string;
  stateFile: string;
  backupFile: string;
  sessionsFile: string;
  evidenceDir: string;
  brandingDir: string;
  cacheDir: string;
  transformersCacheDir: string;
  tesseractCacheDir: string;
  seedRepairCasesPath: string;
  seedEvidenceTemplatesPath: string;
  sessionTtlMs: number;
  tenantId: string;
  demoMode: boolean;
  demoUserPassword: string;
}

export function resolveAppConfig(overrides?: {
  dataDir?: string;
  cacheDir?: string;
  port?: number;
  demoMode?: boolean;
  demoUserPassword?: string;
}): AppConfig {
  const rootDir = process.cwd();
  const dataDir = path.resolve(overrides?.dataDir ?? process.env.DATA_DIR ?? path.join(rootDir, 'data'));
  const cacheDir = path.resolve(overrides?.cacheDir ?? process.env.CACHE_DIR ?? path.join(rootDir, '.cache'));
  const port = overrides?.port ?? Number(process.env.PORT ?? 3000);
  const rawDemoEnv = (process.env.DEMO_MODE ?? 'true').trim().toLowerCase();
  const demoMode =
    overrides?.demoMode !== undefined
      ? overrides.demoMode
      : !['false', '0', 'no', 'off'].includes(rawDemoEnv);
  const demoUserPassword =
    overrides?.demoUserPassword ?? (process.env.DEMO_USER_PASSWORD || 'ZAutoDemo#2026');

  return {
    port: Number.isFinite(port) && port > 0 ? port : 3000,
    dataDir,
    stateFile: path.join(dataDir, 'state.json'),
    backupFile: path.join(dataDir, 'state.json.bak'),
    sessionsFile: path.join(dataDir, 'sessions.json'),
    evidenceDir: path.join(dataDir, 'evidence'),
    brandingDir: path.join(dataDir, 'branding'),
    cacheDir,
    transformersCacheDir: path.join(cacheDir, 'transformers'),
    tesseractCacheDir: path.join(cacheDir, 'tesseract'),
    seedRepairCasesPath: path.resolve(rootDir, 'seed', 'repair_cases.json'),
    seedEvidenceTemplatesPath: path.resolve(rootDir, 'seed', 'evidence_templates.json'),
    sessionTtlMs: 8 * 60 * 60 * 1000,
    tenantId: 'tenant-demo',
    demoMode,
    demoUserPassword,
  };
}
