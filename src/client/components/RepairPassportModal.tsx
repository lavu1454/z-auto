import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { api, ApiError, formatPaise } from '../api';
import { formatCustomFieldDisplayValue } from './WorkshopCustomFieldsForm';
import { InlineAlert, StatusBadge } from '../ui/components';
import {
  formatBranchName,
  formatPaymentMethodLabel,
  formatRecurringStatusLabel,
  formatRequirementTypeLabel,
  formatRoleLabel,
  formatServiceTypeLabel,
  formatStageLabel,
  getStageTone,
} from '../ui/labels';
import {
  computePassportPrintReadiness,
  getIntakePhotoStateKey,
  getVisibleIntakePhotos,
  type PassportImageLoadState,
} from '../ui/passportPrintReadiness';
import {
  FIXED_HEADER_SECTION_ID,
  isCustomChecklistAllowedInReport,
  isCustomFieldAllowedInReport,
  resolveEffectiveReportLayout,
} from '../../shared/reportLayout';
import type {
  FollowUpBookingPrefill,
  RepairPassportEvidenceItem,
  RepairPassportIntakePhotoItem,
  RepairPassportResponse,
  ResolvedReportSection,
} from '../../shared/types';

function verifyImageDecodable(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      resolve();
      return;
    }
    const probe = new Image();
    probe.src = url;
    if (typeof probe.decode === 'function') {
      probe.decode().then(
        () => {
          if (probe.naturalWidth > 0) resolve();
          else reject(new Error('Image decoded with zero dimensions.'));
        },
        () => reject(new Error('Image failed to decode.')),
      );
      return;
    }
    probe.onload = () => {
      if (probe.naturalWidth > 0) resolve();
      else reject(new Error('Image decoded with zero dimensions.'));
    };
    probe.onerror = () => reject(new Error('Image failed to decode.'));
  });
}

function ProtectedPassportIntakePhoto({
  item,
  imgState,
  onImageDecodeError,
  compact = false,
}: {
  item: RepairPassportIntakePhotoItem;
  imgState: PassportImageLoadState | undefined;
  onImageDecodeError: () => void;
  compact?: boolean;
}) {
  return (
    <div className="passport-page-break-avoid rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] p-2.5 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-[#0F172A] break-words">
            {item.labelSnapshot}
          </div>
          <div className="text-[10px] text-[#475569] break-all">
            {item.originalFilename}
            {item.caption ? ` · ${item.caption}` : ''}
          </div>
        </div>
        <span
          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap ${
            item.integrityStatus !== 'VERIFIED' || imgState?.status === 'error'
              ? 'bg-red-50 text-red-800 border-red-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {item.integrityStatus === 'VERIFIED'
            ? imgState?.status === 'error'
              ? 'Preview Failed'
              : 'SHA-256 Verified'
            : item.integrityStatus === 'INTEGRITY_MISMATCH'
              ? 'Integrity Mismatch'
              : 'File Missing'}
        </span>
      </div>
      {item.integrityStatus !== 'VERIFIED' ? (
        <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
          {item.integrityMessage}
        </div>
      ) : imgState?.status === 'error' ? (
        <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
          Photograph preview failed to load or decode ({imgState.error})
        </div>
      ) : imgState?.status !== 'loaded' ? (
        <div
          className={`${compact ? 'h-20' : 'h-28'} rounded border border-[#DCE4EE] bg-white flex items-center justify-center text-[11px] text-[#64748B]`}
        >
          Loading &amp; verifying photograph...
        </div>
      ) : (
        <img
          src={imgState.url}
          alt={item.caption || item.labelSnapshot}
          onError={onImageDecodeError}
          className={`passport-print-img ${compact ? 'max-h-28' : 'max-h-48'} w-full object-contain rounded border border-[#DCE4EE] bg-white`}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#64748B]">
        <span>Arrival photograph (intake record only — not QC repair proof)</span>
        <span>{item.customerDisplayAllowed ? 'Customer-approved' : 'Internal only'}</span>
      </div>
    </div>
  );
}

interface RepairPassportModalProps {
  jobId: string;
  onClose: () => void;
  onOpenJob?: (jobId: string) => void;
  canCreateFollowUpBooking?: boolean;
  onStartFollowUpBooking?: (prefill: FollowUpBookingPrefill) => void;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not recorded';
  return d.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatDateOnly(iso: string | null | undefined): string {
  if (!iso) return 'Not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not recorded';
  return d.toLocaleDateString('en-IN', { dateStyle: 'medium' });
}

function orNotRecorded(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return 'Not recorded';
  const s = String(value).trim();
  return s ? s : 'Not recorded';
}

function EvidenceMetricsList({ ev }: { ev: RepairPassportEvidenceItem }) {
  const rows: Array<{ label: string; value: string }> = [];
  if (ev.requirementType === 'IMAGE_QUALITY' && ev.metrics) {
    if (typeof ev.metrics.width === 'number' && typeof ev.metrics.height === 'number') {
      rows.push({ label: 'Resolution', value: `${ev.metrics.width}×${ev.metrics.height} px` });
    }
    if (typeof ev.metrics.meanBrightness === 'number') {
      rows.push({ label: 'Brightness', value: `${ev.metrics.meanBrightness.toFixed(1)}` });
    }
    if (typeof ev.metrics.laplacianVariance === 'number') {
      rows.push({ label: 'Sharpness var.', value: `${ev.metrics.laplacianVariance.toFixed(1)}` });
    }
  }
  if (ev.requirementType === 'PART_CODE') {
    if (ev.decodedValue) rows.push({ label: 'Decoded code', value: ev.decodedValue });
    if (ev.matchedSkus.length > 0) {
      rows.push({ label: 'Matched SKU(s)', value: ev.matchedSkus.join(', ') });
    }
  }
  if (ev.requirementType === 'REPORT_OCR') {
    if (typeof ev.confidence === 'number') {
      rows.push({ label: 'OCR confidence', value: `${Math.round(ev.confidence)}%` });
    }
  }
  if (rows.length === 0) return null;
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-[#334155]">
      {rows.map((r) => (
        <div key={r.label} className="inline-flex items-center gap-1">
          <dt className="text-[#64748B]">{r.label}:</dt>
          <dd className="font-medium text-[#0F172A]">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RepairPassportModal({
  jobId,
  onClose,
  onOpenJob,
  canCreateFollowUpBooking = false,
  onStartFollowUpBooking,
}: RepairPassportModalProps) {
  const [passport, setPassport] = useState<RepairPassportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; message: string; status: number } | null>(null);
  const [customerPreview, setCustomerPreview] = useState(false);
  const [includeApprovedCustomFields, setIncludeApprovedCustomFields] = useState(false);
  const [selectedShareIds, setSelectedShareIds] = useState<Set<string>>(new Set());
  const [expandedHistoryTasks, setExpandedHistoryTasks] = useState<Set<string>>(new Set());
  const [imageStates, setImageStates] = useState<Record<string, PassportImageLoadState>>({});
  const [intakeImageStates, setIntakeImageStates] = useState<Record<string, PassportImageLoadState>>({});
  const [brandingLogoState, setBrandingLogoState] = useState<PassportImageLoadState | null>(null);
  const [amendmentOpen, setAmendmentOpen] = useState(false);
  const [amendmentType, setAmendmentType] = useState<
    'TYPO_CORRECTION' | 'CLARIFICATION' | 'INSTRUCTION_UPDATE' | 'DATA_ADDENDUM'
  >('CLARIFICATION');
  const [amendmentSummary, setAmendmentSummary] = useState('');
  const [amendmentReason, setAmendmentReason] = useState('');
  const [amendmentBusy, setAmendmentBusy] = useState(false);
  const [amendmentNotice, setAmendmentNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const requestedImageIdsRef = useRef<Set<string>>(new Set());
  const requestedIntakeKeysRef = useRef<Set<string>>(new Set());
  const loadGenerationRef = useRef(0);
  const mountedRef = useRef(true);

  const revokeAllUrls = useCallback(() => {
    loadGenerationRef.current += 1;
    for (const u of objectUrlsRef.current) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore revoke failures
      }
    }
    objectUrlsRef.current = [];
    requestedImageIdsRef.current.clear();
    requestedIntakeKeysRef.current.clear();
  }, []);

  const loadPassport = useCallback(async () => {
    revokeAllUrls();
    setLoading(true);
    setError(null);
    setImageStates({});
    setIntakeImageStates({});
    setBrandingLogoState(null);
    try {
      const data = await api.getRepairPassport(jobId);
      setPassport(data);

      // Default all verified accepted file evidence to included for customer preview;
      // staff can explicitly uncheck items that should not appear in customer output.
      const defaultShare = new Set<string>();
      for (const task of data.tasks) {
        for (const ev of task.acceptedEvidence) {
          if (ev.hasFile && ev.integrity.status === 'VERIFIED') {
            defaultShare.add(ev.id);
          }
        }
      }
      setSelectedShareIds(defaultShare);
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ code: err.code, message: err.message, status: err.status });
      } else {
        setError({
          code: 'NETWORK_ERROR',
          message: 'Unable to load the Digital Repair Passport.',
          status: 0,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [jobId, revokeAllUrls]);

  useEffect(() => {
    void loadPassport();
  }, [loadPassport]);

  // Mark body for clean @media print scoping and clean up blob URLs on unmount
  useEffect(() => {
    mountedRef.current = true;
    document.body.classList.add('passport-print-active');
    return () => {
      mountedRef.current = false;
      document.body.classList.remove('passport-print-active');
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  // Fetch authenticated image previews for accepted file evidence via requestBlob (supports cookies + Bearer token)
  useEffect(() => {
    if (!passport) return;

    const candidates: RepairPassportEvidenceItem[] = [];
    for (const t of passport.tasks) {
      for (const ev of t.acceptedEvidence) {
        if (ev.hasFile && ev.fileUrl && ev.integrity.status === 'VERIFIED') {
          candidates.push(ev);
        }
      }
      if (!customerPreview) {
        for (const ev of t.attemptHistory) {
          if (
            ev.hasFile &&
            ev.fileUrl &&
            ev.integrity.status === 'VERIFIED' &&
            expandedHistoryTasks.has(t.id)
          ) {
            candidates.push(ev);
          }
        }
      }
    }

    const toFetch = candidates.filter((ev) => !requestedImageIdsRef.current.has(ev.id));
    if (toFetch.length === 0) return;

    const generation = loadGenerationRef.current;
    for (const ev of toFetch) {
      requestedImageIdsRef.current.add(ev.id);
      setImageStates((prev) => ({
        ...prev,
        [ev.id]: { status: 'loading', url: null, error: null },
      }));
      api
        .fetchEvidenceFileBlob(ev.id)
        .then(async ({ blob }) => {
          const url = URL.createObjectURL(blob);
          if (!mountedRef.current || loadGenerationRef.current !== generation) {
            URL.revokeObjectURL(url);
            return;
          }
          try {
            await verifyImageDecodable(url);
          } catch (decodeErr) {
            URL.revokeObjectURL(url);
            if (!mountedRef.current || loadGenerationRef.current !== generation) return;
            setImageStates((prev) => ({
              ...prev,
              [ev.id]: {
                status: 'error',
                url: null,
                error:
                  decodeErr instanceof Error
                    ? decodeErr.message
                    : 'Evidence image failed to decode.',
              },
            }));
            return;
          }
          if (!mountedRef.current || loadGenerationRef.current !== generation) {
            URL.revokeObjectURL(url);
            return;
          }
          objectUrlsRef.current.push(url);
          setImageStates((prev) => ({
            ...prev,
            [ev.id]: { status: 'loaded', url, error: null },
          }));
        })
        .catch((err) => {
          if (!mountedRef.current || loadGenerationRef.current !== generation) return;
          const msg =
            err instanceof ApiError
              ? `${err.code}: ${err.message}`
              : 'Evidence preview failed to load.';
          setImageStates((prev) => ({
            ...prev,
            [ev.id]: { status: 'error', url: null, error: msg },
          }));
        });
    }
  }, [passport, customerPreview, expandedHistoryTasks]);

  // Fetch & decode only currently visible, authorized, VERIFIED intake photographs.
  // Hidden internal-only photos are never fetched while in Customer Preview.
  useEffect(() => {
    if (!passport) return;
    const bookingId = passport.intake.bookingId;
    if (!bookingId) return;

    const visibleItems = getVisibleIntakePhotos(
      passport.intake.intakePhotoItems,
      customerPreview,
      includeApprovedCustomFields,
      passport.reportTemplate ?? null,
    ).filter((item) => item.integrityStatus === 'VERIFIED' && Boolean(item.fileUrl));

    const toFetch = visibleItems.filter(
      (item) => !requestedIntakeKeysRef.current.has(getIntakePhotoStateKey(item)),
    );
    if (toFetch.length === 0) return;

    const generation = loadGenerationRef.current;
    for (const item of toFetch) {
      const key = getIntakePhotoStateKey(item);
      requestedIntakeKeysRef.current.add(key);
      setIntakeImageStates((prev) => ({
        ...prev,
        [key]: { status: 'loading', url: null, error: null },
      }));
      api
        .fetchBookingAttachmentBlob(bookingId, item.attachmentId)
        .then(async ({ blob }) => {
          const url = URL.createObjectURL(blob);
          if (!mountedRef.current || loadGenerationRef.current !== generation) {
            URL.revokeObjectURL(url);
            return;
          }
          try {
            await verifyImageDecodable(url);
          } catch (decodeErr) {
            URL.revokeObjectURL(url);
            if (!mountedRef.current || loadGenerationRef.current !== generation) return;
            setIntakeImageStates((prev) => ({
              ...prev,
              [key]: {
                status: 'error',
                url: null,
                error:
                  decodeErr instanceof Error
                    ? decodeErr.message
                    : 'Arrival photograph failed to decode.',
              },
            }));
            return;
          }
          if (!mountedRef.current || loadGenerationRef.current !== generation) {
            URL.revokeObjectURL(url);
            return;
          }
          objectUrlsRef.current.push(url);
          setIntakeImageStates((prev) => ({
            ...prev,
            [key]: { status: 'loaded', url, error: null },
          }));
        })
        .catch((err) => {
          if (!mountedRef.current || loadGenerationRef.current !== generation) return;
          const msg =
            err instanceof ApiError
              ? `${err.code}: ${err.message}`
              : 'Unable to load arrival photograph.';
          setIntakeImageStates((prev) => ({
            ...prev,
            [key]: { status: 'error', url: null, error: msg },
          }));
        });
    }
  }, [passport, customerPreview, includeApprovedCustomFields]);

  // Fetch & decode authorized branding logo when verified
  useEffect(() => {
    const logoAssetId = passport?.branding?.config.logoAssetId ?? null;
    const integrityStatus = passport?.branding?.logoIntegrityStatus ?? 'NONE';
    if (!logoAssetId || integrityStatus !== 'VERIFIED') {
      setBrandingLogoState(
        integrityStatus === 'MISSING' || integrityStatus === 'INTEGRITY_MISMATCH'
          ? {
              status: 'error',
              url: null,
              error: passport?.branding?.logoIntegrityMessage ?? 'Logo unavailable.',
            }
          : null,
      );
      return;
    }

    let active = true;
    const generation = loadGenerationRef.current;
    setBrandingLogoState({ status: 'loading', url: null, error: null });
    api
      .fetchBrandingAssetBlob(logoAssetId)
      .then(async ({ blob }) => {
        const url = URL.createObjectURL(blob);
        if (!active || !mountedRef.current || loadGenerationRef.current !== generation) {
          URL.revokeObjectURL(url);
          return;
        }
        try {
          await verifyImageDecodable(url);
        } catch (decodeErr) {
          URL.revokeObjectURL(url);
          if (!active || !mountedRef.current || loadGenerationRef.current !== generation) return;
          setBrandingLogoState({
            status: 'error',
            url: null,
            error: decodeErr instanceof Error ? decodeErr.message : 'Logo failed to decode.',
          });
          return;
        }
        objectUrlsRef.current.push(url);
        setBrandingLogoState({ status: 'loaded', url, error: null });
      })
      .catch((err) => {
        if (!active || !mountedRef.current || loadGenerationRef.current !== generation) return;
        setBrandingLogoState({
          status: 'error',
          url: null,
          error: err instanceof Error ? err.message : 'Logo failed to load.',
        });
      });

    return () => {
      active = false;
    };
  }, [
    passport?.branding?.config.logoAssetId,
    passport?.branding?.logoIntegrityStatus,
    passport?.branding?.logoIntegrityMessage,
  ]);

  // Escape key closes modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const previewReadiness = useMemo(
    () =>
      computePassportPrintReadiness({
        passport,
        customerPreview,
        includeApprovedCustomFields,
        selectedShareIds,
        imageStates,
        intakeImageStates,
      }),
    [
      passport,
      customerPreview,
      includeApprovedCustomFields,
      selectedShareIds,
      imageStates,
      intakeImageStates,
    ],
  );

  function toggleShareItem(evidenceId: string) {
    setSelectedShareIds((prev) => {
      const next = new Set(prev);
      if (next.has(evidenceId)) next.delete(evidenceId);
      else next.add(evidenceId);
      return next;
    });
  }

  function toggleTaskHistory(taskId: string) {
    setExpandedHistoryTasks((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  const brandingLogoLoading = brandingLogoState?.status === 'loading';
  function handlePrint() {
    if (previewReadiness.stillLoading || brandingLogoLoading) return;
    window.print();
  }

  async function handleRecordAmendment(e: FormEvent) {
    e.preventDefault();
    if (amendmentSummary.trim().length < 3 || amendmentReason.trim().length < 5) {
      setAmendmentNotice({
        kind: 'error',
        text: 'Provide a concise summary (3+ chars) and reason (5+ chars).',
      });
      return;
    }
    setAmendmentBusy(true);
    setAmendmentNotice(null);
    try {
      const created = await api.createReportAmendment(jobId, {
        amendmentType,
        summary: amendmentSummary.trim(),
        reason: amendmentReason.trim(),
      });
      setAmendmentSummary('');
      setAmendmentReason('');
      setAmendmentOpen(false);
      setAmendmentNotice({
        kind: 'success',
        text: `Recorded audited amendment ${created.amendmentNumber} linked to original report ${created.originalReportNumber}.`,
      });
      await loadPassport();
    } catch (err) {
      setAmendmentNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to record report amendment.',
      });
    } finally {
      setAmendmentBusy(false);
    }
  }

  const brandingConfig = passport?.branding?.config ?? null;
  const reportLayout = useMemo(
    () =>
      resolveEffectiveReportLayout(
        passport?.reportTemplate ?? null,
        passport?.branding ?? null,
      ),
    [passport?.reportTemplate, passport?.branding],
  );
  const typographyClass = reportLayout.branding.typographyClass;
  const layoutFrameClass = reportLayout.branding.layoutFrameClass;
  const logoProblem =
    passport?.branding?.logoIntegrityStatus === 'MISSING' ||
    passport?.branding?.logoIntegrityStatus === 'INTEGRITY_MISMATCH';

  const hasIncompleteReportWarning =
    previewReadiness.hasIncompleteReportWarning ||
    Boolean(logoProblem) ||
    passport?.reportMeta?.snapshotIntegrityStatus === 'INTEGRITY_MISMATCH';

  const sectionsToRender: ResolvedReportSection[] = customerPreview
    ? reportLayout.orderedBodySections
    : reportLayout.allSections.filter((s) => s.sectionId !== FIXED_HEADER_SECTION_ID);

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Digital Repair Passport"
      data-testid="repair-passport-modal"
      className="repair-passport-overlay fixed inset-0 z-50 bg-[#0B1930]/60 backdrop-blur-[1px] flex items-start justify-center overflow-y-auto p-3 sm:p-6"
    >
      <div className="repair-passport-sheet w-full max-w-5xl bg-white rounded-xl border border-[#DCE4EE] shadow-xl overflow-hidden my-2">
        {/* Top Action Bar (hidden when printing) */}
        <div className="passport-no-print bg-[#0B1930] text-white px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-blue-300 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-[14px] font-semibold leading-tight truncate">
                Digital Repair Passport
                {passport ? ` · ${passport.displayNumber}` : ''}
              </div>
              <div className="text-[11px] text-slate-300 truncate">
                {customerPreview
                  ? 'Customer-safe report preview (internal notes and rejected attempts hidden)'
                  : 'Authorized staff view — select verified evidence items to include in customer report'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {passport && (
              <>
                <button
                  type="button"
                  data-testid="passport-preview-toggle-btn"
                  onClick={() => setCustomerPreview((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12px] font-medium rounded-lg border whitespace-nowrap ${
                    customerPreview
                      ? 'bg-white text-[#0B1930] border-white hover:bg-slate-100'
                      : 'bg-white/10 text-white border-white/25 hover:bg-white/20'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {customerPreview ? 'Back to Staff View' : 'Preview Customer Report'}
                  </span>
                </button>
                {!customerPreview &&
                  canCreateFollowUpBooking &&
                  onStartFollowUpBooking &&
                  passport.isDelivered && (
                    <button
                      type="button"
                      data-testid="passport-followup-booking-btn"
                      onClick={() => {
                        onStartFollowUpBooking({
                          branchId: passport.branchId,
                          customerId: passport.customer.id,
                          vehicleId: passport.vehicle.id,
                          serviceType: passport.intake.serviceType,
                          repeatOfJobId: passport.jobId,
                          previousJobDisplayNumber: passport.displayNumber,
                          previousJobDeliveredAt: passport.delivery?.timestamp ?? null,
                          previousComplaint: passport.intake.complaint,
                        });
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12px] font-medium text-blue-100 bg-white/10 border border-white/25 hover:bg-white/20 rounded-lg whitespace-nowrap"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>New Follow-up Booking</span>
                    </button>
                  )}
                <button
                  type="button"
                  data-testid="passport-print-btn"
                  disabled={previewReadiness.stillLoading || brandingLogoLoading}
                  onClick={handlePrint}
                  title={previewReadiness.printButtonTitle}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[12px] font-medium text-white disabled:opacity-50 disabled:cursor-not-allowed rounded-lg whitespace-nowrap ${
                    previewReadiness.printMode === 'STAFF_INTERNAL'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-[#155EEF] hover:bg-[#1048C7]'
                  }`}
                >
                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{previewReadiness.printButtonLabel}</span>
                </button>
              </>
            )}
            <button
              type="button"
              data-testid="passport-close-btn"
              onClick={onClose}
              aria-label="Close Digital Repair Passport"
              className="p-2 rounded-lg text-slate-200 hover:bg-white/10 hover:text-white"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 print:p-0 space-y-5 text-[13px] text-[#0F172A]">
          {loading && (
            <div className="py-16 text-center space-y-2 text-[#334155]">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto text-[#155EEF]" aria-hidden="true" />
              <div className="text-[13px] font-medium">
                Assembling Digital Repair Passport and verifying evidence checksums...
              </div>
            </div>
          )}

          {!loading && error && (
            <div className="space-y-3 py-6">
              <InlineAlert
                tone="error"
                title={
                  error.status === 403
                    ? 'Unauthorized Branch Access'
                    : error.status === 401
                      ? 'Authentication Required'
                      : 'Could Not Load Repair Passport'
                }
              >
                <span className="font-mono font-semibold">{error.code}</span>: {error.message}
              </InlineAlert>
              <button
                type="button"
                onClick={() => void loadPassport()}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[12px] font-medium text-[#155EEF] bg-[#EAF1FF] border border-[#155EEF]/30 hover:bg-blue-100 rounded-lg"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {!loading && passport && (
            <div
              className={`repair-passport-print-root ${reportLayout.branding.densitySpacingClass} ${reportLayout.branding.densityTextClass} ${typographyClass} ${layoutFrameClass}`}
              style={
                reportLayout.branding.headerAccentStyle === 'TOP_RULE'
                  ? { borderTopColor: reportLayout.branding.primaryColor }
                  : undefined
              }
            >
              {!customerPreview && (
                <div
                  data-testid="passport-internal-print-banner"
                  className="hidden print:block passport-page-break-avoid p-2.5 rounded-lg border-2 border-amber-500 bg-amber-50 text-[11px] font-semibold text-amber-900 text-center"
                >
                  INTERNAL STAFF COPY — May contain internal-only arrival photographs, notes, and
                  staff metadata. Do not share this printout with the customer; use Preview
                  Customer Report for customer-safe printing.
                </div>
              )}

              {/* Phase 7 Report Provenance Banner */}
              {passport.reportMeta && (
                <div
                  data-testid="passport-report-meta-banner"
                  className={`passport-page-break-avoid rounded-lg border px-3.5 py-2.5 text-[11.5px] flex flex-wrap items-center justify-between gap-2 ${
                    passport.reportMeta.issuanceMode === 'FROZEN_ISSUED_SNAPSHOT'
                      ? passport.reportMeta.snapshotIntegrityStatus === 'INTEGRITY_MISMATCH'
                        ? 'bg-red-50 border-red-200 text-red-900'
                        : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : passport.reportMeta.issuanceMode === 'LEGACY_RECONSTRUCTED'
                        ? 'bg-amber-50 border-amber-200 text-amber-950'
                        : 'bg-slate-50 border-[#DCE4EE] text-[#334155]'
                  }`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold flex flex-wrap items-center gap-2">
                      <span>
                        {passport.reportMeta.issuanceMode === 'FROZEN_ISSUED_SNAPSHOT'
                          ? `Frozen Issued Report · ${passport.reportMeta.reportNumber}`
                          : passport.reportMeta.issuanceMode === 'LEGACY_RECONSTRUCTED'
                            ? 'Legacy Reconstructed Report (No Frozen Snapshot at Delivery)'
                            : 'Pre-Delivery Preview (Not Yet Issued)'}
                      </span>
                      {passport.reportMeta.issuanceMode === 'FROZEN_ISSUED_SNAPSHOT' && (
                        <span className="font-mono text-[10.5px] font-medium">
                          {passport.reportMeta.snapshotIntegrityStatus === 'VERIFIED'
                            ? 'Snapshot SHA-256 Verified'
                            : 'Snapshot Integrity Mismatch'}
                        </span>
                      )}
                    </div>
                    {passport.reportMeta.issuanceMode === 'FROZEN_ISSUED_SNAPSHOT' ? (
                      <div className="text-[11px] opacity-90">
                        Issued {formatDateTime(passport.reportMeta.issuedAt)} by{' '}
                        {orNotRecorded(passport.reportMeta.issuedByName)} · Template:{' '}
                        <span className="font-mono">
                          {passport.reportTemplate?.versionId ?? 'default'}
                        </span>{' '}
                        · Branding:{' '}
                        <span className="font-mono">
                          {passport.branding?.versionId ?? 'default'}
                        </span>
                        {passport.reportMeta.pinnedConfigManifestId && (
                          <>
                            {' '}
                            · Manifest:{' '}
                            <span className="font-mono">
                              {passport.reportMeta.pinnedConfigManifestId}
                            </span>
                          </>
                        )}
                      </div>
                    ) : (
                      passport.reportMeta.disclosure && (
                        <div className="text-[11px] opacity-90">{passport.reportMeta.disclosure}</div>
                      )
                    )}
                  </div>
                  {passport.reportMeta.amendmentCount > 0 && (
                    <span className="font-semibold text-[11px] whitespace-nowrap">
                      {passport.reportMeta.amendmentCount} amendment(s) attached
                    </span>
                  )}
                </div>
              )}

              {/* 1. Printable Header with Pinned Branding */}
              <header
                className="passport-page-break-avoid border-b-2 pb-4 flex flex-wrap print:flex-nowrap items-start justify-between gap-4"
                style={{ borderBottomColor: brandingConfig?.primaryColor ?? '#0B1930' }}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {brandingLogoState?.status === 'loaded' && brandingLogoState.url ? (
                    <img
                      src={brandingLogoState.url}
                      alt={brandingConfig?.displayWorkshopName ?? 'Workshop logo'}
                      className="h-11 w-auto max-w-[120px] object-contain rounded border border-[#DCE4EE] bg-white p-1 shrink-0"
                    />
                  ) : (
                    <div
                      className="w-10 h-10 rounded-lg text-white flex items-center justify-center font-bold text-base shrink-0"
                      style={{ backgroundColor: brandingConfig?.primaryColor ?? '#0B1930' }}
                    >
                      Z
                    </div>
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-[20px] font-semibold text-[#0F172A] leading-tight">
                        {brandingConfig?.displayWorkshopName || 'Z Auto'} · Digital Repair Passport
                      </h1>
                      <StatusBadge
                        label={formatStageLabel(passport.stage)}
                        tone={getStageTone(passport.stage)}
                      />
                      {passport.syntheticDemo && (
                        <span className="text-[11px] font-medium text-[#334155] bg-[#F1F5F9] border border-[#DCE4EE] px-2 py-0.5 rounded">
                          Synthetic Demo Record
                        </span>
                      )}
                    </div>
                    {brandingConfig?.tagline && (
                      <div className="text-[11.5px] font-medium text-[#334155] mt-0.5">
                        {brandingConfig.tagline}
                      </div>
                    )}
                    {brandingConfig?.headerNote && (
                      <div className="text-[11.5px] text-[#475569] mt-0.5">
                        {brandingConfig.headerNote}
                      </div>
                    )}
                    <p className="text-[12px] text-[#334155] mt-1">
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {passport.displayNumber}
                      </span>{' '}
                      · {passport.vehicle.year} {passport.vehicle.make} {passport.vehicle.model} (
                      <span className="font-mono font-medium text-[#0F172A]">
                        {passport.vehicle.registration}
                      </span>
                      ) · Customer: <span className="font-medium text-[#0F172A]">{passport.customer.name}</span>
                    </p>
                    {(brandingConfig?.contactPhone ||
                      brandingConfig?.contactEmail ||
                      brandingConfig?.website ||
                      brandingConfig?.addressText ||
                      brandingConfig?.registrationNote) && (
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        {[
                          brandingConfig.contactPhone,
                          brandingConfig.contactEmail,
                          brandingConfig.website,
                          brandingConfig.addressText,
                          brandingConfig.registrationNote,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-left sm:text-right print:text-right text-[12px] text-[#334155] space-y-0.5 shrink-0">
                  <div className="font-medium text-[#0F172A]">
                    {passport.branchName} ({formatBranchName(passport.branchId)})
                  </div>
                  <div>
                    Delivered:{' '}
                    <span className="font-mono text-[#0F172A]">
                      {passport.delivery ? formatDateTime(passport.delivery.timestamp) : 'Not delivered yet'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Report generated {formatDateTime(passport.generatedAt)}
                  </div>
                </div>
              </header>

              {customerPreview &&
                ((passport.intake.customFieldValues ?? []).some((v) =>
                  isCustomFieldAllowedInReport(v, reportLayout, true, true),
                ) ||
                  (passport.intake.customChecklistValues ?? []).some((v) =>
                    isCustomChecklistAllowedInReport(v, reportLayout, true, true),
                  ) ||
                  (passport.diagnosis.customDiagnosticValues ?? []).some((v) =>
                    isCustomFieldAllowedInReport(v, reportLayout, true, true),
                  ) ||
                  (passport.tasks ?? []).some(
                    (t) =>
                      (t.customTaskValues ?? []).some((v) =>
                        isCustomFieldAllowedInReport(v, reportLayout, true, true),
                      ) ||
                      (t.taskChecklistValues ?? []).some((v) =>
                        isCustomChecklistAllowedInReport(v, reportLayout, true, true),
                      ),
                  ) ||
                  getVisibleIntakePhotos(
                    passport.intake.intakePhotoItems,
                    true,
                    true,
                    passport.reportTemplate ?? null,
                  ).length > 0 ||
                  (passport.workshopSetup?.appliedServicePackages ?? []).some(
                    (p) => p.customerReportEligible === true,
                  )) && (
                  <label className="passport-page-break-avoid print:hidden flex items-center gap-2 p-3 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] text-[12px] text-[#1E293B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeApprovedCustomFields}
                      onChange={(e) => setIncludeApprovedCustomFields(e.target.checked)}
                      className="rounded border-slate-300 text-[#155EEF]"
                    />
                    <span>
                      Include approved custom fields in customer report (hidden by default unless
                      explicitly opted in)
                    </span>
                  </label>
                )}

              {/* Disclosures & Integrity Alerts */}
              {hasIncompleteReportWarning && (
                <div
                  data-testid="passport-integrity-warning"
                  className="passport-page-break-avoid p-3.5 rounded-xl bg-red-50 border border-red-200 text-[#B91C1C] flex items-start gap-2.5"
                >
                  <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1 text-[12px]">
                    <div className="font-semibold">
                      Incomplete Evidence Report — Availability / Integrity Warning
                    </div>
                    <p>
                      {logoProblem &&
                        `${passport.branding?.logoIntegrityMessage ?? 'Workshop branding logo is missing or failed integrity verification.'} `}
                      {passport.reportMeta?.snapshotIntegrityStatus === 'INTEGRITY_MISMATCH' &&
                        'Issued report snapshot failed SHA-256 integrity verification. '}
                      {previewReadiness.missingIntegrityCount > 0 &&
                        `${previewReadiness.missingIntegrityCount} accepted evidence file(s) are missing or failed live SHA-256 checksum verification. `}
                      {previewReadiness.missingIntakeIntegrityCount > 0 &&
                        `${previewReadiness.missingIntakeIntegrityCount} arrival intake photograph(s) are missing or failed live SHA-256 checksum verification. `}
                      {previewReadiness.failedCount > 0 &&
                        `${previewReadiness.failedCount} evidence preview(s) failed to load or decode in this browser. `}
                      {previewReadiness.failedIntakeCount > 0 &&
                        `${previewReadiness.failedIntakeCount} arrival intake photograph preview(s) failed to load or decode in this browser. `}
                      Original delivery history is preserved intact below, but affected files are
                      explicitly flagged as unavailable rather than replaced with placeholders.
                    </p>
                  </div>
                </div>
              )}

              {passport.summary.snapshotDisclosures
                .filter((d) => !d.includes('failed live availability'))
                .map((disc, idx) => (
                  <div
                    key={idx}
                    className="passport-page-break-avoid p-3 rounded-lg bg-amber-50 border border-amber-200 text-[12px] text-[#B45309] flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{disc}</span>
                  </div>
                ))}

              {/* 2. Summary Strip */}
              <section
                aria-label="Passport Summary"
                className="passport-page-break-avoid grid grid-cols-2 lg:grid-cols-4 gap-3"
              >
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE]">
                  <div className="text-[11px] font-medium text-[#334155]">
                    Accepted Mandatory Proof
                  </div>
                  <div className="text-[18px] font-semibold font-mono text-[#0F172A] mt-0.5 tabular-nums">
                    {passport.summary.acceptedMandatoryCount} / {passport.summary.totalMandatoryCount}
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5">
                    {passport.summary.proofDenominatorLabel}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE]">
                  <div className="text-[11px] font-medium text-[#334155]">QC at Delivery</div>
                  <div className="text-[16px] font-semibold text-[#0F172A] mt-0.5">
                    {passport.summary.qcDecisionAtDelivery === 'APPROVED'
                      ? 'Approved (Independent)'
                      : passport.summary.qcDecisionAtDelivery === 'REJECTED'
                        ? 'Rejected / Rework'
                        : 'Not recorded'}
                  </div>
                  <div className="text-[11px] text-[#64748B] font-mono mt-0.5">
                    {formatDateOnly(passport.summary.qcReviewedAt)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE]">
                  <div className="text-[11px] font-medium text-[#334155]">Total Paid</div>
                  <div className="text-[18px] font-semibold font-mono text-[#0F172A] mt-0.5 tabular-nums">
                    {passport.summary.totalPaidPaise !== null
                      ? formatPaise(passport.summary.totalPaidPaise)
                      : 'Unpaid / Not recorded'}
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5">
                    {passport.billing?.syntheticManualPayment
                      ? 'Demo manual settlement'
                      : passport.summary.paymentStatus ?? '—'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE]">
                  <div className="text-[11px] font-medium text-[#334155]">Current Follow-Up</div>
                  <div className="text-[14px] font-semibold text-[#0F172A] mt-0.5">
                    {passport.summary.followUpLabel}
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5">
                    {passport.summary.repeatFlagged
                      ? 'Prior case flagged for review'
                      : 'Distinct from QC status at delivery'}
                  </div>
                </div>
              </section>

              {/* Configured body sections rendered in exact template order using shared reportLayout resolver */}
              {sectionsToRender.map((sec) => {
                const isHiddenOptional = !sec.enabled && !sec.protected;
                const cardClass = `passport-page-break-avoid rounded-xl border ${
                  isHiddenOptional
                    ? 'passport-no-print border-dashed border-amber-300 bg-amber-50/30'
                    : 'border-[#DCE4EE] bg-white'
                } ${reportLayout.branding.cardPaddingClass} space-y-3`;

                const sectionHeader = (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE4EE] pb-2">
                    <h2
                      className="text-[14px] font-semibold"
                      style={{ color: reportLayout.branding.secondaryColor }}
                    >
                      {sec.displayLabel}
                    </h2>
                    <div className="flex items-center gap-2 text-[10.5px]">
                      {sec.protected && !customerPreview && (
                        <span className="passport-no-print font-semibold text-[#475569]">
                          Protected
                        </span>
                      )}
                      {isHiddenOptional && !customerPreview && (
                        <span className="passport-no-print font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                          Hidden in customer report (template setting)
                        </span>
                      )}
                    </div>
                  </div>
                );

                if (sec.sectionId === 'complaint') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-[12px]">
                        <div className="sm:col-span-2">
                          <dt className="text-[#64748B]">Customer Complaint</dt>
                          <dd className="font-medium text-[#0F172A] mt-0.5">
                            {passport.intake.complaint}
                          </dd>
                        </div>
                        <div className="sm:col-span-2">
                          <dt className="text-[#64748B]">Detailed Notes</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.intake.complaintDetails)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Service Type</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {passport.intake.serviceType
                              ? formatServiceTypeLabel(passport.intake.serviceType)
                              : 'Not recorded'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Symptom Duration</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.intake.symptomDuration)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Intake Odometer</dt>
                          <dd className="font-mono text-[#0F172A] mt-0.5">
                            {typeof passport.intake.odometerKm === 'number'
                              ? `${passport.intake.odometerKm.toLocaleString()} km`
                              : 'Not recorded'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Fuel Level</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.intake.fuelLevel)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Vehicle Spec</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {passport.vehicle.engineVariant} · {passport.vehicle.fuel}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Inspected At</dt>
                          <dd className="font-mono text-[#0F172A] mt-0.5">
                            {formatDateTime(passport.intake.inspectedAt)}
                          </dd>
                        </div>
                      </dl>
                    </section>
                  );
                }

                if (sec.sectionId === 'inspection_findings') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      <dl className="space-y-2 text-[12px]">
                        <div>
                          <dt className="text-[#64748B]">Inspection Observations</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.intake.inspectionNotes)}
                          </dd>
                        </div>
                        {(passport.intake.existingCondition || passport.intake.damageNotes) && (
                          <div>
                            <dt className="text-[#64748B]">Existing Condition / Damage Notes</dt>
                            <dd className="text-[#0F172A] mt-0.5">
                              {[passport.intake.existingCondition, passport.intake.damageNotes]
                                .filter(Boolean)
                                .join(' · ')}
                            </dd>
                          </div>
                        )}
                      </dl>
                      {passport.intake.inspectionChecklist.length === 0 ? (
                        <p className="text-[12px] text-[#64748B]">
                          No intake inspection checklist items recorded.
                        </p>
                      ) : reportLayout.checklistPresentation === 'TABLE' ? (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-[11.5px]">
                            <thead>
                              <tr className="border-b border-[#DCE4EE] text-[#64748B]">
                                <th className="py-1.5 pr-3 font-medium">Checklist Item</th>
                                <th className="py-1.5 px-2 font-medium">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F1F5F9]">
                              {passport.intake.inspectionChecklist.map((hc, idx) => (
                                <tr key={idx}>
                                  <td className="py-1.5 pr-3 text-[#0F172A]">{hc.item}</td>
                                  <td className="py-1.5 px-2 font-mono font-medium text-[#0F172A]">
                                    {hc.status}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
                          {passport.intake.inspectionChecklist.map((hc, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between gap-2 text-[#334155]"
                            >
                              <span>{hc.item}</span>
                              <span className="font-mono font-medium text-[#0F172A]">
                                {hc.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  );
                }

                if (sec.sectionId === 'diagnosis') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      <dl className="space-y-2.5 text-[12px]">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <dt className="text-[#64748B]">Affected System</dt>
                            <dd className="text-[#0F172A] font-medium mt-0.5">
                              {orNotRecorded(passport.diagnosis.affectedSystem)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[#64748B]">Approved Estimate</dt>
                            <dd className="font-mono text-[#0F172A] mt-0.5">
                              {passport.estimate
                                ? `v${passport.estimate.version} · ${formatPaise(passport.estimate.totalPaise)}`
                                : 'Not recorded'}
                            </dd>
                          </div>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Structured Symptoms</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {passport.diagnosis.structuredSymptoms.length > 0
                              ? passport.diagnosis.structuredSymptoms.join(', ')
                              : 'Not recorded'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Diagnostic Trouble Codes (DTCs)</dt>
                          <dd className="font-mono text-[#0F172A] mt-0.5">
                            {passport.diagnosis.dtc.length > 0
                              ? passport.diagnosis.dtc.join(', ')
                              : 'Not recorded'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Confirmed Cause</dt>
                          <dd className="font-medium text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.diagnosis.actualCause)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Ruled-Out Causes</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {passport.diagnosis.ruledOutCauses.length > 0
                              ? passport.diagnosis.ruledOutCauses.join(', ')
                              : 'Not recorded'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Diagnostic Findings</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.diagnosis.diagnosis)}
                          </dd>
                        </div>
                      </dl>
                    </section>
                  );
                }

                if (sec.sectionId === 'measurements') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      {passport.diagnosis.diagnosticTests.length === 0 ? (
                        <p className="text-[12px] text-[#64748B]">
                          Not recorded — no diagnostic instrument readings attached.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px]">
                          {passport.diagnosis.diagnosticTests.map((t) => (
                            <div
                              key={t.id}
                              className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE]"
                            >
                              <div className="font-semibold text-[#0F172A]">{t.testName}</div>
                              <div className="text-[#334155]">
                                Observed: {t.observedResult}
                                {t.measuredValue
                                  ? ` · ${t.measuredValue}${t.unit ? ` ${t.unit}` : ''}`
                                  : ''}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  );
                }

                if (sec.sectionId === 'repair_work') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                        <div className="sm:col-span-2">
                          <dt className="text-[#64748B]">Repair Summary</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.diagnosis.repairSummary)}
                          </dd>
                        </div>
                        <div className="sm:col-span-2">
                          <dt className="text-[#64748B]">Before / After Comparison</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.diagnosis.beforeAfterFindings)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Assigned Technician</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {orNotRecorded(passport.assignedTechnicianName)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#64748B]">Approved Tasks Completed</dt>
                          <dd className="text-[#0F172A] mt-0.5">
                            {passport.tasks.filter((t) => t.status === 'COMPLETED').length} /{' '}
                            {passport.tasks.length}
                          </dd>
                        </div>
                      </dl>
                    </section>
                  );
                }

                if (sec.sectionId === 'approved_parts') {
                  const taskRows = passport.tasks.map((t) => ({
                    taskId: t.id,
                    description: t.description,
                    issuedParts: t.issuedParts,
                    requiredParts: t.requiredParts,
                  }));
                  const hasAnyParts = taskRows.some(
                    (r) => r.issuedParts.length > 0 || r.requiredParts.length > 0,
                  );
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      {!hasAnyParts ? (
                        <p className="text-[12px] text-[#64748B]">
                          No parts required or issued for the approved tasks.
                        </p>
                      ) : (
                        <div className="space-y-2 text-[12px]">
                          {taskRows.map((row) => {
                            const partsList =
                              row.issuedParts.length > 0 ? row.issuedParts : row.requiredParts;
                            if (partsList.length === 0) return null;
                            const isPlanned = row.issuedParts.length === 0;
                            return (
                              <div
                                key={row.taskId}
                                className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE]"
                              >
                                <span className="font-medium text-[#0F172A]">
                                  {row.description}
                                </span>
                                <span className="font-mono text-[11px] text-[#334155]">
                                  {customerPreview && !reportLayout.showPartSkusToCustomer
                                    ? `${partsList.reduce((acc, p) => acc + p.qty, 0)} approved part unit(s)${isPlanned ? ' (planned)' : ' issued'}`
                                    : partsList
                                        .map(
                                          (p) =>
                                            `${p.sku} ×${p.qty}${isPlanned ? ' (planned)' : ''}`,
                                        )
                                        .join(', ')}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                }

                if (sec.sectionId === 'custom_fields') {
                  const visibleIntakeFields = (passport.intake.customFieldValues ?? []).filter(
                    (v) =>
                      v.type === 'PHOTO_ATTACHMENT' && !v.notApplicable
                        ? false
                        : isCustomFieldAllowedInReport(
                            v,
                            reportLayout,
                            customerPreview,
                            includeApprovedCustomFields,
                          ),
                  );
                  const visibleIntakeChecklist = (
                    passport.intake.customChecklistValues ?? []
                  ).filter((v) =>
                    isCustomChecklistAllowedInReport(
                      v,
                      reportLayout,
                      customerPreview,
                      includeApprovedCustomFields,
                    ),
                  );
                  const visibleDiagFields = (
                    passport.diagnosis.customDiagnosticValues ?? []
                  ).filter((v) =>
                    isCustomFieldAllowedInReport(
                      v,
                      reportLayout,
                      customerPreview,
                      includeApprovedCustomFields,
                    ),
                  );
                  const visiblePackages = (
                    passport.workshopSetup?.appliedServicePackages ?? []
                  ).filter((p) =>
                    customerPreview
                      ? includeApprovedCustomFields && p.customerReportEligible === true
                      : true,
                  );
                  const hasContent =
                    visibleIntakeFields.length > 0 ||
                    visibleIntakeChecklist.length > 0 ||
                    visibleDiagFields.length > 0 ||
                    visiblePackages.length > 0 ||
                    Boolean(passport.workshopSetup?.setupSeriesName && !customerPreview);

                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      {!hasContent ? (
                        <p className="text-[12px] text-[#64748B]">
                          {customerPreview
                            ? 'No customer-approved custom fields selected for display.'
                            : 'No workshop custom fields recorded on this job.'}
                        </p>
                      ) : (
                        <div className="space-y-3 text-[11.5px]">
                          {passport.workshopSetup?.setupSeriesName && !customerPreview && (
                            <div className="passport-no-print text-[11px] text-[#1E3A8A]">
                              Applied setup: {passport.workshopSetup.setupSeriesName}
                              {passport.workshopSetup.setupVersionNumber
                                ? ` · v${passport.workshopSetup.setupVersionNumber}`
                                : ''}
                            </div>
                          )}
                          {visiblePackages.length > 0 && (
                            <div className="text-[#334155]">
                              <span className="font-semibold text-[#0F172A]">
                                Service Packages:{' '}
                              </span>
                              {visiblePackages.map((p) => p.name).join(', ')}
                            </div>
                          )}
                          {visibleIntakeFields.length > 0 && (
                            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {visibleIntakeFields.map((val) => (
                                <div key={`intake-${val.fieldId}`}>
                                  <dt className="text-[#64748B]">{val.labelSnapshot}</dt>
                                  <dd className="text-[#0F172A] font-medium mt-0.5">
                                    {formatCustomFieldDisplayValue(val)}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          )}
                          {visibleDiagFields.length > 0 && (
                            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#DCE4EE]">
                              {visibleDiagFields.map((val) => (
                                <div key={`diag-${val.fieldId}`}>
                                  <dt className="text-[#64748B]">{val.labelSnapshot}</dt>
                                  <dd className="text-[#0F172A] font-medium mt-0.5">
                                    {formatCustomFieldDisplayValue(val)}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          )}
                          {visibleIntakeChecklist.length > 0 &&
                            (reportLayout.checklistPresentation === 'TABLE' ? (
                              <div className="overflow-x-auto pt-1 border-t border-[#DCE4EE]">
                                <table className="w-full text-left border-collapse text-[11px]">
                                  <thead>
                                    <tr className="border-b border-[#DCE4EE] text-[#64748B]">
                                      <th className="py-1 pr-2 font-medium">Custom Check</th>
                                      <th className="py-1 px-2 font-medium">Status</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#F1F5F9]">
                                    {visibleIntakeChecklist.map((chk) => (
                                      <tr key={chk.itemId}>
                                        <td className="py-1 pr-2 text-[#0F172A]">
                                          {chk.labelSnapshot}
                                        </td>
                                        <td className="py-1 px-2 font-mono font-medium text-[#0F172A]">
                                          {chk.status}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-1 border-t border-[#DCE4EE]">
                                {visibleIntakeChecklist.map((chk) => (
                                  <div
                                    key={chk.itemId}
                                    className="flex items-center justify-between gap-2 text-[#334155]"
                                  >
                                    <span>{chk.labelSnapshot}</span>
                                    <span className="font-mono font-medium text-[#0F172A]">
                                      {chk.status}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ))}
                        </div>
                      )}
                    </section>
                  );
                }

                if (sec.sectionId === 'intake_photos') {
                  const visiblePhotos = getVisibleIntakePhotos(
                    passport.intake.intakePhotoItems,
                    customerPreview,
                    includeApprovedCustomFields,
                    passport.reportTemplate ?? null,
                  );
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      {visiblePhotos.length === 0 ? (
                        <p className="text-[12px] text-[#64748B]">
                          {customerPreview
                            ? 'No customer-approved arrival photographs available for display.'
                            : 'No arrival photographs attached.'}
                        </p>
                      ) : (
                        <div className={reportLayout.intakePhotoGridClass}>
                          {visiblePhotos.map((item) => {
                            const stateKey = getIntakePhotoStateKey(item);
                            return (
                              <ProtectedPassportIntakePhoto
                                key={stateKey}
                                item={item}
                                compact={reportLayout.photoPresentation === 'COMPACT_LIST'}
                                imgState={intakeImageStates[stateKey]}
                                onImageDecodeError={() =>
                                  setIntakeImageStates((prev) => ({
                                    ...prev,
                                    [stateKey]: {
                                      status: 'error',
                                      url: null,
                                      error: 'Image failed to render or decode in browser.',
                                    },
                                  }))
                                }
                              />
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                }

                if (sec.sectionId === 'repair_evidence') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className="space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE4EE] pb-2">
                        <div>
                          <h2
                            className="text-[15px] font-semibold"
                            style={{ color: reportLayout.branding.secondaryColor }}
                          >
                            {sec.displayLabel}
                          </h2>
                          <p className="text-[12px] text-[#64748B]">
                            {passport.evidenceNotes.verificationScopeNote}
                          </p>
                        </div>
                      </div>

                      {passport.tasks.length === 0 ? (
                        <p className="text-[12px] text-[#64748B]">
                          No approved repair tasks recorded.
                        </p>
                      ) : (
                        <div className="space-y-4">
                          {passport.tasks.map((task) => {
                            const historyExpanded = expandedHistoryTasks.has(task.id);
                            const visibleAccepted = customerPreview
                              ? task.acceptedEvidence.filter(
                                  (ev) =>
                                    !ev.hasFile ||
                                    ev.integrity.status !== 'VERIFIED' ||
                                    selectedShareIds.has(ev.id),
                                )
                              : task.acceptedEvidence;

                            return (
                              <div
                                key={task.id}
                                className="passport-page-break-avoid rounded-xl border border-[#DCE4EE] overflow-hidden"
                              >
                                <div className="bg-[#F8FAFC] px-4 py-3 border-b border-[#DCE4EE] flex flex-wrap items-start justify-between gap-2">
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-[13px] text-[#0F172A]">
                                        {task.description}
                                      </span>
                                      <span className="font-mono text-[11px] text-[#334155]">
                                        {task.repairType}
                                      </span>
                                      <StatusBadge
                                        label={task.status === 'COMPLETED' ? 'Completed' : 'Pending'}
                                        tone={task.status === 'COMPLETED' ? 'success' : 'warning'}
                                      />
                                    </div>
                                    <div className="text-[12px] text-[#334155] mt-1">
                                      Work performed: {orNotRecorded(task.actualWork)}
                                    </div>
                                    <div className="text-[11px] text-[#64748B] mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                                      <span>
                                        Technician: {orNotRecorded(task.completedByName)}
                                      </span>
                                      <span>Completed: {formatDateTime(task.completedAt)}</span>
                                      <span>
                                        Parts issued:{' '}
                                        {task.issuedParts.length > 0
                                          ? customerPreview && !reportLayout.showPartSkusToCustomer
                                            ? `${task.issuedParts.reduce((a, p) => a + p.qty, 0)} unit(s)`
                                            : task.issuedParts
                                                .map((p) => `${p.sku} ×${p.qty}`)
                                                .join(', ')
                                          : task.requiredParts.length > 0
                                            ? customerPreview &&
                                              !reportLayout.showPartSkusToCustomer
                                              ? `${task.requiredParts.reduce((a, p) => a + p.qty, 0)} unit(s) (planned)`
                                              : task.requiredParts
                                                  .map((p) => `${p.sku} ×${p.qty} (planned)`)
                                                  .join(', ')
                                            : 'None required'}
                                      </span>
                                      {!customerPreview &&
                                        task.appliedPackageNames &&
                                        task.appliedPackageNames.length > 0 && (
                                          <span>
                                            Packages: {task.appliedPackageNames.join(', ')}
                                          </span>
                                        )}
                                    </div>
                                  </div>
                                </div>

                                <div className="p-4 space-y-3">
                                  {(() => {
                                    const visibleTaskFields = (task.customTaskValues ?? []).filter(
                                      (v) =>
                                        isCustomFieldAllowedInReport(
                                          v,
                                          reportLayout,
                                          customerPreview,
                                          includeApprovedCustomFields,
                                        ),
                                    );
                                    const visibleTaskChecks = (
                                      task.taskChecklistValues ?? []
                                    ).filter((v) =>
                                      isCustomChecklistAllowedInReport(
                                        v,
                                        reportLayout,
                                        customerPreview,
                                        includeApprovedCustomFields,
                                      ),
                                    );
                                    if (
                                      visibleTaskFields.length === 0 &&
                                      visibleTaskChecks.length === 0
                                    ) {
                                      return null;
                                    }
                                    return (
                                      <div className="rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] p-3 space-y-2 text-[11px]">
                                        <div className="font-semibold text-[#334155]">
                                          Per-Task Diagnostic &amp; Completion Details
                                        </div>
                                        {visibleTaskFields.length > 0 && (
                                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                            {visibleTaskFields.map((val) => (
                                              <div key={val.fieldId}>
                                                <dt className="text-[#64748B]">
                                                  {val.labelSnapshot}
                                                </dt>
                                                <dd className="text-[#0F172A] font-medium mt-0.5">
                                                  {formatCustomFieldDisplayValue(val)}
                                                </dd>
                                              </div>
                                            ))}
                                          </dl>
                                        )}
                                        {visibleTaskChecks.length > 0 && (
                                          <div className="space-y-1 pt-1 border-t border-[#DCE4EE]">
                                            {visibleTaskChecks.map((chk) => (
                                              <div
                                                key={chk.itemId}
                                                className="flex items-center justify-between gap-2"
                                              >
                                                <span className="text-[#334155]">
                                                  {chk.labelSnapshot}
                                                  {chk.note ? ` — ${chk.note}` : ''}
                                                </span>
                                                <span className="font-mono font-medium text-[#0F172A] shrink-0">
                                                  {chk.status}
                                                </span>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                  {visibleAccepted.length === 0 ? (
                                    <p className="text-[12px] text-[#64748B]">
                                      {customerPreview
                                        ? 'No evidence selected for customer sharing on this task.'
                                        : 'No accepted evidence records attached to this task.'}
                                    </p>
                                  ) : (
                                    <div className={reportLayout.photoGridClass}>
                                      {visibleAccepted.map((ev) => {
                                        const imgState = imageStates[ev.id];
                                        const TypeIcon =
                                          ev.requirementType === 'IMAGE_QUALITY'
                                            ? ImageIcon
                                            : ev.requirementType === 'PART_CODE'
                                              ? QrCode
                                              : ev.requirementType === 'REPORT_OCR'
                                                ? FileText
                                                : FileCheck2;

                                        const isBrokenFile =
                                          ev.hasFile && ev.integrity.status !== 'VERIFIED';

                                        return (
                                          <div
                                            key={ev.id}
                                            data-testid={`passport-evidence-${ev.id}`}
                                            className={`rounded-lg border p-3 space-y-2 ${
                                              isBrokenFile
                                                ? 'border-red-300 bg-red-50/70'
                                                : 'border-[#DCE4EE] bg-white'
                                            }`}
                                          >
                                            <div className="flex items-start justify-between gap-2">
                                              <div className="flex items-start gap-2 min-w-0">
                                                <TypeIcon
                                                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                                                    isBrokenFile
                                                      ? 'text-[#B91C1C]'
                                                      : 'text-[#155EEF]'
                                                  }`}
                                                  aria-hidden="true"
                                                />
                                                <div className="min-w-0">
                                                  <div className="text-[12px] font-semibold text-[#0F172A] leading-snug">
                                                    {ev.label}
                                                  </div>
                                                  <div className="text-[11px] text-[#64748B]">
                                                    {formatRequirementTypeLabel(ev.requirementType)}{' '}
                                                    · v{ev.version} ·{' '}
                                                    {formatDateTime(ev.uploadedAt)}
                                                  </div>
                                                </div>
                                              </div>
                                              <StatusBadge
                                                label={
                                                  isBrokenFile
                                                    ? ev.integrity.status === 'MISSING'
                                                      ? 'Missing'
                                                      : 'Hash Failed'
                                                    : 'Accepted'
                                                }
                                                tone={isBrokenFile ? 'error' : 'success'}
                                              />
                                            </div>

                                            {!customerPreview &&
                                              ev.hasFile &&
                                              ev.integrity.status === 'VERIFIED' && (
                                                <label className="passport-no-print flex items-center gap-2 text-[11px] text-[#334155] bg-[#F8FAFC] px-2.5 py-1.5 rounded border border-[#DCE4EE] cursor-pointer">
                                                  <input
                                                    type="checkbox"
                                                    checked={selectedShareIds.has(ev.id)}
                                                    onChange={() => toggleShareItem(ev.id)}
                                                  />
                                                  <span>Include in Customer Report Preview</span>
                                                </label>
                                              )}

                                            {ev.hasFile && (
                                              <div>
                                                {isBrokenFile ? (
                                                  <div className="p-3 rounded-lg bg-red-100/80 border border-red-300 text-[#B91C1C] text-[12px] flex items-start gap-2">
                                                    <XCircle
                                                      className="w-4 h-4 shrink-0 mt-0.5"
                                                      aria-hidden="true"
                                                    />
                                                    <div>
                                                      <div className="font-semibold">
                                                        Evidence unavailable / integrity check
                                                        failed
                                                      </div>
                                                      <div className="text-[11px] mt-0.5">
                                                        {ev.integrity.message}
                                                      </div>
                                                    </div>
                                                  </div>
                                                ) : imgState?.status === 'loaded' ? (
                                                  <div className="rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] p-1.5">
                                                    <img
                                                      src={imgState.url}
                                                      alt={`${ev.label} for ${passport.displayNumber}`}
                                                      onError={() =>
                                                        setImageStates((prev) => ({
                                                          ...prev,
                                                          [ev.id]: {
                                                            status: 'error',
                                                            url: null,
                                                            error:
                                                              'Image failed to render or decode in browser.',
                                                          },
                                                        }))
                                                      }
                                                      className={`passport-print-img w-full ${reportLayout.photoImageMaxHeightClass} object-contain rounded`}
                                                    />
                                                  </div>
                                                ) : imgState?.status === 'error' ? (
                                                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-[#B91C1C] text-[12px]">
                                                    Evidence preview failed to load ({imgState.error})
                                                  </div>
                                                ) : (
                                                  <div className="h-28 rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] flex items-center justify-center text-[11px] text-[#64748B]">
                                                    Loading authorized preview...
                                                  </div>
                                                )}
                                              </div>
                                            )}

                                            <EvidenceMetricsList ev={ev} />

                                            <p className="text-[11px] text-[#334155] leading-relaxed">
                                              {ev.reason}
                                            </p>
                                            {ev.hasFile && ev.integrity.status === 'VERIFIED' && (
                                              <div className="text-[10px] font-mono text-[#15803D] flex items-center gap-1">
                                                <CheckCircle2
                                                  className="w-3 h-3 shrink-0"
                                                  aria-hidden="true"
                                                />
                                                <span>
                                                  SHA-256 verified against stored delivery record
                                                </span>
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {!customerPreview && task.attemptHistory.length > 0 && (
                                    <div className="passport-no-print pt-2 border-t border-dashed border-[#DCE4EE]">
                                      <button
                                        type="button"
                                        data-testid={`passport-history-toggle-${task.id}`}
                                        onClick={() => toggleTaskHistory(task.id)}
                                        className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#334155] hover:text-[#0F172A]"
                                      >
                                        {historyExpanded ? (
                                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                        ) : (
                                          <ChevronRight
                                            className="w-3.5 h-3.5"
                                            aria-hidden="true"
                                          />
                                        )}
                                        <span>
                                          Staff-Only Attempt History ({task.attemptHistory.length}{' '}
                                          rejected / superseded)
                                        </span>
                                      </button>
                                      {historyExpanded && (
                                        <div className="mt-2 space-y-2">
                                          {task.attemptHistory.map((ev) => (
                                            <div
                                              key={ev.id}
                                              data-testid={`passport-attempt-${ev.id}`}
                                              className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] text-[11px] space-y-1"
                                            >
                                              <div className="flex flex-wrap items-center justify-between gap-2">
                                                <span className="font-semibold text-[#0F172A]">
                                                  {ev.label} · v{ev.version}
                                                </span>
                                                <StatusBadge
                                                  label={
                                                    ev.validationStatus === 'FAILED'
                                                      ? 'Rejected Attempt (Not Accepted Proof)'
                                                      : 'Superseded Attempt'
                                                  }
                                                  tone={
                                                    ev.validationStatus === 'FAILED'
                                                      ? 'error'
                                                      : 'neutral'
                                                  }
                                                />
                                              </div>
                                              <div className="text-[#334155]">{ev.reason}</div>
                                              <div className="text-[#64748B] font-mono">
                                                Uploaded {formatDateTime(ev.uploadedAt)} by{' '}
                                                {orNotRecorded(ev.uploadedByName)}
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                }

                if (sec.sectionId === 'independent_qc') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      {!passport.qc ? (
                        <p className="text-[12px] text-[#64748B]">
                          Not recorded — no independent QC snapshot is attached to this job card.
                        </p>
                      ) : (
                        <dl className="space-y-2 text-[12px]">
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-[#64748B]">Decision at Delivery</dt>
                            <dd>
                              <StatusBadge
                                label={
                                  passport.qc.decision === 'APPROVED' ? 'Approved' : 'Rejected'
                                }
                                tone={passport.qc.decision === 'APPROVED' ? 'success' : 'error'}
                              />
                            </dd>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <dt className="text-[#64748B]">Inspector</dt>
                              <dd className="font-medium text-[#0F172A] mt-0.5">
                                {orNotRecorded(passport.qc.reviewerName)} (
                                {formatRoleLabel(passport.qc.reviewerRole)})
                              </dd>
                            </div>
                            <div>
                              <dt className="text-[#64748B]">Reviewed At</dt>
                              <dd className="font-mono text-[#0F172A] mt-0.5">
                                {formatDateTime(passport.qc.reviewedAt)}
                              </dd>
                            </div>
                          </div>
                          <div>
                            <dt className="text-[#64748B]">Physical Inspection Attestation</dt>
                            <dd className="text-[#0F172A] mt-0.5">
                              {passport.qc.physicalInspectionConfirmed
                                ? 'Confirmed by independent inspector'
                                : 'Not confirmed'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[#64748B]">Inspector Notes</dt>
                            <dd className="text-[#0F172A] mt-0.5">
                              {orNotRecorded(passport.qc.notes)}
                            </dd>
                          </div>
                        </dl>
                      )}
                      <p className="text-[11px] text-[#64748B] pt-2 border-t border-[#DCE4EE]">
                        {passport.evidenceNotes.deliveryEvidenceCaveat}
                      </p>
                    </section>
                  );
                }

                if (sec.sectionId === 'billing_summary') {
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      {!passport.billing ? (
                        <p className="text-[12px] text-[#64748B]">
                          Not recorded — no invoice has been issued yet.
                        </p>
                      ) : (
                        <div className="space-y-2.5 text-[12px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-[#0F172A]">
                              {passport.billing.invoiceNumber}
                            </span>
                            <StatusBadge
                              label={
                                passport.billing.paymentStatus === 'PAID'
                                  ? passport.billing.syntheticManualPayment
                                    ? 'Paid (Demo)'
                                    : 'Paid'
                                  : 'Unpaid'
                              }
                              tone={
                                passport.billing.paymentStatus === 'PAID' ? 'success' : 'warning'
                              }
                            />
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-[11px]">
                              <thead>
                                <tr className="border-b border-[#DCE4EE] text-[#64748B]">
                                  <th className="py-1 pr-2 font-medium">Item</th>
                                  <th className="py-1 px-2 font-medium text-right">Labour</th>
                                  <th className="py-1 px-2 font-medium text-right">Parts</th>
                                  <th className="py-1 pl-2 font-medium text-right">Total</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#F1F5F9]">
                                {passport.billing.items.map((item, idx) => (
                                  <tr key={idx}>
                                    <td className="py-1.5 pr-2 text-[#0F172A]">
                                      {item.description}
                                    </td>
                                    <td className="py-1.5 px-2 font-mono text-right tabular-nums">
                                      {formatPaise(item.labourPaise)}
                                    </td>
                                    <td className="py-1.5 px-2 font-mono text-right tabular-nums">
                                      {formatPaise(item.partsTotalPaise)}
                                    </td>
                                    <td className="py-1.5 pl-2 font-mono font-medium text-right tabular-nums">
                                      {formatPaise(item.lineTotalPaise)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                              <tfoot>
                                <tr className="border-t border-[#DCE4EE] font-semibold text-[#0F172A]">
                                  <td colSpan={3} className="py-1.5 pr-2 text-right">
                                    Grand Total
                                  </td>
                                  <td className="py-1.5 pl-2 font-mono text-right tabular-nums">
                                    {formatPaise(passport.billing.totalPaise)}
                                  </td>
                                </tr>
                              </tfoot>
                            </table>
                          </div>
                          <div className="text-[11px] text-[#334155]">
                            Payment mode:{' '}
                            <span className="font-medium text-[#0F172A]">
                              {passport.billing.paymentMethod
                                ? formatPaymentMethodLabel(passport.billing.paymentMethod)
                                : 'Not recorded'}
                            </span>
                            {passport.billing.paidAt
                              ? ` · Settled ${formatDateTime(passport.billing.paidAt)}`
                              : ''}
                          </div>
                        </div>
                      )}

                      {passport.delivery && (
                        <div className="pt-2 border-t border-[#DCE4EE] space-y-1.5 text-[12px]">
                          <div className="text-[#0F172A]">
                            <span className="font-semibold">Handover: </span>
                            {passport.delivery.confirmation}
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            Released {formatDateTime(passport.delivery.timestamp)} by{' '}
                            {orNotRecorded(passport.delivery.releaseApprovedByName)} (
                            {formatRoleLabel(passport.delivery.releaseApprovedRole)})
                          </div>
                          {passport.delivery.handoverChecklist.length > 0 &&
                            (reportLayout.checklistPresentation === 'TABLE' ? (
                              <div className="overflow-x-auto pt-1">
                                <table className="w-full text-left border-collapse text-[11px]">
                                  <thead>
                                    <tr className="border-b border-[#DCE4EE] text-[#64748B]">
                                      <th className="py-1 pr-2 font-medium">Handover Item</th>
                                      <th className="py-1 px-2 font-medium">Checked</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#F1F5F9]">
                                    {passport.delivery.handoverChecklist.map((hc, idx) => (
                                      <tr key={idx}>
                                        <td className="py-1 pr-2 text-[#0F172A]">{hc.item}</td>
                                        <td className="py-1 px-2 font-mono text-[#0F172A]">
                                          {hc.checked ? 'YES' : 'NO'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-[#334155] pt-1">
                                {passport.delivery.handoverChecklist.map((hc, idx) => (
                                  <li key={idx} className="flex items-center gap-1.5">
                                    <CheckCircle2
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        hc.checked ? 'text-[#15803D]' : 'text-slate-400'
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <span>{hc.item}</span>
                                  </li>
                                ))}
                              </ul>
                            ))}
                        </div>
                      )}
                    </section>
                  );
                }

                if (sec.sectionId === 'customer_instructions') {
                  if (
                    !brandingConfig?.customerInstructions &&
                    !brandingConfig?.warrantyNotes &&
                    (passport.delivery?.serviceRecommendations?.length ?? 0) === 0 &&
                    customerPreview
                  ) {
                    return null;
                  }
                  return (
                    <section
                      key={sec.sectionId}
                      data-report-section={sec.sectionId}
                      data-report-section-label={sec.displayLabel}
                      className={cardClass}
                    >
                      {sectionHeader}
                      {brandingConfig?.customerInstructions && (
                        <p className="text-[12px] text-[#0F172A]">
                          {brandingConfig.customerInstructions}
                        </p>
                      )}
                      {brandingConfig?.warrantyNotes && (
                        <p className="text-[12px] text-[#334155]">
                          <strong>Warranty:</strong> {brandingConfig.warrantyNotes}
                        </p>
                      )}
                      {(passport.delivery?.serviceRecommendations?.length ?? 0) > 0 && (
                        <ul className="list-disc list-inside text-[12px] text-[#334155] space-y-0.5">
                          {passport.delivery!.serviceRecommendations.map((rec, idx) => (
                            <li key={idx}>{rec}</li>
                          ))}
                        </ul>
                      )}
                      {!brandingConfig?.customerInstructions &&
                        !brandingConfig?.warrantyNotes &&
                        (passport.delivery?.serviceRecommendations?.length ?? 0) === 0 && (
                          <p className="text-[12px] text-[#64748B]">Not recorded</p>
                        )}
                    </section>
                  );
                }

                return null;
              })}

              {/* 8. Follow-Up & Missing Data Disclosures */}
              <section className="passport-page-break-avoid rounded-xl border border-[#DCE4EE] p-4 space-y-2.5 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE4EE] pb-2">
                  <h2 className="text-[14px] font-semibold text-[#0F172A]">
                    Post-Delivery Follow-Up Status
                  </h2>
                  {!customerPreview && passport.followUp.repeatCaseStatus && (
                    <span className="passport-no-print font-mono text-[11px] text-[#334155]">
                      Knowledge Case {passport.followUp.repeatCaseStatus.caseId} ·{' '}
                      {passport.followUp.repeatCaseStatus.repeatComplaint
                        ? 'Repeat Flagged (Under Review)'
                        : `${passport.followUp.repeatCaseStatus.qualityStatus} · ${passport.followUp.repeatCaseStatus.indexStatus}`}
                    </span>
                  )}
                </div>

                {passport.followUp.latestFeedback ? (
                  <div className="text-[#0F172A]">
                    <span className="font-medium">Latest customer feedback: </span>
                    {passport.followUp.latestFeedback.rating
                      ? `${passport.followUp.latestFeedback.rating}/5 · `
                      : ''}
                    {passport.followUp.latestFeedback.comment} (
                    {formatRecurringStatusLabel(
                      passport.followUp.latestFeedback.recurringComplaintStatus,
                    )}
                    {passport.followUp.latestFeedback.followUpDate
                      ? ` · Follow-up date: ${passport.followUp.latestFeedback.followUpDate}`
                      : ''}
                    )
                  </div>
                ) : (
                  <div className="text-[#64748B]">No post-delivery feedback recorded yet.</div>
                )}

                {!customerPreview && passport.followUp.repeatCaseStatus?.repeatComplaint && (
                  <div className="passport-no-print p-2.5 rounded-lg bg-red-50 border border-red-200 text-[#991B1B] space-y-0.5">
                    <div className="font-semibold">
                      Knowledge Case {passport.followUp.repeatCaseStatus.caseId} Excluded (UNDER_REVIEW)
                    </div>
                    {passport.followUp.repeatCaseStatus.repeatFlagReason && (
                      <div>Reason: {passport.followUp.repeatCaseStatus.repeatFlagReason}</div>
                    )}
                    {passport.followUp.repeatCaseStatus.flaggedAt && (
                      <div className="text-[11px] font-mono">
                        Flagged at {formatDateTime(passport.followUp.repeatCaseStatus.flaggedAt)}
                      </div>
                    )}
                  </div>
                )}

                {passport.followUp.linkedFollowUpJobs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[#0F172A]">Linked Subsequent Visits</div>
                    <ul className="space-y-1.5">
                      {passport.followUp.linkedFollowUpJobs.map((lj) => (
                        <li
                          key={lj.jobId}
                          className="flex flex-col gap-1 p-2.5 rounded bg-[#F8FAFC] border border-[#DCE4EE]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              <strong className="font-mono">{lj.displayNumber}</strong> · {lj.complaint}{' '}
                              <span className="text-[#64748B]">({formatStageLabel(lj.stage)})</span>
                            </span>
                            {onOpenJob && !customerPreview && (
                              <button
                                type="button"
                                onClick={() => onOpenJob(lj.jobId)}
                                className="passport-no-print text-[#155EEF] font-medium hover:underline"
                              >
                                Open Job →
                              </button>
                            )}
                          </div>
                          {!customerPreview && (
                            <div className="passport-no-print text-[11px] text-[#334155]">
                              {lj.repeatAssessment ? (
                                <span>
                                  Manager assessment:{' '}
                                  <strong>
                                    {lj.repeatAssessment.outcome === 'CONFIRMED_REPEAT'
                                      ? 'Confirmed Repeat Repair'
                                      : lj.repeatAssessment.outcome === 'DIFFERENT_FAULT'
                                        ? 'Different Fault'
                                        : 'Inconclusive'}
                                  </strong>{' '}
                                  ({formatDateOnly(lj.repeatAssessment.assessedAt)} ·{' '}
                                  {lj.repeatAssessment.assessedByName})
                                  {lj.repeatAssessment.flaggedCaseId
                                    ? ` · Flagged ${lj.repeatAssessment.flaggedCaseId}`
                                    : ''}
                                  {' — '}
                                  {lj.repeatAssessment.reason}
                                </span>
                              ) : (
                                <span className="text-[#64748B]">
                                  Manager repeat assessment: Pending / Unassessed
                                </span>
                              )}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {passport.missingDataFields.length > 0 && (
                  <div className="text-[11px] text-[#64748B] pt-1 border-t border-[#DCE4EE]">
                    <strong>Fields not recorded on this job:</strong>{' '}
                    {passport.missingDataFields.join(', ')}.
                  </div>
                )}
              </section>

              {/* Customer Instructions & Warranty Notes are rendered in configured order via customer_instructions section above */}

              {/* Phase 7: Audited Amendments (never mutates original frozen report) */}
              {((passport.amendments?.length ?? 0) > 0 ||
                (!customerPreview &&
                  passport.reportMeta?.issuanceMode === 'FROZEN_ISSUED_SNAPSHOT')) && (
                <section
                  data-testid="passport-amendments-section"
                  className="passport-page-break-avoid rounded-xl border border-[#DCE4EE] p-4 space-y-3 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE4EE] pb-2">
                    <h2 className="text-[14px] font-semibold text-[#0F172A]">
                      Audited Report Amendments
                    </h2>
                    {!customerPreview &&
                      passport.reportMeta?.issuanceMode === 'FROZEN_ISSUED_SNAPSHOT' && (
                        <button
                          type="button"
                          onClick={() => setAmendmentOpen((v) => !v)}
                          className="passport-no-print px-2.5 py-1 text-[11.5px] font-semibold rounded-lg border border-[#CBD5E1] text-[#0B1930] hover:bg-slate-50"
                        >
                          {amendmentOpen ? 'Cancel' : 'Record Amendment'}
                        </button>
                      )}
                  </div>

                  {amendmentNotice && (
                    <div
                      className={`p-2.5 rounded-lg border text-[12px] ${
                        amendmentNotice.kind === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-900'
                      }`}
                    >
                      {amendmentNotice.text}
                    </div>
                  )}

                  {amendmentOpen && !customerPreview && (
                    <form
                      onSubmit={(e) => void handleRecordAmendment(e)}
                      className="passport-no-print space-y-2.5 bg-[#F8FAFC] border border-[#DCE4EE] rounded-lg p-3"
                    >
                      <div className="text-[11px] text-[#475569]">
                        Amendments create a separate audited record linked to{' '}
                        <span className="font-mono font-semibold">
                          {passport.reportMeta?.reportNumber}
                        </span>
                        . The original issued snapshot is never overwritten.
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={amendmentType}
                          onChange={(e) =>
                            setAmendmentType(
                              e.target.value as
                                | 'TYPO_CORRECTION'
                                | 'CLARIFICATION'
                                | 'INSTRUCTION_UPDATE'
                                | 'DATA_ADDENDUM',
                            )
                          }
                          className="h-9 px-2.5 rounded-lg border border-[#CBD5E1] text-[12px] bg-white"
                        >
                          <option value="CLARIFICATION">Clarification</option>
                          <option value="TYPO_CORRECTION">Typo Correction</option>
                          <option value="INSTRUCTION_UPDATE">Instruction Update</option>
                          <option value="DATA_ADDENDUM">Data Addendum</option>
                        </select>
                        <input
                          type="text"
                          value={amendmentSummary}
                          onChange={(e) => setAmendmentSummary(e.target.value)}
                          placeholder="Short amendment summary"
                          className="h-9 px-2.5 rounded-lg border border-[#CBD5E1] text-[12px]"
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={amendmentReason}
                        onChange={(e) => setAmendmentReason(e.target.value)}
                        placeholder="Mandatory reason for this audited amendment"
                        className="w-full px-2.5 py-2 rounded-lg border border-[#CBD5E1] text-[12px]"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={amendmentBusy}
                          className="px-3 py-1.5 rounded-lg bg-[#0B1930] text-white text-[12px] font-semibold disabled:opacity-50"
                        >
                          {amendmentBusy ? 'Recording...' : 'Save Audited Amendment'}
                        </button>
                      </div>
                    </form>
                  )}

                  {(passport.amendments?.length ?? 0) === 0 ? (
                    <p className="text-[#64748B]">
                      No post-issuance amendments recorded for this report.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#E2E8F0]">
                      {passport.amendments!.map((amd) => (
                        <li key={amd.id} className="py-2 space-y-0.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F172A]">
                              <span className="font-mono">{amd.amendmentNumber}</span> ·{' '}
                              {amd.summary}
                            </span>
                            <span className="text-[11px] font-mono text-[#64748B]">
                              {amd.amendmentType.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="text-[#334155]">Reason: {amd.reason}</div>
                          <div className="text-[11px] text-[#64748B]">
                            By {amd.createdByName} ({formatRoleLabel(amd.createdByRole)}) ·{' '}
                            {formatDateTime(amd.createdAt)} · Linked to{' '}
                            <span className="font-mono">{amd.originalReportNumber}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {/* Phase 7: Current Addendum Banner (separates post-delivery updates from frozen facts) */}
              {passport.currentAddendum?.hasPostDeliveryUpdates && (
                <section
                  data-testid="passport-current-addendum"
                  className="passport-page-break-avoid rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-[12px] text-amber-950 space-y-1"
                >
                  <div className="font-semibold">
                    Current Post-Delivery Addendum — Separate from Frozen Repair Facts
                  </div>
                  <div>{passport.currentAddendum.note}</div>
                  {passport.currentAddendum.latestFollowUpSummary && (
                    <div>
                      <strong>Status:</strong> {passport.currentAddendum.latestFollowUpSummary}
                    </div>
                  )}
                </section>
              )}

              {/* Print footer note */}
              <footer className="text-[11px] text-[#64748B] flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0]">
                <span>
                  {brandingConfig?.footerNote ||
                    (passport.syntheticDemo
                      ? 'Synthetic demonstration record — not an official OEM or mechanical safety certificate.'
                      : 'Z Auto verified service record.')}
                </span>
                {!customerPreview && (
                  <span className="passport-no-print font-mono">
                    Staff audit count: {passport.staffOnly.auditLogsCount} · Attempts:{' '}
                    {passport.staffOnly.totalAttemptCount} ({passport.staffOnly.rejectedOrSupersededCount}{' '}
                    rejected/superseded)
                  </span>
                )}
              </footer>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
