import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Database,
  Cpu,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Download,
  Upload,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../api';
import type {
  BackupRestoreSummary,
  BackupStatusSummary,
  DashboardSummaryResponse,
  HealthResponse,
  PublicUser,
  RuntimeProbeResult,
} from '../../shared/types';

interface DemoUtilitiesViewProps {
  user: PublicUser;
  health: HealthResponse | null;
  dashboard: DashboardSummaryResponse | null;
  onStateChanged: () => void;
}

export function DemoUtilitiesView({
  user,
  health,
  dashboard,
  onStateChanged,
}: DemoUtilitiesViewProps) {
  const [seedBusy, setSeedBusy] = useState(false);
  const [seedResult, setSeedResult] = useState<string | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);

  const [probeBusy, setProbeBusy] = useState(false);
  const [probeResult, setProbeResult] = useState<RuntimeProbeResult | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [backupStatus, setBackupStatus] = useState<BackupStatusSummary | null>(null);
  const [backupBusy, setBackupBusy] = useState<'export' | 'restore' | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [restoreConfirmChecked, setRestoreConfirmChecked] = useState(false);
  const [lastRestoreSummary, setLastRestoreSummary] = useState<BackupRestoreSummary | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const canExportBackup = user.role === 'ADMIN' || user.role === 'MANAGER';
  const canRestoreBackup = user.role === 'ADMIN';

  const loadBackupStatus = useCallback(async () => {
    if (!canExportBackup) return;
    try {
      const s = await api.getBackupStatus();
      setBackupStatus(s);
    } catch {
      // ignore if role lacks permission
    }
  }, [canExportBackup]);

  useEffect(() => {
    void loadBackupStatus();
  }, [loadBackupStatus, dashboard?.storeInfo.revision]);

  async function handleSeedImport() {
    setSeedBusy(true);
    setSeedError(null);
    setSeedResult(null);
    try {
      const res = await api.runSeedImport(dashboard?.storeInfo.revision);
      setSeedResult(
        `Idempotent seed verified (revision ${res.revision}): +${res.summary.addedCases} added, ${res.summary.skippedCases} existing cases preserved (${res.summary.totalCases} total, ${res.summary.eligibleCases} eligible).`,
      );
      onStateChanged();
    } catch (err) {
      setSeedError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Seed import failed');
    } finally {
      setSeedBusy(false);
    }
  }

  async function handleRunProbes() {
    setProbeBusy(true);
    setProbeError(null);
    try {
      const res = await api.runRuntimeProbe();
      setProbeResult(res);
      onStateChanged();
    } catch (err) {
      setProbeError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Runtime probe failed');
    } finally {
      setProbeBusy(false);
    }
  }

  async function handleExportBackup() {
    setBackupBusy('export');
    setBackupMsg(null);
    setBackupError(null);
    try {
      const { blob, filename } = await api.exportBackupBundle();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? `zauto-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupMsg(
        `Full backup downloaded (${(blob.size / 1024).toFixed(1)} KB, includes state data and all evidence files with SHA-256 verification).`,
      );
      await loadBackupStatus();
      onStateChanged();
    } catch (err) {
      setBackupError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to export backup bundle',
      );
    } finally {
      setBackupBusy(null);
    }
  }

  async function handleRestoreFile(file: File) {
    setBackupBusy('restore');
    setBackupMsg(null);
    setBackupError(null);
    setLastRestoreSummary(null);
    try {
      const rawText = await file.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        throw new Error('Selected file is not valid JSON.');
      }
      const summary = await api.restoreBackupBundle(parsed);
      setLastRestoreSummary(summary);
      setRestoreConfirmChecked(false);
      setBackupMsg(
        `Backup restored successfully (rev ${summary.revision}): ${summary.counts.customers} customer(s), ${summary.counts.jobs} job(s), ${summary.verifiedSha256Files} SHA-256 verified file(s).`,
      );
      await loadBackupStatus();
      onStateChanged();
    } catch (err) {
      setBackupError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Backup restore failed',
      );
    } finally {
      setBackupBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900 tracking-tight">
          Demo Utilities &amp; Runtime Diagnostics
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Verify persistent store health, download/restore complete workshop backups (including evidence files), and run local AI/OCR/QR inference probes.
        </p>
      </div>

      {/* Full Data + Evidence Backup & Restore Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#155EEF]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Complete Workshop Backup &amp; Restore (Data + Evidence)
            </h2>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            Format: zauto-backup-v1 · SHA-256 verified · excludes session tokens
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Storage Durability Note</span>
          </div>
          <p>
            Workshop records and uploaded evidence are persisted atomically to{' '}
            <span className="font-mono">{health?.store.dataDir ?? './data'}</span> and survive
            local server restarts. On hosted preview containers, container rebuilds or
            redeployments can reset local disk files — download a full backup here before
            redeploying, or connect an external persistent database for durable cloud storage.
          </p>
        </div>

        {backupStatus && (
          <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <div>
              <dt className="text-slate-500">Customers</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                {backupStatus.counts.customers}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Vehicles</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                {backupStatus.counts.vehicles}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Bookings</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                {backupStatus.counts.bookings}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Job Cards</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                {backupStatus.counts.jobs}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Evidence Files</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                {backupStatus.evidenceFileCount} ({(backupStatus.evidenceTotalBytes / (1024 * 1024)).toFixed(2)} MB)
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Store Revision</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                rev {backupStatus.revision}
              </dd>
            </div>
          </dl>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="text-xs font-semibold text-slate-900">1. Export Full Backup</div>
            <p className="text-xs text-slate-600">
              Downloads all customers, vehicles, bookings, job cards, diagnoses, estimates, repair
              logs, QC decisions, invoices, payments, repair knowledge cases, and binary evidence
              files in one SHA-256 checksummed JSON bundle.
            </p>
            {canExportBackup ? (
              <button
                type="button"
                data-testid="backup-export-btn"
                disabled={backupBusy !== null}
                onClick={() => void handleExportBackup()}
                className="inline-flex items-center gap-2 px-4 min-h-[40px] text-xs font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>
                  {backupBusy === 'export' ? 'Preparing Backup...' : 'Download Full Backup'}
                </span>
              </button>
            ) : (
              <p className="text-xs text-slate-500">
                Sign in as <span className="font-mono text-slate-700">admin.demo</span> or{' '}
                <span className="font-mono text-slate-700">manager.demo</span> to download full
                backups.
              </p>
            )}
          </div>

          <div className="p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="text-xs font-semibold text-slate-900">
              2. Restore From Backup Bundle
            </div>
            <p className="text-xs text-slate-600">
              Verifies schema and SHA-256 checksums of every embedded file before restoring. A
              pre-restore safety snapshot of current data is saved automatically first.
            </p>
            {canRestoreBackup ? (
              <div className="space-y-2.5">
                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restoreConfirmChecked}
                    onChange={(e) => setRestoreConfirmChecked(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I understand restoring replaces current records after saving a pre-restore
                    safety snapshot.
                  </span>
                </label>
                <label
                  className={`inline-flex items-center gap-2 px-4 min-h-[40px] text-xs font-medium rounded-lg border whitespace-nowrap ${
                    restoreConfirmChecked && backupBusy === null
                      ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800 cursor-pointer'
                      : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                  }`}
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {backupBusy === 'restore' ? 'Verifying & Restoring...' : 'Select Backup File (.json)'}
                  </span>
                  <input
                    ref={restoreInputRef}
                    data-testid="backup-restore-input"
                    type="file"
                    accept="application/json,.json"
                    disabled={!restoreConfirmChecked || backupBusy !== null}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleRestoreFile(file);
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Sign in as <span className="font-mono text-slate-700">admin.demo</span> (ADMIN) to
                restore from a backup archive.
              </p>
            )}
          </div>
        </div>

        {backupMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
            <div className="font-medium flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>{backupMsg}</span>
            </div>
            {lastRestoreSummary && (
              <div className="font-mono text-[11px] text-emerald-800">
                Pre-restore safety snapshot saved: {lastRestoreSummary.preRestoreBackupDir}
              </div>
            )}
          </div>
        )}
        {backupError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {backupError}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Store & Idempotent Seed Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Database className="w-4 h-4 text-teal-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Persistent Store &amp; Seed Verification
            </h2>
          </div>

          <dl className="space-y-2 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">DATA_DIR</dt>
              <dd className="font-mono text-slate-900 truncate">{health?.store.dataDir ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Schema / Revision</dt>
              <dd className="font-mono tabular-nums text-slate-900">
                v{health?.store.schemaVersion ?? 1} · rev {health?.store.revision ?? '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Backup Snapshot (state.json.bak)</dt>
              <dd className="font-medium text-slate-900">
                {health?.store.backupExists ? 'Present' : 'Not created'}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Private Evidence Directory</dt>
              <dd className="font-medium text-slate-900">
                {health?.store.evidenceDirReady ? 'Ready (protected)' : 'Missing'}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Seeded Repair Cases</dt>
              <dd className="font-mono tabular-nums text-slate-900">
                {health?.counts.repairCases ?? 0} total · {health?.counts.repairCasesEligible ?? 0} eligible
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Seeded Evidence Templates</dt>
              <dd className="font-mono tabular-nums text-slate-900">
                {health?.counts.evidenceTemplates ?? 0} templates
              </dd>
            </div>
          </dl>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            {user.role === 'ADMIN' ? (
              <button
                type="button"
                onClick={handleSeedImport}
                disabled={seedBusy}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${seedBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{seedBusy ? 'Verifying Seed...' : 'Verify Idempotent Seed Import'}</span>
              </button>
            ) : (
              <p className="text-xs text-slate-500">
                Sign in as <span className="font-mono text-slate-700">admin.demo</span> (ADMIN) to trigger manual idempotent seed verification.
              </p>
            )}

            {seedResult && (
              <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-800">
                {seedResult}
              </div>
            )}
            {seedError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {seedError}
              </div>
            )}
          </div>
        </section>

        {/* Runtime Inference Probes Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Cpu className="w-4 h-4 text-teal-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Runtime Probes (BGE-small, Jimp, ZXing, Tesseract)
            </h2>
          </div>

          <p className="text-xs text-slate-600">
            Executes real local ONNX feature extraction (384-d), image decoding, QR barcode decoding, and English OCR on synthetic test fixtures. No API keys or mocks.
          </p>

          {user.role === 'ADMIN' || user.role === 'MANAGER' ? (
            <button
              type="button"
              onClick={handleRunProbes}
              disabled={probeBusy}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probeBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{probeBusy ? 'Running Live Probes...' : 'Run Live Runtime Probes'}</span>
            </button>
          ) : (
            <p className="text-xs text-slate-500">
              Sign in as <span className="font-mono text-slate-700">admin.demo</span> or{' '}
              <span className="font-mono text-slate-700">manager.demo</span> to run live runtime probes.
            </p>
          )}

          {probeError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {probeError}
            </div>
          )}

          {probeResult && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100 text-xs">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-slate-700">BGE-small ({probeResult.bgeEmbedding.modelId})</span>
                <span className={`inline-flex items-center gap-1 font-mono ${probeResult.bgeEmbedding.ok ? 'text-teal-700' : 'text-red-700'}`}>
                  {probeResult.bgeEmbedding.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {probeResult.bgeEmbedding.ok
                    ? `${probeResult.bgeEmbedding.dimensions}d · norm ${probeResult.bgeEmbedding.norm}`
                    : probeResult.bgeEmbedding.error}
                </span>
              </div>

              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-slate-700">Jimp Image Decode</span>
                <span className={`inline-flex items-center gap-1 font-mono ${probeResult.jimpDecode.ok ? 'text-teal-700' : 'text-red-700'}`}>
                  {probeResult.jimpDecode.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {probeResult.jimpDecode.ok
                    ? `${probeResult.jimpDecode.width}x${probeResult.jimpDecode.height} PNG`
                    : probeResult.jimpDecode.error}
                </span>
              </div>

              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-slate-700">ZXing QR Decode</span>
                <span className={`inline-flex items-center gap-1 font-mono ${probeResult.zxingDecode.ok ? 'text-teal-700' : 'text-red-700'}`}>
                  {probeResult.zxingDecode.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {probeResult.zxingDecode.ok
                    ? `Decoded: ${probeResult.zxingDecode.decodedText}`
                    : probeResult.zxingDecode.error}
                </span>
              </div>

              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-slate-700">Tesseract.js OCR</span>
                <span className={`inline-flex items-center gap-1 font-mono ${probeResult.tesseractOcr.ok ? 'text-teal-700' : 'text-red-700'}`}>
                  {probeResult.tesseractOcr.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {probeResult.tesseractOcr.ok
                    ? `Confidence ${probeResult.tesseractOcr.confidence}%`
                    : probeResult.tesseractOcr.error}
                </span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* CLI Backup Reference */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          Command-Line Backup Reference
        </h2>
        <p className="text-xs text-slate-600">
          Exclude <span className="font-mono">sessions.json</span> when archiving raw state files from <span className="font-mono">DATA_DIR</span>.
        </p>
        <pre className="p-3.5 rounded-lg bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto">
{`# Backup state and evidence without session tokens:
mkdir -p ./backup-snapshot
cp ./data/state.json ./data/state.json.bak ./backup-snapshot/
cp -r ./data/evidence ./backup-snapshot/evidence`}
        </pre>
      </section>
    </div>
  );
}

