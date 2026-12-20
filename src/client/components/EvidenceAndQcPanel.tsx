import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  Download,
  FileText,
  Image as ImageIcon,
  Lock,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import {
  InlineAlert,
  SectionCard,
  StatusBadge,
  TechnicalDetails,
} from '../ui/components';
import {
  formatEvidenceStatus,
  formatRequirementTypeLabel,
  formatRoleLabel,
  formatStageLabel,
  getEvidenceTone,
} from '../ui/labels';
import type {
  DemoAccountSummary,
  EvidenceRecord,
  JobDetailResponse,
  JobRequirementSnapshot,
  JobTab,
  PublicUser,
  QcTaskCheck,
} from '../../shared/types';

function ProtectedEvidenceImage({
  evidenceId,
  alt,
  reloadKey,
}: {
  evidenceId: string;
  alt: string;
  reloadKey: string;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let localUrl: string | null = null;
    setLoading(true);
    setErrMsg(null);

    api
      .fetchEvidenceFileBlob(evidenceId)
      .then(({ blob }) => {
        if (!active) return;
        localUrl = URL.createObjectURL(blob);
        setObjectUrl(localUrl);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setObjectUrl(null);
        setErrMsg(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : 'Unable to load private evidence file',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
  }, [evidenceId, reloadKey]);

  if (loading) {
    return (
      <div className="h-36 w-full rounded-lg bg-[#F1F5F9] border border-[#DCE4EE] flex items-center justify-center text-[13px] text-[#334155]">
        Verifying SHA-256 checksum &amp; loading preview...
      </div>
    );
  }

  if (errMsg || !objectUrl) {
    return (
      <InlineAlert tone="error">{errMsg ?? 'Evidence file preview unavailable.'}</InlineAlert>
    );
  }

  return (
    <div className="rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] p-3 flex justify-center">
      <img
        src={objectUrl}
        alt={alt}
        className="max-h-56 w-auto object-contain rounded border border-[#DCE4EE] bg-white"
      />
    </div>
  );
}

export type JobUpdateCompletedAction =
  | 'DIAGNOSIS_SAVED'
  | 'ESTIMATE_SAVED'
  | 'ESTIMATE_APPROVED'
  | 'ESTIMATE_DECLINED'
  | 'TECHNICIAN_ASSIGNED'
  | 'PARTS_ALLOCATED'
  | 'REPAIR_STARTED'
  | 'TASK_COMPLETED'
  | 'WORK_LOG_ADDED'
  | 'EVIDENCE_ACCEPTED'
  | 'EVIDENCE_REJECTED'
  | 'QC_SUBMITTED'
  | 'QC_APPROVED'
  | 'QC_REJECTED'
  | 'INVOICE_GENERATED'
  | 'PAYMENT_RECORDED'
  | 'VEHICLE_RELEASED'
  | 'FEEDBACK_RECORDED'
  | 'JOB_CANCELLED'
  | 'INDEX_RETRIED'
  | 'REPEAT_CONFIRMED';

export interface JobUpdateMeta {
  tone?: 'success' | 'warning' | 'error';
  completedAction?: JobUpdateCompletedAction;
  subtitle?: string;
}

interface RequirementUploadState {
  file: File | Blob;
  filename: string;
  byteSize: number;
  syntheticFixture: boolean;
  localPreviewUrl: string | null;
  phase: 'uploading' | 'analyzing' | 'accepted' | 'rejected' | 'error';
  progressPct: number;
  errorCode?: string;
  errorMessage?: string;
}

interface EvidenceAndQcPanelProps {
  detail: JobDetailResponse;
  user: PublicUser;
  demoMode: boolean;
  demoAccounts?: DemoAccountSummary[];
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  onOpenBillingTab?: () => void;
  onOpenRepairsTab?: () => void;
  onStartRepair?: () => Promise<void>;
  onCompleteTask?: (taskId: string, actualWork: string) => Promise<void>;
  onJobUpdated: (updated: JobDetailResponse, noticeMsg: string, meta?: JobUpdateMeta) => void;
}

export function EvidenceAndQcPanel({
  detail,
  user,
  demoMode,
  demoAccounts = [],
  switchingRole = false,
  onSwitchDemoRole,
  onOpenBillingTab,
  onOpenRepairsTab,
  onStartRepair,
  onCompleteTask,
  onJobUpdated,
}: EvidenceAndQcPanelProps) {
  const { job, tasks, requirements, evidence, qcReviews, evidenceProgress, reservations } = detail;
  const [selectedTaskId, setSelectedTaskId] = useState<string>(tasks[0]?.id ?? '');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [reqErrors, setReqErrors] = useState<Record<string, string>>({});
  const [inlineWorkNotes, setInlineWorkNotes] = useState<Record<string, string>>({});
  const [dragOverReqId, setDragOverReqId] = useState<string | null>(null);
  const [uploadStates, setUploadStates] = useState<Record<string, RequirementUploadState>>({});
  const previewUrlsRef = useRef<Record<string, string>>({});
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // QC review form
  const [physicalConfirmed, setPhysicalConfirmed] = useState(false);
  const [qcNotes, setQcNotes] = useState('');
  const [beforeAfterFindings, setBeforeAfterFindings] = useState('');
  const [taskCheckMap, setTaskCheckMap] = useState<
    Record<string, { passed: boolean; beforeFinding: string; afterFinding: string; notes: string }>
  >({});

  useEffect(() => {
    const urlMap = previewUrlsRef.current;
    return () => {
      for (const u of Object.values(urlMap)) {
        URL.revokeObjectURL(u);
      }
    };
  }, []);

  useEffect(() => {
    if (tasks.length > 0 && !tasks.some((t) => t.id === selectedTaskId)) {
      setSelectedTaskId(tasks[0].id);
    }
    setTaskCheckMap((prev) => {
      const next = { ...prev };
      for (const t of tasks) {
        if (!next[t.id]) {
          next[t.id] = { passed: true, beforeFinding: '', afterFinding: '', notes: '' };
        }
      }
      return next;
    });
  }, [tasks, selectedTaskId]);

  const activeTask = tasks.find((t) => t.id === selectedTaskId) ?? tasks[0] ?? null;

  const canModifyEvidence = !['BILLED', 'PAID', 'DELIVERED', 'CLOSED', 'CANCELLED'].includes(
    job.stage,
  );
  const canSubmitForQc =
    ['IN_REPAIR', 'QC_REWORK'].includes(job.stage) &&
    ((user.role === 'TECHNICIAN' && job.assignedTechnicianId === user.id) ||
      user.role === 'MANAGER');
  const isAssignedTech = user.id === job.assignedTechnicianId;
  const canStartOrCompleteHere =
    (user.role === 'TECHNICIAN' && isAssignedTech) || user.role === 'MANAGER';
  const canReviewQc = user.role === 'QC' && !isAssignedTech;

  const progressPct =
    evidenceProgress.totalNonQcRequired > 0
      ? Math.round(
          (evidenceProgress.passedNonQc / evidenceProgress.totalNonQcRequired) * 100,
        )
      : 0;

  function setReqPreviewUrl(reqId: string, file: File | Blob): string | null {
    const prevUrl = previewUrlsRef.current[reqId];
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
      delete previewUrlsRef.current[reqId];
    }
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(file);
      previewUrlsRef.current[reqId] = url;
      return url;
    }
    return null;
  }

  async function handleFileUpload(
    reqItem: JobRequirementSnapshot,
    file: File | Blob,
    options?: { filename?: string; syntheticFixture?: boolean },
  ) {
    const filename =
      options?.filename ?? (file instanceof File ? file.name : `evidence-${reqItem.type.toLowerCase()}.png`);
    const syntheticFixture = Boolean(options?.syntheticFixture);
    const localPreviewUrl = setReqPreviewUrl(reqItem.id, file);

    setBusyKey(`upload-${reqItem.id}`);
    setPanelError(null);
    setUploadStates((prev) => ({
      ...prev,
      [reqItem.id]: {
        file,
        filename,
        byteSize: file.size,
        syntheticFixture,
        localPreviewUrl,
        phase: 'uploading',
        progressPct: 10,
      },
    }));

    try {
      const res = await api.uploadRequirementEvidenceFile(job.id, reqItem.id, file, {
        expectedRevision: job.revision,
        syntheticFixture,
        filename,
        onUploadProgress: (pct) => {
          setUploadStates((prev) => {
            const cur = prev[reqItem.id];
            if (!cur) return prev;
            return {
              ...prev,
              [reqItem.id]: {
                ...cur,
                phase: pct >= 100 ? 'analyzing' : 'uploading',
                progressPct: pct,
              },
            };
          });
        },
      });

      const passed = res.evidence.validationStatus === 'PASSED';
      setUploadStates((prev) => {
        const cur = prev[reqItem.id];
        if (!cur) return prev;
        return {
          ...prev,
          [reqItem.id]: {
            ...cur,
            phase: passed ? 'accepted' : 'rejected',
            progressPct: 100,
            errorCode: passed ? undefined : res.evidence.validationStatus,
            errorMessage: passed ? undefined : res.evidence.reason,
          },
        };
      });

      const typeLabel = formatRequirementTypeLabel(reqItem.type);
      if (passed) {
        onJobUpdated(
          res.jobDetail,
          `${typeLabel} accepted (v${res.evidence.version})`,
          {
            tone: 'success',
            completedAction: 'EVIDENCE_ACCEPTED',
            subtitle: res.evidence.reason,
          },
        );
      } else {
        onJobUpdated(
          res.jobDetail,
          `${typeLabel} rejected (v${res.evidence.version})`,
          {
            tone: 'error',
            completedAction: 'EVIDENCE_REJECTED',
            subtitle: res.evidence.reason,
          },
        );
      }
    } catch (err) {
      const errCode = err instanceof ApiError ? err.code : 'UPLOAD_FAILED';
      const errMsg = err instanceof ApiError ? err.message : 'Upload failed';
      setUploadStates((prev) => {
        const cur = prev[reqItem.id];
        if (!cur) return prev;
        return {
          ...prev,
          [reqItem.id]: {
            ...cur,
            phase: 'error',
            progressPct: 100,
            errorCode: errCode,
            errorMessage: errMsg,
          },
        };
      });
      setPanelError(`${errCode}: ${errMsg}`);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDownloadFixture(reqItem: JobRequirementSnapshot, variant: string) {
    setBusyKey(`dl-${reqItem.id}-${variant}`);
    setPanelError(null);
    try {
      const { blob, filename } = await api.fetchSyntheticFixtureBlob(job.id, reqItem.id, variant);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? `synthetic-${reqItem.type.toLowerCase()}-${variant}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setPanelError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to generate fixture',
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUploadFixtureVariant(reqItem: JobRequirementSnapshot, variant: string) {
    setBusyKey(`fix-${reqItem.id}-${variant}`);
    setPanelError(null);
    try {
      const { blob, filename } = await api.fetchSyntheticFixtureBlob(job.id, reqItem.id, variant);
      const resolvedName =
        filename ?? `synthetic-${reqItem.type.toLowerCase()}-${variant}.png`;
      await handleFileUpload(reqItem, blob, {
        filename: resolvedName,
        syntheticFixture: true,
      });
    } catch (err) {
      setPanelError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Fixture generation failed',
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleVerifyNonFile(reqItem: JobRequirementSnapshot) {
    setBusyKey(`verify-${reqItem.id}`);
    setPanelError(null);
    setReqErrors((prev) => {
      const next = { ...prev };
      delete next[reqItem.id];
      return next;
    });
    try {
      const res = await api.verifyNonFileRequirement(job.id, reqItem.id, {
        expectedRevision: job.revision,
      });
      const passed = res.evidence.validationStatus === 'PASSED';
      onJobUpdated(
        res.jobDetail,
        passed
          ? `${formatRequirementTypeLabel(reqItem.type)} verified`
          : `${formatRequirementTypeLabel(reqItem.type)} check failed`,
        {
          tone: passed ? 'success' : 'error',
          completedAction: passed ? 'EVIDENCE_ACCEPTED' : 'EVIDENCE_REJECTED',
          subtitle: res.evidence.reason,
        },
      );
    } catch (err) {
      const msg =
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Verification action failed';
      setReqErrors((prev) => ({ ...prev, [reqItem.id]: msg }));
      setPanelError(msg);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleInlineStartRepair(reqId?: string) {
    if (!onStartRepair) return;
    setBusyKey(reqId ? `start-${reqId}` : 'start-top');
    setPanelError(null);
    if (reqId) {
      setReqErrors((prev) => {
        const next = { ...prev };
        delete next[reqId];
        return next;
      });
    }
    try {
      await onStartRepair();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Unable to start repair';
      if (reqId) setReqErrors((prev) => ({ ...prev, [reqId]: msg }));
      setPanelError(msg);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleInlineCompleteTask(reqItem: JobRequirementSnapshot) {
    if (!onCompleteTask) return;
    const workText = (inlineWorkNotes[reqItem.taskId] ?? '').trim();
    if (!workText) {
      setReqErrors((prev) => ({
        ...prev,
        [reqItem.id]:
          'Enter a brief summary of the actual repair work performed before completing & confirming this task.',
      }));
      return;
    }
    setBusyKey(`complete-${reqItem.id}`);
    setPanelError(null);
    setReqErrors((prev) => {
      const next = { ...prev };
      delete next[reqItem.id];
      return next;
    });
    try {
      await onCompleteTask(reqItem.taskId, workText);
      setInlineWorkNotes((prev) => ({ ...prev, [reqItem.taskId]: '' }));
    } catch (err) {
      const msg =
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Unable to complete task';
      setReqErrors((prev) => ({ ...prev, [reqItem.id]: msg }));
      setPanelError(msg);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSubmitForQc() {
    setBusyKey('submit-qc');
    setPanelError(null);
    try {
      const updated = await api.submitForQc(job.id, { expectedRevision: job.revision });
      onJobUpdated(
        updated,
        `Job ${updated.job.displayNumber} submitted for independent QC review.`,
        {
          tone: 'success',
          completedAction: 'QC_SUBMITTED',
          subtitle: 'Verified evidence snapshot and completed tasks are locked for independent QC.',
        },
      );
    } catch (err) {
      setPanelError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'QC submission blocked',
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleQcDecision(decision: 'APPROVED' | 'REJECTED') {
    setBusyKey(`qc-${decision}`);
    setPanelError(null);
    try {
      const builtTaskChecks: QcTaskCheck[] = tasks.map((t) => {
        const entry = taskCheckMap[t.id];
        const passed = decision === 'APPROVED' ? true : entry ? entry.passed : false;
        return {
          taskId: t.id,
          repairType: t.repairType,
          passed,
          ...(entry?.beforeFinding.trim() ? { beforeFinding: entry.beforeFinding.trim() } : {}),
          ...(entry?.afterFinding.trim() ? { afterFinding: entry.afterFinding.trim() } : {}),
          ...(entry?.notes.trim() ? { notes: entry.notes.trim() } : {}),
        };
      });
      const updated = await api.submitQcReview(job.id, {
        expectedRevision: job.revision,
        decision,
        physicalInspectionConfirmed: physicalConfirmed,
        notes: qcNotes.trim(),
        taskChecks: builtTaskChecks,
        beforeAfterFindings: beforeAfterFindings.trim() || undefined,
      });
      setQcNotes('');
      setBeforeAfterFindings('');
      setPhysicalConfirmed(false);
      onJobUpdated(
        updated,
        decision === 'APPROVED'
          ? `QC approved for ${updated.job.displayNumber} (Estimate v${updated.job.approval?.estimateVersion}).`
          : `QC rejected ${updated.job.displayNumber} and returned job for rework.`,
        {
          tone: decision === 'APPROVED' ? 'success' : 'warning',
          completedAction: decision === 'APPROVED' ? 'QC_APPROVED' : 'QC_REJECTED',
          subtitle:
            decision === 'APPROVED'
              ? 'Independent quality inspection passed. Proceed to invoice generation.'
              : 'Rework instructions recorded. Address rejected items and resubmit for QC.',
        },
      );
    } catch (err) {
      setPanelError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'QC review failed');
    } finally {
      setBusyKey(null);
    }
  }

  function renderEvidenceValidationReadout(
    ev: EvidenceRecord,
    options?: {
      canReupload?: boolean;
      onRetryUpload?: () => void;
      onChooseAnother?: () => void;
      hasRetryFile?: boolean;
    },
  ) {
    const isAccepted = ev.validationStatus === 'PASSED';
    const isRejected =
      ev.validationStatus === 'FAILED' || ev.validationStatus === 'REVIEW_REQUIRED';

    return (
      <div
        data-testid={`evidence-readout-${ev.requirementId}`}
        className={`mt-3 p-4 rounded-xl border space-y-3 text-[13px] ${
          isAccepted
            ? 'bg-emerald-50/70 border-emerald-200'
            : isRejected
              ? 'bg-red-50/70 border-red-200'
              : 'bg-[#F8FAFC] border-[#DCE4EE]'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            {isAccepted ? (
              <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <XCircle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-[14px] font-semibold ${
                    isAccepted ? 'text-[#14532D]' : 'text-[#991B1B]'
                  }`}
                >
                  {isAccepted ? 'Evidence accepted' : 'Evidence rejected'}
                </span>
                <StatusBadge
                  label={`${formatEvidenceStatus(ev.validationStatus)} · Attempt v${ev.version}`}
                  tone={getEvidenceTone(ev.validationStatus)}
                />
                {ev.syntheticFixture && (
                  <span className="text-[11px] font-medium text-[#B45309] bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                    Synthetic Demo Fixture
                  </span>
                )}
              </div>
              <p className="text-[#0F172A] font-medium">{ev.reason}</p>
            </div>
          </div>
          <span className="text-[12px] text-[#334155]">
            {new Date(ev.uploadedAt).toLocaleString()} · {formatRoleLabel(ev.uploadedByRole)}
          </span>
        </div>

        {/* Human-readable Photo Quality Metrics */}
        {ev.metrics && (
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-white border border-[#DCE4EE]">
            <div>
              <dt className="text-[12px] text-[#334155]">Resolution</dt>
              <dd className="font-mono font-semibold text-[#0F172A] tabular-nums mt-0.5">
                {ev.metrics.width} × {ev.metrics.height} px
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#334155]">Lighting Brightness</dt>
              <dd className="font-mono font-semibold text-[#0F172A] tabular-nums mt-0.5">
                {ev.metrics.meanBrightness} <span className="font-normal text-[#334155]">(35–220)</span>
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#334155]">Sharpness (Laplacian)</dt>
              <dd className="font-mono font-semibold text-[#0F172A] tabular-nums mt-0.5">
                {ev.metrics.laplacianVariance} <span className="font-normal text-[#334155]">(&ge; 80)</span>
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#334155]">File Size &amp; Type</dt>
              <dd className="font-mono text-[#334155] tabular-nums mt-0.5">
                {(ev.byteSize / 1024).toFixed(1)} KB · {ev.detectedMime ?? '—'}
              </dd>
            </div>
          </dl>
        )}

        {/* Human-readable Part Code Decode */}
        {ev.requirementType === 'PART_CODE' && (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-white border border-[#DCE4EE]">
            <div>
              <dt className="text-[12px] text-[#334155]">Decoded Part Identifier (ZXing)</dt>
              <dd className="font-mono font-semibold text-[#0F172A] mt-0.5">
                {ev.decodedValue ?? 'No readable QR/barcode detected'}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#334155]">Issued Inventory Match</dt>
              <dd className="font-mono text-[#0F172A] mt-0.5">
                {ev.matchedSkus.length > 0 ? ev.matchedSkus.join(', ') : 'No issued SKU matched'}
              </dd>
            </div>
          </dl>
        )}

        {/* Human-readable OCR Readout */}
        {ev.requirementType === 'REPORT_OCR' && (
          <div className="p-3 rounded-lg bg-white border border-[#DCE4EE] space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#334155]">OCR Extraction Confidence (Tesseract.js)</span>
              <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                {ev.confidence !== null ? `${ev.confidence}%` : '—'} (minimum 70%)
              </span>
            </div>
            <pre className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] text-[12px] font-mono text-[#0F172A] whitespace-pre-wrap max-h-40 overflow-y-auto">
              {ev.extractedText || '(No readable text extracted)'}
            </pre>
          </div>
        )}

        {/* Real Stored File Preview (Only when stored) */}
        {ev.storedFilename && (
          <ProtectedEvidenceImage
            evidenceId={ev.id}
            alt={`${formatRequirementTypeLabel(ev.requirementType)} v${ev.version}`}
            reloadKey={`${ev.id}-${job.revision}`}
          />
        )}

        {isRejected && options?.canReupload && (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {options.hasRetryFile && options.onRetryUpload && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={options.onRetryUpload}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium text-[#B91C1C] bg-white hover:bg-red-100 border border-red-300 rounded-lg disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry Verification</span>
              </button>
            )}
            {options.onChooseAnother && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={options.onChooseAnother}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Re-upload Replacement File</span>
              </button>
            )}
          </div>
        )}

        {ev.sha256 && (
          <TechnicalDetails summary="Evidence integrity checksum (SHA-256)">
            <div className="font-mono text-[12px] text-[#334155] break-all">
              SHA-256: {ev.sha256}
            </div>
          </TechnicalDetails>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Progress & Integrity Summary Card */}
      <SectionCard
        title={`Digital Repair Proof & Verification (Estimate v${job.approval?.estimateVersion ?? '—'})`}
        subtitle="Documentation completeness check — photos, decoded SKUs, OCR reports, and stock issuance. Independent QC attestation is always required."
        headerRight={
          <StatusBadge
            label={`QC: ${formatEvidenceStatus(evidenceProgress.qcSupervisorStatus)}`}
            tone={getEvidenceTone(evidenceProgress.qcSupervisorStatus)}
          />
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-medium text-[#0F172A]">
                Mandatory Task Evidence Progress
              </span>
              <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
                {evidenceProgress.passedNonQc} / {evidenceProgress.totalNonQcRequired} verified (
                {progressPct}%)
              </span>
            </div>
            <div
              className="w-full h-2.5 bg-[#F1F5F9] rounded-full overflow-hidden border border-[#DCE4EE]"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`h-full transition-all ${
                  progressPct === 100 ? 'bg-[#15803D]' : 'bg-[#155EEF]'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {!evidenceProgress.integrityOk && (
            <InlineAlert tone="error" title="Stored Evidence Integrity Failure">
              One or more stored evidence files failed live SHA-256 checksum verification or are
              missing. Re-upload the affected file before submitting to QC or release.
            </InlineAlert>
          )}

          {panelError && <InlineAlert tone="error">{panelError}</InlineAlert>}

          {evidenceProgress.blockers.length > 0 && (
            <InlineAlert
              tone="warning"
              title={`Pending Verification Items (${evidenceProgress.blockers.length})`}
            >
              <ul className="list-disc pl-5 space-y-1 mt-1">
                {evidenceProgress.blockers.map((b, idx) => (
                  <li key={`${b.code}-${idx}`}>{b.message}</li>
                ))}
              </ul>
            </InlineAlert>
          )}

          {job.stage === 'PARTS_READY' && (
            <InlineAlert tone="warning" title="Repair Has Not Started Yet (Parts Ready)">
              <div className="space-y-2.5 mt-1">
                <p>
                  Parts clearance is complete for {job.displayNumber}, so the next step is to{' '}
                  <strong>Start Repair Work</strong>, mark each approved task completed with work
                  notes, and then submit for independent QC.
                </p>
                {canStartOrCompleteHere && onStartRepair ? (
                  <button
                    type="button"
                    data-testid="evidence-start-repair-btn"
                    disabled={busyKey !== null}
                    onClick={() => void handleInlineStartRepair()}
                    className="px-4 min-h-[40px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    {busyKey === 'start-top' ? 'Starting Repair...' : 'Start Repair Work Now'}
                  </button>
                ) : (
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={['TECHNICIAN', 'MANAGER']}
                    branchId={job.branchId}
                    preferredUserId={job.assignedTechnicianId}
                    targetJobTab="evidence"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                  />
                )}
              </div>
            </InlineAlert>
          )}

          {['IN_REPAIR', 'QC_REWORK'].includes(job.stage) && (
            <div id="section-qc-submit" className="flex flex-wrap items-center justify-between gap-3 pt-1 scroll-mt-20">
              {canSubmitForQc ? (
                <button
                  type="button"
                  data-testid="submit-for-qc-btn"
                  disabled={!evidenceProgress.readyForQcSubmission || busyKey !== null}
                  onClick={() => void handleSubmitForQc()}
                  className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {busyKey === 'submit-qc'
                    ? 'Submitting for QC...'
                    : 'Submit Completed Work & Proof for QC'}
                </button>
              ) : (
                <div className="space-y-2">
                  <span className="text-[13px] text-[#334155] block">
                    Assigned technician or Workshop Manager submits for QC once all tasks and
                    mandatory proofs pass.
                  </span>
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={['TECHNICIAN', 'MANAGER']}
                    branchId={job.branchId}
                    preferredUserId={job.assignedTechnicianId}
                    targetJobTab="evidence"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                  />
                </div>
              )}
              <span className="text-[12px] text-[#334155]">
                {evidenceProgress.readyForQcSubmission
                  ? 'All mandatory proof items verified and SHA-256 intact'
                  : `Blocked: ${evidenceProgress.blockers[0]?.message ?? 'Resolve pending proof items above before submitting to QC'}`}
              </span>
            </div>
          )}
        </div>
      </SectionCard>

      {/* Split Task Selector & Selected Task Evidence Workstation */}
      {tasks.length === 0 ? (
        <SectionCard>
          <div className="py-10 text-center text-[14px] text-[#334155]">
            Mandatory evidence checklists are generated automatically once the customer approves an
            estimate.
          </div>
        </SectionCard>
      ) : (
        <div id="section-evidence-workstation" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start scroll-mt-20">
          {/* Left Column: Approved Repair Tasks & Requirement Status */}
          <div className="lg:col-span-5 space-y-3">
            {tasks.map((task) => {
              const taskReqs = requirements.filter((r) => r.taskId === task.id);
              const nonQcReqs = taskReqs.filter((r) => r.type !== 'QC_SUPERVISOR');
              const passedCount = nonQcReqs.filter((r) => r.validationStatus === 'PASSED').length;
              const isSelected = activeTask?.id === task.id;

              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => setSelectedTaskId(task.id)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors space-y-3 ${
                    isSelected
                      ? 'bg-[#EAF1FF]/70 border-[#155EEF] shadow-[0_1px_2px_rgba(21,94,239,0.08)]'
                      : 'bg-white border-[#DCE4EE] hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-[#0F172A]">
                        {task.description}
                      </div>
                      <div className="font-mono text-[12px] text-[#334155] mt-0.5">
                        {task.repairType} · tpl v{task.templateVersion}
                      </div>
                    </div>
                    <StatusBadge
                      label={`${passedCount}/${nonQcReqs.length} Verified`}
                      tone={passedCount === nonQcReqs.length ? 'success' : 'warning'}
                    />
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-[#DCE4EE]/80">
                    {taskReqs.map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between gap-2 text-[12px]"
                      >
                        <span className="text-[#334155] truncate">
                          {formatRequirementTypeLabel(r.type)}
                        </span>
                        <span
                          className={`font-medium shrink-0 ${
                            r.validationStatus === 'PASSED'
                              ? 'text-[#15803D]'
                              : r.validationStatus === 'FAILED'
                                ? 'text-[#B91C1C]'
                                : 'text-[#B45309]'
                          }`}
                        >
                          {formatEvidenceStatus(r.validationStatus)}
                        </span>
                      </div>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Column: Selected Task Verification & Upload Detail */}
          <div className="lg:col-span-7 space-y-4">
            {activeTask && (
              <SectionCard
                title={activeTask.description}
                subtitle={`${activeTask.repairType} · Template v${activeTask.templateVersion}${
                  activeTask.requiredParts.length > 0
                    ? ` · Approved parts: ${activeTask.requiredParts.map((p) => `${p.sku} ×${p.qty}`).join(', ')}`
                    : ' · No replacement parts'
                }`}
                headerRight={
                  <StatusBadge
                    label={activeTask.status === 'COMPLETED' ? 'Task Completed' : 'Task Pending'}
                    tone={activeTask.status === 'COMPLETED' ? 'success' : 'warning'}
                  />
                }
              >
                <div className="space-y-5">
                  {requirements
                    .filter((r) => r.taskId === activeTask.id)
                    .map((reqItem) => {
                      const attempts = evidence.filter((e) => e.requirementId === reqItem.id);
                      const activeEv =
                        attempts.find((e) => e.id === reqItem.activeEvidenceId) ??
                        attempts[0] ??
                        null;
                      const roleAllowed = reqItem.allowedRoles.includes(user.role);
                      const isFileType = ['IMAGE_QUALITY', 'PART_CODE', 'REPORT_OCR'].includes(
                        reqItem.type,
                      );
                      const canUploadThis =
                        canModifyEvidence &&
                        reqItem.type !== 'QC_SUPERVISOR' &&
                        roleAllowed &&
                        (user.role !== 'TECHNICIAN' || isAssignedTech);

                      const TypeIcon =
                        reqItem.type === 'IMAGE_QUALITY'
                          ? ImageIcon
                          : reqItem.type === 'PART_CODE'
                            ? QrCode
                            : reqItem.type === 'REPORT_OCR'
                              ? FileText
                              : CheckCircle2;

                      const issuedSkusForTask = Array.from(
                        new Set(
                          reservations
                            .filter(
                              (r) =>
                                r.jobId === job.id &&
                                r.taskId === activeTask.id &&
                                r.state === 'ISSUED',
                            )
                            .map((r) => r.sku),
                        ),
                      );
                      const fixtureDisplaySku =
                        issuedSkusForTask.join(', ') ||
                        activeTask.requiredPartSku.join(', ') ||
                        'DEMO-FILTER-I20-A';

                      const fixtureVariants: Array<{
                        id: string;
                        label: string;
                        expectedOutcome: 'PASS' | 'REJECT';
                      }> =
                        reqItem.type === 'IMAGE_QUALITY'
                          ? [
                              { id: 'valid', label: 'Usable Photo (Valid PNG)', expectedOutcome: 'PASS' },
                              { id: 'blurry', label: 'Blurry Photo (Reject: Blur)', expectedOutcome: 'REJECT' },
                              { id: 'dark', label: 'Dark Photo (Reject: Brightness)', expectedOutcome: 'REJECT' },
                              { id: 'undersized', label: 'Undersized Photo (Reject: Size)', expectedOutcome: 'REJECT' },
                            ]
                          : reqItem.type === 'PART_CODE'
                            ? [
                                { id: 'valid', label: `Correct Barcode (${fixtureDisplaySku})`, expectedOutcome: 'PASS' },
                                { id: 'wrong-sku', label: 'Wrong SKU Barcode (Reject)', expectedOutcome: 'REJECT' },
                                { id: 'unreadable', label: 'Unreadable Barcode (Reject)', expectedOutcome: 'REJECT' },
                              ]
                            : reqItem.type === 'REPORT_OCR'
                              ? [
                                  { id: 'valid', label: `Valid PASS Report (${job.displayNumber})`, expectedOutcome: 'PASS' },
                                  { id: 'wrong-job', label: 'Wrong Job ID Report (Reject)', expectedOutcome: 'REJECT' },
                                  { id: 'wrong-task', label: 'Wrong Repair Type Report (Reject)', expectedOutcome: 'REJECT' },
                                  { id: 'fail-result', label: 'FAIL Result Report (Reject)', expectedOutcome: 'REJECT' },
                                  { id: 'low-contrast', label: 'Low-Contrast OCR (Review)', expectedOutcome: 'REJECT' },
                                ]
                              : [];

                      const uploadState = uploadStates[reqItem.id];
                      const isProcessingUpload =
                        uploadState?.phase === 'uploading' || uploadState?.phase === 'analyzing';

                      return (
                        <div
                          key={reqItem.id}
                          data-testid={`requirement-card-${reqItem.id}`}
                          className="p-4 rounded-xl border border-[#DCE4EE] space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-start gap-2.5">
                              <TypeIcon
                                className="w-4 h-4 text-[#155EEF] shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                              <div>
                                <div className="text-[14px] font-semibold text-[#0F172A]">
                                  {reqItem.label}
                                </div>
                                <div className="text-[12px] text-[#334155] mt-0.5">
                                  {formatRequirementTypeLabel(reqItem.type)} · Permitted:{' '}
                                  {reqItem.allowedRoles.map(formatRoleLabel).join(', ')} ·{' '}
                                  {attempts.length} attempt(s)
                                </div>
                                {reqItem.isAdditionalPolicy && (
                                  <div className="text-[11px] font-medium text-[#155EEF] mt-0.5">
                                    {reqItem.policySourceLabel ?? 'Additional Workshop Policy'}
                                  </div>
                                )}
                              </div>
                            </div>
                            <StatusBadge
                              label={formatEvidenceStatus(reqItem.validationStatus)}
                              tone={getEvidenceTone(reqItem.validationStatus)}
                            />
                          </div>

                          {/* Selected Image Preview & Live Upload/Verification Progress */}
                          {uploadState &&
                            (isProcessingUpload || uploadState.phase === 'error') && (
                              <div
                                data-testid={`upload-progress-${reqItem.id}`}
                                className={`p-3.5 rounded-xl border space-y-3 text-[13px] ${
                                  uploadState.phase === 'error'
                                    ? 'bg-red-50/80 border-red-200'
                                    : 'bg-[#F8FAFC] border-[#DCE4EE]'
                                }`}
                              >
                                <div className="flex items-start gap-3">
                                  {uploadState.localPreviewUrl && (
                                    <img
                                      src={uploadState.localPreviewUrl}
                                      alt={`Selected file preview: ${uploadState.filename}`}
                                      className="w-20 h-20 object-cover rounded-lg border border-[#DCE4EE] bg-white shrink-0"
                                    />
                                  )}
                                  <div className="flex-1 min-w-0 space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-mono font-medium text-[#0F172A] truncate">
                                        {uploadState.filename}
                                      </span>
                                      <span className="font-mono text-[12px] text-[#334155]">
                                        {(uploadState.byteSize / 1024).toFixed(1)} KB
                                      </span>
                                    </div>

                                    {isProcessingUpload && (
                                      <>
                                        <div className="text-[12px] font-medium text-[#155EEF]">
                                          {uploadState.phase === 'uploading'
                                            ? `Uploading file (${uploadState.progressPct}%)...`
                                            : reqItem.type === 'IMAGE_QUALITY'
                                              ? 'Analyzing image quality with Jimp (resolution, brightness, blur)...'
                                              : reqItem.type === 'PART_CODE'
                                                ? 'Decoding barcode / QR code with ZXing and checking issued SKU...'
                                                : 'Extracting report fields with Tesseract.js OCR...'}
                                        </div>
                                        <div
                                          className="w-full h-2 bg-slate-200 rounded-full overflow-hidden"
                                          role="progressbar"
                                          aria-valuenow={
                                            uploadState.phase === 'analyzing'
                                              ? 100
                                              : uploadState.progressPct
                                          }
                                          aria-valuemin={0}
                                          aria-valuemax={100}
                                        >
                                          <div
                                            className={`h-full transition-all ${
                                              uploadState.phase === 'analyzing'
                                                ? 'bg-[#155EEF] animate-pulse'
                                                : 'bg-[#155EEF]'
                                            }`}
                                            style={{
                                              width: `${
                                                uploadState.phase === 'analyzing'
                                                  ? 100
                                                  : Math.max(12, uploadState.progressPct)
                                              }%`,
                                            }}
                                          />
                                        </div>
                                      </>
                                    )}

                                    {uploadState.phase === 'error' && (
                                      <div className="space-y-2">
                                        <div className="flex items-start gap-2 text-[#991B1B]">
                                          <XCircle
                                            className="w-4 h-4 shrink-0 mt-0.5"
                                            aria-hidden="true"
                                          />
                                          <div>
                                            <div className="font-semibold">
                                              Evidence rejected ({uploadState.errorCode ?? 'ERROR'})
                                            </div>
                                            <div className="text-[12px] mt-0.5">
                                              {uploadState.errorMessage}
                                            </div>
                                          </div>
                                        </div>
                                        {canUploadThis && (
                                          <div className="flex flex-wrap items-center gap-2">
                                            <button
                                              type="button"
                                              disabled={busyKey !== null}
                                              onClick={() =>
                                                void handleFileUpload(reqItem, uploadState.file, {
                                                  filename: uploadState.filename,
                                                  syntheticFixture: uploadState.syntheticFixture,
                                                })
                                              }
                                              className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-[12px] font-medium text-[#B91C1C] bg-white hover:bg-red-100 border border-red-300 rounded-lg disabled:opacity-50"
                                            >
                                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                              <span>Retry Verification</span>
                                            </button>
                                            <button
                                              type="button"
                                              disabled={busyKey !== null}
                                              onClick={() => fileInputRefs.current[reqItem.id]?.click()}
                                              className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-[12px] font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg disabled:opacity-50"
                                            >
                                              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                                              <span>Upload Different File</span>
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}

                          {activeEv &&
                            renderEvidenceValidationReadout(activeEv, {
                              canReupload: canUploadThis,
                              hasRetryFile: Boolean(uploadState?.file),
                              onRetryUpload: uploadState?.file
                                ? () =>
                                    void handleFileUpload(reqItem, uploadState.file, {
                                      filename: uploadState.filename,
                                      syntheticFixture: uploadState.syntheticFixture,
                                    })
                                : undefined,
                              onChooseAnother: () => fileInputRefs.current[reqItem.id]?.click(),
                            })}

                          {attempts.length > 1 && (
                            <details className="text-[12px] text-[#334155]">
                              <summary className="cursor-pointer font-medium hover:text-[#0F172A] flex items-center gap-1 list-none">
                                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  Previous verification attempts ({attempts.length - 1})
                                </span>
                              </summary>
                              <div className="mt-2 space-y-1.5 pl-4 border-l border-[#DCE4EE]">
                                {attempts
                                  .filter((a) => a.id !== activeEv?.id)
                                  .map((oldEv) => (
                                    <div key={oldEv.id} className="font-mono text-[11px]">
                                      v{oldEv.version} · {oldEv.validationStatus} ·{' '}
                                      {new Date(oldEv.uploadedAt).toLocaleString()} — {oldEv.reason}
                                    </div>
                                  ))}
                              </div>
                            </details>
                          )}

                          {reqItem.type === 'QC_SUPERVISOR' ? (
                            <div className="text-[12px] text-[#334155] pt-1">
                              Completed automatically when an independent Quality Inspector records
                              approval below.
                            </div>
                          ) : !canModifyEvidence ? (
                            <div className="text-[12px] text-[#334155] pt-1">
                              Evidence locked at stage {formatStageLabel(job.stage)}.
                            </div>
                          ) : !canUploadThis ? (
                            <div className="pt-2 border-t border-[#DCE4EE] space-y-2 text-[13px] text-[#334155]">
                              <div>
                                Requires {reqItem.allowedRoles.map(formatRoleLabel).join(' or ')}
                                {reqItem.allowedRoles.includes('TECHNICIAN')
                                  ? ' (assigned technician)'
                                  : ''}{' '}
                                to submit or verify this item.
                              </div>
                              <ContextualRoleSwitchBar
                                demoMode={demoMode}
                                user={user}
                                demoAccounts={demoAccounts}
                                allowedRoles={reqItem.allowedRoles}
                                branchId={job.branchId}
                                preferredUserId={
                                  reqItem.allowedRoles.includes('TECHNICIAN')
                                    ? job.assignedTechnicianId
                                    : null
                                }
                                targetJobTab="evidence"
                                switchingRole={switchingRole}
                                onSwitchDemoRole={onSwitchDemoRole}
                              />
                            </div>
                          ) : isFileType ? (
                            <div className="pt-3 border-t border-[#DCE4EE] space-y-3">
                              <div
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  if (busyKey === null) setDragOverReqId(reqItem.id);
                                }}
                                onDragLeave={() => {
                                  if (dragOverReqId === reqItem.id) setDragOverReqId(null);
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  setDragOverReqId(null);
                                  if (busyKey !== null) return;
                                  const droppedFile = e.dataTransfer.files?.[0];
                                  if (droppedFile) void handleFileUpload(reqItem, droppedFile);
                                }}
                                className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
                                  dragOverReqId === reqItem.id
                                    ? 'border-[#155EEF] bg-[#EAF1FF]/70'
                                    : 'border-[#BFDBFE] bg-[#F8FAFC]'
                                }`}
                              >
                                <div className="flex flex-col items-center gap-2">
                                  <CloudUpload
                                    className="w-6 h-6 text-[#155EEF]"
                                    aria-hidden="true"
                                  />
                                  <div className="text-[14px] font-semibold text-[#0F172A]">
                                    Upload Repair Evidence
                                  </div>
                                  <p className="text-[12px] text-[#475569]">
                                    {reqItem.type === 'IMAGE_QUALITY'
                                      ? 'Photograph (PNG or JPEG, ≥ 640×480) — automatically checked with Jimp'
                                      : reqItem.type === 'PART_CODE'
                                        ? `Barcode or QR photo (PNG or JPEG) — decoded with ZXing against issued SKU (${fixtureDisplaySku})`
                                        : `Diagnostic report image (PNG or JPEG) — OCR checked with Tesseract.js against ${job.displayNumber} (${activeTask.repairType})`}
                                  </p>
                                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                                    <label className="inline-flex items-center gap-2 px-4 min-h-[40px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg cursor-pointer whitespace-nowrap">
                                      <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                                      <span>
                                        {busyKey === `upload-${reqItem.id}`
                                          ? 'Uploading & Analysing...'
                                          : activeEv
                                            ? 'Re-upload / Replace Image'
                                            : 'Choose File (PNG / JPEG)'}
                                      </span>
                                      <input
                                        ref={(el) => {
                                          fileInputRefs.current[reqItem.id] = el;
                                        }}
                                        type="file"
                                        accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                                        disabled={busyKey !== null}
                                        onChange={(e) => {
                                          const file = e.target.files?.[0];
                                          e.target.value = '';
                                          if (file) void handleFileUpload(reqItem, file);
                                        }}
                                        className="sr-only"
                                      />
                                    </label>

                                    {demoMode && fixtureVariants.length > 0 && (
                                      <button
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={() => void handleUploadFixtureVariant(reqItem, 'valid')}
                                        className="px-3.5 min-h-[40px] text-[13px] font-medium text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
                                      >
                                        {busyKey === `fix-${reqItem.id}-valid`
                                          ? 'Validating Sample...'
                                          : 'Test Valid Sample via Upload'}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {demoMode && fixtureVariants.length > 0 && (
                                <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] space-y-2 text-[12px]">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-[#0F172A]">
                                      Downloadable Synthetic Demo Fixtures
                                    </span>
                                    <span className="font-mono text-[11px] text-[#334155]">
                                      {reqItem.type === 'PART_CODE'
                                        ? `SKU: ${fixtureDisplaySku}`
                                        : reqItem.type === 'REPORT_OCR'
                                          ? `${job.displayNumber} · ${activeTask.repairType}`
                                          : job.displayNumber}
                                    </span>
                                  </div>
                                  <p className="text-[#475569]">
                                    Download any valid or invalid PNG sample below and drop or select it above to test real verification:
                                  </p>
                                  <div className="flex flex-wrap items-center gap-2">
                                    {fixtureVariants.map((fv) => (
                                      <button
                                        key={fv.id}
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={() => void handleDownloadFixture(reqItem, fv.id)}
                                        className={`inline-flex items-center gap-1.5 px-2.5 min-h-[34px] rounded-lg border bg-white hover:bg-slate-50 text-[12px] font-medium disabled:opacity-50 ${
                                          fv.expectedOutcome === 'PASS'
                                            ? 'border-emerald-300 text-[#15803D]'
                                            : 'border-[#DCE4EE] text-[#334155]'
                                        }`}
                                      >
                                        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                        <span>{fv.label}</span>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="pt-3 border-t border-[#DCE4EE] space-y-3">
                              {reqErrors[reqItem.id] && (
                                <InlineAlert tone="error">{reqErrors[reqItem.id]}</InlineAlert>
                              )}

                              {reqItem.type === 'TECHNICIAN_CONFIRMATION' &&
                              (activeTask.status !== 'COMPLETED' || !activeTask.actualWork.trim()) ? (
                                <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5 text-[13px]">
                                  {job.stage === 'PARTS_READY' ? (
                                    <>
                                      <div className="font-semibold text-[#92400E]">
                                        Step required before confirmation: Start Repair &amp; Complete Task
                                      </div>
                                      <p className="text-[#78350F]">
                                        <strong>{job.displayNumber}</strong> is still in{' '}
                                        <strong>Parts Ready</strong>. Start repair first, then mark{' '}
                                        <span className="font-mono">{activeTask.repairType}</span>{' '}
                                        completed with work notes to automatically record your technician
                                        confirmation.
                                      </p>
                                      <div className="flex flex-wrap items-center gap-2">
                                        {onStartRepair && canStartOrCompleteHere && (
                                          <button
                                            type="button"
                                            disabled={busyKey !== null}
                                            onClick={() => void handleInlineStartRepair(reqItem.id)}
                                            className="px-3.5 min-h-[38px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                                          >
                                            {busyKey === `start-${reqItem.id}`
                                              ? 'Starting Repair...'
                                              : 'Start Repair Work'}
                                          </button>
                                        )}
                                        {onOpenRepairsTab && (
                                          <button
                                            type="button"
                                            onClick={onOpenRepairsTab}
                                            className="px-3.5 min-h-[38px] text-[13px] font-medium text-[#0F172A] bg-white hover:bg-slate-50 border border-[#DCE4EE] rounded-lg whitespace-nowrap"
                                          >
                                            Open Parts &amp; Repairs →
                                          </button>
                                        )}
                                      </div>
                                    </>
                                  ) : ['IN_REPAIR', 'QC_REWORK'].includes(job.stage) ? (
                                    <>
                                      <div className="font-semibold text-[#92400E]">
                                        Complete task to record technician confirmation
                                      </div>
                                      <p className="text-[#78350F]">
                                        Enter actual work performed for{' '}
                                        <span className="font-mono">{activeTask.repairType}</span>. Saving
                                        marks the task <strong>Completed</strong> and automatically satisfies{' '}
                                        <strong>Technician Confirmation</strong> for the assigned technician.
                                      </p>
                                      {onCompleteTask ? (
                                        <div className="flex flex-col sm:flex-row gap-2">
                                          <input
                                            type="text"
                                            data-testid={`inline-complete-input-${activeTask.id}`}
                                            value={inlineWorkNotes[activeTask.id] ?? ''}
                                            onChange={(e) =>
                                              setInlineWorkNotes((prev) => ({
                                                ...prev,
                                                [activeTask.id]: e.target.value,
                                              }))
                                            }
                                            placeholder={`Describe completed work for ${activeTask.description}...`}
                                            className="flex-1 px-3 min-h-[38px] text-[13px] bg-white border border-amber-300 rounded-lg"
                                          />
                                          <button
                                            type="button"
                                            data-testid={`inline-complete-confirm-btn-${reqItem.id}`}
                                            disabled={
                                              busyKey !== null ||
                                              !(inlineWorkNotes[activeTask.id] ?? '').trim()
                                            }
                                            onClick={() => void handleInlineCompleteTask(reqItem)}
                                            className="px-3.5 min-h-[38px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                                          >
                                            {busyKey === `complete-${reqItem.id}`
                                              ? 'Completing...'
                                              : 'Complete Task & Confirm'}
                                          </button>
                                        </div>
                                      ) : (
                                        onOpenRepairsTab && (
                                          <button
                                            type="button"
                                            onClick={onOpenRepairsTab}
                                            className="px-3.5 min-h-[38px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap"
                                          >
                                            Complete Task in Parts &amp; Repairs →
                                          </button>
                                        )
                                      )}
                                    </>
                                  ) : (
                                    <div className="text-[#78350F]">
                                      Task <span className="font-mono">{activeTask.repairType}</span> is
                                      currently <strong>{activeTask.status}</strong> at stage{' '}
                                      <strong>{formatStageLabel(job.stage)}</strong>. Complete the preceding
                                      parts and repair steps first.
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  data-testid={`verify-nonfile-btn-${reqItem.id}`}
                                  disabled={busyKey !== null}
                                  onClick={() => void handleVerifyNonFile(reqItem)}
                                  className="px-4 min-h-[40px] text-[13px] font-medium text-[#0F172A] bg-[#F1F5F9] hover:bg-slate-200 border border-[#DCE4EE] disabled:opacity-50 rounded-lg whitespace-nowrap"
                                >
                                  {busyKey === `verify-${reqItem.id}`
                                    ? 'Checking...'
                                    : reqItem.type === 'MATERIAL_ISSUE'
                                      ? 'Re-verify Issued Inventory Records'
                                      : 'Record Assigned Technician Confirmation'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </SectionCard>
            )}
          </div>
        </div>
      )}

      {/* Independent QC Supervisor Review Section */}
      <div id="section-qc-review">
        <SectionCard
          title="Independent QC Supervisor Inspection & Decision"
          subtitle="Physical inspection attestation and independent sign-off required before billing"
          headerRight={
            <StatusBadge label={formatStageLabel(job.stage)} tone="neutral" />
          }
        >
        <div className="space-y-5">
          {job.stage === 'QC_PENDING' ? (
            isAssignedTech ? (
              <div className="space-y-3">
                <InlineAlert tone="error" title="Independent Reviewer Required">
                  You are the assigned technician for {job.displayNumber}. Self-approval is blocked —
                  sign in as an independent Quality Inspector to approve or reject.
                </InlineAlert>
                <ContextualRoleSwitchBar
                  demoMode={demoMode}
                  user={user}
                  demoAccounts={demoAccounts}
                  allowedRoles={['QC']}
                  branchId={job.branchId}
                  targetJobTab="evidence"
                  switchingRole={switchingRole}
                  onSwitchDemoRole={onSwitchDemoRole}
                  label="Switch to Quality Inspector:"
                />
              </div>
            ) : !canReviewQc ? (
              <div className="space-y-3">
                <InlineAlert tone="info">
                  Job is awaiting independent QC inspection. Switch to the Quality Inspector role to
                  complete the review.
                </InlineAlert>
                <ContextualRoleSwitchBar
                  demoMode={demoMode}
                  user={user}
                  demoAccounts={demoAccounts}
                  allowedRoles={['QC']}
                  branchId={job.branchId}
                  targetJobTab="evidence"
                  switchingRole={switchingRole}
                  onSwitchDemoRole={onSwitchDemoRole}
                  label="Switch to Quality Inspector:"
                />
              </div>
            ) : (
              <div className="space-y-4">
                <label className="flex items-start gap-3 p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] cursor-pointer text-[13px] text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={physicalConfirmed}
                    onChange={(e) => setPhysicalConfirmed(e.target.checked)}
                    className="mt-1"
                  />
                  <span>
                    I confirm physical inspection of the repaired vehicle and reviewed all
                    verified evidence records above (demo attestation; documentation verification
                    does not independently certify mechanical safety).
                  </span>
                </label>

                <div>
                  <label
                    htmlFor="qc-before-after-input"
                    className="block text-[13px] font-medium text-[#334155] mb-1.5"
                  >
                    Before / After Comparison Summary (Optional)
                  </label>
                  <input
                    id="qc-before-after-input"
                    type="text"
                    value={beforeAfterFindings}
                    onChange={(e) => setBeforeAfterFindings(e.target.value)}
                    placeholder="e.g. Cabin vent cooling restored from 24°C to 8°C; zero leaks on UV inspection"
                    className="w-full px-3.5 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg"
                  />
                </div>

                {tasks.length > 0 && (
                  <details className="rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] p-3.5">
                    <summary className="cursor-pointer text-[13px] font-medium text-[#0F172A] select-none">
                      Task-Specific QC Checks &amp; Before/After Findings ({tasks.length} task(s), optional)
                    </summary>
                    <div className="mt-3 space-y-2.5">
                      {tasks.map((t) => {
                        const tc = taskCheckMap[t.id] ?? {
                          passed: true,
                          beforeFinding: '',
                          afterFinding: '',
                          notes: '',
                        };
                        return (
                          <div
                            key={t.id}
                            className="p-3 rounded-lg bg-white border border-[#DCE4EE] space-y-2 text-[12px]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A]">
                                {t.description}{' '}
                                <span className="font-mono font-normal text-[#334155]">
                                  ({t.repairType})
                                </span>
                              </span>
                              <label className="inline-flex items-center gap-1.5 text-[#0F172A] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={tc.passed}
                                  onChange={(e) =>
                                    setTaskCheckMap((prev) => ({
                                      ...prev,
                                      [t.id]: { ...tc, passed: e.target.checked },
                                    }))
                                  }
                                />
                                <span>Task Passed Check</span>
                              </label>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={tc.beforeFinding}
                                onChange={(e) =>
                                  setTaskCheckMap((prev) => ({
                                    ...prev,
                                    [t.id]: { ...tc, beforeFinding: e.target.value },
                                  }))
                                }
                                placeholder="Before finding (optional)"
                                className="px-2.5 py-1.5 border border-[#DCE4EE] rounded"
                              />
                              <input
                                type="text"
                                value={tc.afterFinding}
                                onChange={(e) =>
                                  setTaskCheckMap((prev) => ({
                                    ...prev,
                                    [t.id]: { ...tc, afterFinding: e.target.value },
                                  }))
                                }
                                placeholder="After finding (optional)"
                                className="px-2.5 py-1.5 border border-[#DCE4EE] rounded"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}

                <div>
                  <label
                    htmlFor="qc-notes-textarea"
                    className="block text-[13px] font-medium text-[#334155] mb-1.5"
                  >
                    QC Inspection Notes / Rework Instructions{' '}
                    <span className="text-[#B91C1C]">*</span>
                  </label>
                  <textarea
                    id="qc-notes-textarea"
                    rows={3}
                    value={qcNotes}
                    onChange={(e) => setQcNotes(e.target.value)}
                    placeholder="Record physical inspection observations or specific rework instructions..."
                    className="w-full px-3.5 py-2.5 text-[14px] border border-[#DCE4EE] rounded-lg"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={
                        busyKey !== null ||
                        !physicalConfirmed ||
                        qcNotes.trim().length < 3 ||
                        !evidenceProgress.readyForQcApproval
                      }
                      onClick={() => void handleQcDecision('APPROVED')}
                      className="px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      {busyKey === 'qc-APPROVED' ? 'Recording QC Approval...' : 'Approve QC'}
                    </button>

                    <button
                      type="button"
                      disabled={busyKey !== null || qcNotes.trim().length < 3}
                      onClick={() => void handleQcDecision('REJECTED')}
                      className="px-4 min-h-[44px] text-[14px] font-medium text-[#B91C1C] bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      {busyKey === 'qc-REJECTED'
                        ? 'Returning to Rework...'
                        : 'Reject & Request Rework'}
                    </button>
                  </div>
                  {(!physicalConfirmed ||
                    qcNotes.trim().length < 3 ||
                    !evidenceProgress.readyForQcApproval) && (
                    <div className="text-[12px] text-[#475569]">
                      Required before approving QC:{' '}
                      {[
                        !evidenceProgress.readyForQcApproval
                          ? evidenceProgress.blockers[0]?.message ?? 'all mandatory evidence must pass'
                          : null,
                        !physicalConfirmed ? 'confirm physical inspection checkbox' : null,
                        qcNotes.trim().length < 3 ? 'enter at least 3 characters of QC notes' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            )
          ) : job.stage === 'QC_PASSED' ? (
            <div className="space-y-3">
              <InlineAlert
                tone="success"
                title={`QC Approved for Estimate v${job.approval?.estimateVersion}`}
              >
                Replacing evidence or revising the estimate automatically revokes QC approval.
                Proceed to Billing &amp; Delivery to generate the invoice, record settlement, and
                release the vehicle.
              </InlineAlert>
              <div className="flex flex-wrap items-center gap-3">
                {onOpenBillingTab && (
                  <button
                    type="button"
                    onClick={onOpenBillingTab}
                    className="px-4 min-h-[42px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap"
                  >
                    Open Billing &amp; Delivery →
                  </button>
                )}
                {!['BILLING', 'MANAGER'].includes(user.role) && (
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={['BILLING', 'MANAGER']}
                    branchId={job.branchId}
                    targetJobTab="history"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                    label="Switch for billing:"
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 text-[13px] text-[#334155]">
              <Lock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <span>
                Independent QC review opens once the job is submitted to{' '}
                <strong>Awaiting QC</strong>.
              </span>
            </div>
          )}

          {qcReviews.length > 0 && (
            <div className="pt-4 border-t border-[#DCE4EE] space-y-3">
              <h3 className="text-[14px] font-semibold text-[#0F172A]">QC Review Timeline</h3>
              <div className="space-y-2.5">
                {qcReviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] text-[13px] space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          label={rev.decision === 'APPROVED' ? 'QC Approved' : 'QC Rejected'}
                          tone={rev.decision === 'APPROVED' ? 'success' : 'error'}
                        />
                        <span className="font-mono text-[12px] text-[#334155]">
                          Estimate v{rev.estimateVersion}
                        </span>
                      </div>
                      <span className="text-[12px] text-[#334155]">
                        {new Date(rev.reviewedAt).toLocaleString()} ·{' '}
                        {formatRoleLabel(rev.reviewerRole)}
                      </span>
                    </div>
                    <div className="text-[#0F172A]">{rev.notes}</div>
                    {rev.beforeAfterFindings && (
                      <div className="text-[12px] text-[#334155]">
                        <strong>Before/After Summary:</strong> {rev.beforeAfterFindings}
                      </div>
                    )}
                    {rev.taskChecks && rev.taskChecks.length > 0 && (
                      <div className="space-y-1 pt-1">
                        {rev.taskChecks.map((tc, i) => (
                          <div
                            key={`${tc.taskId}-${i}`}
                            className="text-[12px] text-[#334155] flex flex-wrap gap-x-2"
                          >
                            <span className="font-mono font-medium text-[#0F172A]">
                              {tc.repairType}:
                            </span>
                            <span className={tc.passed ? 'text-[#15803D]' : 'text-[#B91C1C]'}>
                              {tc.passed ? 'PASS' : 'REWORK'}
                            </span>
                            {tc.beforeFinding && <span>· Before: {tc.beforeFinding}</span>}
                            {tc.afterFinding && <span>· After: {tc.afterFinding}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                    {rev.evidenceResults && rev.evidenceResults.length > 0 && (
                      <div className="text-[11px] font-mono text-[#334155]">
                        Evidence Checks:{' '}
                        {rev.evidenceResults
                          .map((er) => `${er.requirementType}=${er.validationStatus}`)
                          .join(', ')}
                      </div>
                    )}
                    <div className="text-[12px] font-mono text-[#334155]">
                      Physical inspection attested: {rev.physicalInspectionConfirmed ? 'Yes' : 'No'}{' '}
                      · Snapshot hashes: {rev.evidenceSnapshotHashes.length}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        </SectionCard>
      </div>
    </div>
  );
}
