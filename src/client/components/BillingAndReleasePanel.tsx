import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  CreditCard,
  FileText,
  RefreshCw,
  ShieldCheck,
  Truck,
  XCircle,
} from 'lucide-react';
import { api, ApiError, formatPaise } from '../api';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import { RepairPassportModal } from './RepairPassportModal';
import type { JobUpdateMeta } from './EvidenceAndQcPanel';
import {
  InlineAlert,
  SectionCard,
  StatusBadge,
  TechnicalDetails,
} from '../ui/components';
import { AuthorizedLogoPreview } from '../ui/BrandingLogo';
import {
  formatPaymentMethodLabel,
  formatRecurringStatusLabel,
  formatRoleLabel,
  formatStageLabel,
} from '../ui/labels';
import type {
  DemoAccountSummary,
  HandoverChecklistItem,
  JobDetailResponse,
  JobTab,
  PaymentMethod,
  PublicUser,
  RecurringComplaintStatus,
  ReleaseGateStatus,
} from '../../shared/types';

const DEFAULT_HANDOVER_CHECKLIST: HandoverChecklistItem[] = [
  { item: 'Keys and vehicle documents returned', checked: true },
  { item: 'Completed work & invoice breakdown explained', checked: true },
  { item: 'Payment receipt handed over', checked: true },
  { item: 'Final exterior walkaround completed with customer', checked: true },
];

interface BillingAndReleasePanelProps {
  detail: JobDetailResponse;
  user: PublicUser;
  demoMode?: boolean;
  demoAccounts?: DemoAccountSummary[];
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  effectiveBranding?: import('../../shared/types').ResolvedReportBranding | null;
  onJobUpdated: (updated: JobDetailResponse, notice: string, meta?: JobUpdateMeta) => void;
  onStartFollowUpBooking?: (prefill: import('../../shared/types').FollowUpBookingPrefill) => void;
}

const RELEASE_CHECK_LABELS: Array<{
  key: keyof ReleaseGateStatus['checks'];
  label: string;
}> = [
  { key: 'approvedEstimateValid', label: 'Current customer-approved estimate verified' },
  { key: 'allTasksCompleted', label: 'All approved repair tasks completed' },
  { key: 'mandatoryEvidencePassed', label: 'Mandatory non-QC evidence requirements passed' },
  { key: 'evidenceIntegrityValid', label: 'Live SHA-256 evidence file integrity verified' },
  {
    key: 'qcApprovalValid',
    label: 'Independent QC approval matches current estimate & evidence',
  },
  { key: 'noOutstandingRework', label: 'No outstanding rework or rejected requirements' },
  { key: 'invoiceAndPaymentValid', label: 'Matching persistent invoice & completed payment' },
  { key: 'stagePaid', label: 'Job stage settled as Payment Settled' },
];

export function BillingAndReleasePanel({
  detail,
  user,
  demoMode = false,
  demoAccounts = [],
  switchingRole = false,
  onSwitchDemoRole,
  effectiveBranding = null,
  onJobUpdated,
  onStartFollowUpBooking,
}: BillingAndReleasePanelProps) {
  const {
    job,
    vehicle,
    invoice,
    delivery,
    feedback,
    publishedCase,
    releaseStatus,
    priorVehicleJobs,
  } = detail;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liveGate, setLiveGate] = useState<ReleaseGateStatus>(releaseStatus);
  const [checkingGate, setCheckingGate] = useState(false);
  const [passportOpen, setPassportOpen] = useState(false);

  // Payment form
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('MANUAL_DEMO_UPI');
  const [paymentReference, setPaymentReference] = useState(
    `DEMO-PAY-${job.displayNumber}`,
  );

  // Release form
  const [releaseConfirmation, setReleaseConfirmation] = useState(
    `Customer handover verified for ${vehicle.registration}`,
  );
  const [outcomeSummary, setOutcomeSummary] = useState('');
  const [handoverChecklist, setHandoverChecklist] = useState<HandoverChecklistItem[]>(
    DEFAULT_HANDOVER_CHECKLIST.map((h) => ({ ...h })),
  );
  const [serviceRecommendationsText, setServiceRecommendationsText] = useState('');

  // Repeat complaint form (MANAGER)
  const selectablePriorJobs = priorVehicleJobs.filter((pj) => pj.id !== job.id);
  const [repeatPrevJobId, setRepeatPrevJobId] = useState(
    job.repeatOfJobId ?? selectablePriorJobs[0]?.id ?? '',
  );
  const [repeatReason, setRepeatReason] = useState('');

  // Customer feedback form
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackRating, setFeedbackRating] = useState<string>('5');
  const [followUpDate, setFollowUpDate] = useState('');
  const [recurringStatus, setRecurringStatus] = useState<RecurringComplaintStatus>('NONE');
  const [feedbackRepeat, setFeedbackRepeat] = useState(false);

  useEffect(() => {
    setLiveGate(detail.releaseStatus);
    if (
      !repeatPrevJobId &&
      (detail.job.repeatOfJobId || detail.priorVehicleJobs.length > 0)
    ) {
      setRepeatPrevJobId(
        detail.job.repeatOfJobId ?? detail.priorVehicleJobs[0]?.id ?? '',
      );
    }
  }, [detail, repeatPrevJobId]);

  const canBilling = ['BILLING', 'MANAGER'].includes(user.role);
  const canRelease = ['ADVISOR', 'BILLING', 'MANAGER'].includes(user.role);
  const canFeedback = ['ADVISOR', 'MANAGER', 'BILLING'].includes(user.role);
  const canRetryIndex = ['ADVISOR', 'BILLING', 'MANAGER', 'ADMIN'].includes(user.role);
  const isManager = user.role === 'MANAGER';

  const isDeliveredOrClosed = ['DELIVERED', 'CLOSED'].includes(job.stage);

  async function handleRefreshGate() {
    setCheckingGate(true);
    setError(null);
    try {
      const res = await api.getReleaseStatus(job.id);
      setLiveGate(res.releaseStatus);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Failed to verify release gate status',
      );
    } finally {
      setCheckingGate(false);
    }
  }

  async function handleGenerateInvoice() {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.createInvoice(job.id, {
        expectedRevision: job.revision,
        estimateVersion: job.estimate?.version,
      });
      onJobUpdated(
        updated,
        `Generated invoice ${updated.invoice?.invoiceNumber ?? ''} for ${formatPaise(updated.invoice?.totalPaise ?? 0)}.`,
        {
          tone: 'success',
          completedAction: 'INVOICE_GENERATED',
          subtitle: `Invoice ${updated.invoice?.invoiceNumber ?? ''} (${formatPaise(updated.invoice?.totalPaise ?? 0)}) has been issued.`,
        },
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to generate invoice',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!invoice) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.recordPayment(job.id, {
        expectedRevision: job.revision,
        invoiceId: invoice.id,
        estimateVersion: invoice.estimateVersion,
        amountPaise: invoice.totalPaise,
        paymentMethod,
        paymentReference: paymentReference.trim(),
      });
      onJobUpdated(
        updated,
        `Recorded manual demo settlement (${formatPaymentMethodLabel(paymentMethod)}) for ${invoice.invoiceNumber}.`,
        {
          tone: 'success',
          completedAction: 'PAYMENT_RECORDED',
          subtitle: `${formatPaise(invoice.totalPaise)} settled via ${formatPaymentMethodLabel(paymentMethod)}.`,
        },
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to record payment',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseVehicle(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const recommendations = serviceRecommendationsText
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await api.releaseVehicle(job.id, {
        expectedRevision: job.revision,
        confirmation: releaseConfirmation.trim() || undefined,
        outcomeSummary: outcomeSummary.trim() || undefined,
        handoverChecklist,
        serviceRecommendations: recommendations.length > 0 ? recommendations : undefined,
      });
      const indexNote =
        updated.publishedCase?.indexStatus === 'INDEXED'
          ? `Verified case ${updated.publishedCase.id} indexed with BGE-small.`
          : updated.publishedCase
            ? `Case ${updated.publishedCase.id} saved with indexStatus=${updated.publishedCase.indexStatus} (retry available).`
            : 'Delivered.';
      onJobUpdated(
        updated,
        `Vehicle released & delivered (${updated.delivery?.id ?? ''}). ${indexNote}`,
        {
          tone: 'success',
          completedAction: 'VEHICLE_RELEASED',
          subtitle: `Delivery ${updated.delivery?.id ?? ''} confirmed. ${indexNote}`,
        },
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`);
        void handleRefreshGate();
      } else {
        setError('Vehicle release failed');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryIndex() {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.retryKnowledgeIndex(job.id);
      onJobUpdated(
        updated,
        `Successfully indexed published repair case ${updated.publishedCase?.id ?? ''} into Collective Repair Intelligence.`,
        {
          tone: 'success',
          completedAction: 'INDEX_RETRIED',
          subtitle: `Published repair case ${updated.publishedCase?.id ?? ''} is now indexed for similarity lookup.`,
        },
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Knowledge case indexing retry failed',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRepeat(e: FormEvent) {
    e.preventDefault();
    if (!repeatPrevJobId || !repeatReason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.confirmRepeatComplaint(job.id, {
        expectedRevision: job.revision,
        previousJobId: repeatPrevJobId,
        reason: repeatReason.trim(),
      });
      setRepeatReason('');
      onJobUpdated(
        updated,
        updated.flaggedCase
          ? `Confirmed repeat complaint and flagged prior case ${updated.flaggedCase.id} as UNDER_REVIEW (excluded from retrieval).`
          : 'Linked job as repeat complaint.',
        {
          tone: 'warning',
          completedAction: 'REPEAT_CONFIRMED',
          subtitle: updated.flaggedCase
            ? `Prior case ${updated.flaggedCase.id} flagged UNDER_REVIEW and excluded from similarity retrieval.`
            : 'Job linked as a repeat complaint.',
        },
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Failed to confirm repeat complaint',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitFeedback(e: FormEvent) {
    e.preventDefault();
    if (!feedbackComment.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const parsedRating = Number(feedbackRating);
      const repeatConfirmed =
        isManager && (feedbackRepeat || recurringStatus === 'CONFIRMED_REPEAT');
      const effectiveStatus: RecurringComplaintStatus = repeatConfirmed
        ? 'CONFIRMED_REPEAT'
        : recurringStatus === 'CONFIRMED_REPEAT'
          ? 'MONITORING'
          : recurringStatus;
      const updated = await api.submitJobFeedback(job.id, {
        expectedRevision: job.revision,
        comment: feedbackComment.trim(),
        rating: Number.isInteger(parsedRating) ? parsedRating : undefined,
        followUpDate: followUpDate.trim() || null,
        recurringComplaintStatus: effectiveStatus,
        repeatComplaint: repeatConfirmed,
        previousJobId:
          repeatConfirmed && repeatPrevJobId ? repeatPrevJobId : undefined,
      });
      setFeedbackComment('');
      setFollowUpDate('');
      setRecurringStatus('NONE');
      setFeedbackRepeat(false);
      onJobUpdated(updated, 'Recorded post-delivery customer follow-up feedback.', {
        tone: 'success',
        completedAction: 'FEEDBACK_RECORDED',
        subtitle: 'Post-delivery customer feedback has been logged on the vehicle history.',
      });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Failed to record follow-up feedback',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && <InlineAlert tone="error">{error}</InlineAlert>}

      {/* 1. Billing & Payment */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div id="section-invoice" className="lg:col-span-7 scroll-mt-20">
          <SectionCard
            title="Billing & Invoice"
          subtitle={
            effectiveBranding
              ? `${effectiveBranding.config.displayWorkshopName}${effectiveBranding.config.contactPhone ? ` · ${effectiveBranding.config.contactPhone}` : ''} · Calculated in exact integer paise`
              : 'Calculated in exact integer paise from the approved estimate'
          }
          headerRight={
            invoice ? (
              <StatusBadge
                label={`${invoice.invoiceNumber} · ${invoice.paymentStatus === 'PAID' ? 'Paid' : 'Unpaid'}`}
                tone={invoice.paymentStatus === 'PAID' ? 'success' : 'warning'}
              />
            ) : (
              <StatusBadge label="Not Generated" tone="neutral" />
            )
          }
        >
          {!invoice ? (
            <div className="space-y-4 text-[13px]">
              <p className="text-[#334155]">
                Invoices are generated directly from the active approved estimate (
                {job.estimate
                  ? `v${job.estimate.version} · ${formatPaise(job.estimate.totalPaise)}`
                  : 'no approved estimate'}
                ) once independent QC approval is complete.
              </p>
              {canBilling ? (
                <button
                  type="button"
                  disabled={busy || job.stage !== 'QC_PASSED'}
                  onClick={() => void handleGenerateInvoice()}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Generate Invoice from Estimate v{job.estimate?.version ?? '—'}</span>
                </button>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[#334155]">
                    Requires Billing Officer or Workshop Manager once QC is approved.
                  </p>
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={['BILLING', 'MANAGER']}
                    branchId={job.branchId}
                    targetJobTab="history"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4 text-[13px]">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] text-[#334155]">
                      <th className="py-2.5 pr-3 font-medium">Task</th>
                      <th className="py-2.5 px-3 font-medium text-right">Labour</th>
                      <th className="py-2.5 px-3 font-medium text-right">Parts</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE4EE]">
                    {invoice.items.map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-[#0F172A]">{item.description}</div>
                          <div className="font-mono text-[12px] text-[#334155]">
                            {item.repairType}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#334155]">
                          {formatPaise(item.labourPaise)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#334155]">
                          {formatPaise(item.partsTotalPaise)}
                        </td>
                        <td className="py-2.5 pl-3 font-mono tabular-nums text-right font-semibold text-[#0F172A]">
                          {formatPaise(item.lineTotalPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <dl className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] space-y-2">
                <div className="flex justify-between">
                  <dt className="text-[#334155]">Estimate Version</dt>
                  <dd className="font-mono text-[#0F172A]">v{invoice.estimateVersion}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#334155]">Labour Subtotal</dt>
                  <dd className="font-mono tabular-nums text-[#0F172A]">
                    {formatPaise(invoice.labourTotalPaise)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#334155]">Parts Subtotal</dt>
                  <dd className="font-mono tabular-nums text-[#0F172A]">
                    {formatPaise(invoice.partsTotalPaise)}
                  </dd>
                </div>
                <div className="flex justify-between pt-2 border-t border-[#DCE4EE] text-[15px] font-semibold">
                  <dt className="text-[#0F172A]">Invoice Total</dt>
                  <dd className="font-mono tabular-nums text-[#0F172A]">
                    {formatPaise(invoice.totalPaise)}
                  </dd>
                </div>
              </dl>
            </div>
          )}
          </SectionCard>
        </div>

        <div id="section-payment" className="lg:col-span-5 scroll-mt-20">
          <SectionCard
            title="Manual Demo Settlement"
          subtitle="Offline demo receipt entry (no external payment gateway)"
          headerRight={
            <CreditCard className="w-5 h-5 text-[#155EEF]" aria-hidden="true" />
          }
        >
          {!invoice ? (
            <p className="text-[13px] text-[#334155]">
              Generate the job invoice first before recording a manual demo payment.
            </p>
          ) : invoice.paymentStatus === 'PAID' ? (
            <div className="space-y-4 text-[13px]">
              <InlineAlert tone="success" title="Invoice Settled">
                Manual demo payment recorded and verified.
              </InlineAlert>
              <dl className="space-y-2">
                <div className="flex justify-between">
                  <dt className="text-[#334155]">Amount Settled</dt>
                  <dd className="font-mono tabular-nums font-semibold text-[#0F172A]">
                    {formatPaise(invoice.paidAmountPaise ?? invoice.totalPaise)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#334155]">Method</dt>
                  <dd className="text-[#0F172A]">
                    {invoice.paymentMethod
                      ? formatPaymentMethodLabel(invoice.paymentMethod)
                      : '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#334155]">Receipt Reference</dt>
                  <dd className="font-mono text-[#0F172A]">{invoice.paymentReference}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#334155]">Settled At</dt>
                  <dd className="text-[#334155]">
                    {invoice.paidAt ? new Date(invoice.paidAt).toLocaleString() : '—'}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <form onSubmit={handleRecordPayment} className="space-y-4 text-[13px]">
              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] text-[#334155]">
                Exact invoice amount{' '}
                <strong className="font-mono text-[#0F172A]">
                  {formatPaise(invoice.totalPaise)}
                </strong>{' '}
                is enforced server-side.
              </div>
              <div>
                <label className="block font-medium text-[#334155] mb-1.5">
                  Payment Method <span className="text-[#B91C1C]">*</span>
                </label>
                <select
                  disabled={!canBilling || busy}
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3.5 min-h-[42px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                >
                  <option value="MANUAL_DEMO_UPI">Manual UPI Transfer (Demo)</option>
                  <option value="MANUAL_DEMO_CARD">Manual Card Terminal (Demo)</option>
                  <option value="MANUAL_DEMO_CASH">Manual Cash Receipt (Demo)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#334155] mb-1.5">
                  Receipt / Reference ID <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  disabled={!canBilling || busy}
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  className="w-full px-3.5 min-h-[42px] font-mono border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                />
              </div>
              {canBilling ? (
                <button
                  type="submit"
                  disabled={busy || paymentReference.trim().length < 3}
                  className="w-full px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg"
                >
                  Record Manual Payment ({formatPaise(invoice.totalPaise)})
                </button>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[#334155]">Requires Billing Officer or Workshop Manager.</p>
                  <ContextualRoleSwitchBar
                    demoMode={demoMode}
                    user={user}
                    demoAccounts={demoAccounts}
                    allowedRoles={['BILLING', 'MANAGER']}
                    branchId={job.branchId}
                    targetJobTab="history"
                    switchingRole={switchingRole}
                    onSwitchDemoRole={onSwitchDemoRole}
                  />
                </div>
              )}
            </form>
          )}
          </SectionCard>
        </div>
      </div>

      {/* 2. Backend Vehicle Release Gate & Delivery */}
      <div id="section-release" className="scroll-mt-20">
        <SectionCard
          title="Vehicle Release Gate & Handover"
        subtitle="Independent server-side verification across tasks, SHA-256 evidence integrity, QC approval, and settlement"
        headerRight={
          <div className="flex items-center gap-2.5">
            <StatusBadge
              label={
                liveGate.alreadyDelivered
                  ? 'Delivered'
                  : liveGate.eligibleForRelease
                    ? 'Ready for Release'
                    : 'Release Blocked'
              }
              tone={
                liveGate.alreadyDelivered || liveGate.eligibleForRelease ? 'success' : 'error'
              }
            />
            <button
              type="button"
              disabled={checkingGate}
              onClick={() => void handleRefreshGate()}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-[13px] font-medium text-[#334155] bg-white border border-[#DCE4EE] hover:bg-slate-50 rounded-lg"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${checkingGate ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Re-check Gate</span>
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[13px]">
            {RELEASE_CHECK_LABELS.map(({ key, label }) => {
              const passed = liveGate.checks[key];
              return (
                <div
                  key={key}
                  className={`flex items-center gap-2.5 p-3 rounded-lg border ${
                    passed
                      ? 'bg-emerald-50/70 border-emerald-200 text-[#0F172A]'
                      : 'bg-[#F8FAFC] border-[#DCE4EE] text-[#334155]'
                  }`}
                >
                  {passed ? (
                    <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[#B91C1C] shrink-0" aria-hidden="true" />
                  )}
                  <span>{label}</span>
                </div>
              );
            })}
          </div>

          {liveGate.blockers.length > 0 && !liveGate.alreadyDelivered && (
            <InlineAlert
              tone="error"
              title={`Release Blocked (${liveGate.blockers.length} condition${liveGate.blockers.length > 1 ? 's' : ''})`}
            >
              <ul className="list-disc pl-5 space-y-1 mt-1">
                {liveGate.blockers.map((b, i) => (
                  <li key={i}>
                    <span className="font-mono font-semibold">{b.code}</span>: {b.message}
                  </li>
                ))}
              </ul>
            </InlineAlert>
          )}

          {delivery ? (
            <div className="space-y-3">
              <InlineAlert tone="success" title="Vehicle Delivered & Handed Over">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="mt-0.5">{delivery.confirmation}</p>
                    <div className="mt-1.5 text-[12px] font-mono">
                      Delivery {delivery.id} · {new Date(delivery.timestamp).toLocaleString()} ·
                      Approved by {formatRoleLabel(delivery.releaseApprovedRole)} · Estimate v
                      {delivery.estimateVersion}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="delivery-view-passport-btn"
                    onClick={() => setPassportOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>View Repair Passport</span>
                  </button>
                </div>
              </InlineAlert>
              {passportOpen && (
                <RepairPassportModal
                  jobId={job.id}
                  onClose={() => setPassportOpen(false)}
                  canCreateFollowUpBooking={['ADVISOR', 'MANAGER'].includes(user.role)}
                  onStartFollowUpBooking={onStartFollowUpBooking}
                />
              )}
              {(delivery.outcomeSummary ||
                (delivery.handoverChecklist && delivery.handoverChecklist.length > 0) ||
                (delivery.serviceRecommendations && delivery.serviceRecommendations.length > 0)) && (
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] space-y-2.5 text-[13px]">
                  {delivery.outcomeSummary && (
                    <div>
                      <span className="font-semibold text-[#0F172A]">Delivery Outcome: </span>
                      <span className="text-[#334155]">{delivery.outcomeSummary}</span>
                    </div>
                  )}
                  {delivery.handoverChecklist && delivery.handoverChecklist.length > 0 && (
                    <div>
                      <div className="font-semibold text-[#0F172A] mb-1">Handover Checklist</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12px]">
                        {delivery.handoverChecklist.map((hc, idx) => (
                          <div key={idx} className="flex items-center gap-1.5 text-[#334155]">
                            <CheckCircle2
                              className={`w-3.5 h-3.5 shrink-0 ${
                                hc.checked ? 'text-[#15803D]' : 'text-slate-400'
                              }`}
                              aria-hidden="true"
                            />
                            <span>{hc.item}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {delivery.serviceRecommendations && delivery.serviceRecommendations.length > 0 && (
                    <div>
                      <div className="font-semibold text-[#0F172A] mb-1">
                        Follow-up Service Recommendations
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5 text-[12px] text-[#334155]">
                        {delivery.serviceRecommendations.map((rec, i) => (
                          <li key={i}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <form onSubmit={handleReleaseVehicle} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Delivery Handover Note
                    </label>
                    <input
                      type="text"
                      disabled={!canRelease || busy}
                      value={releaseConfirmation}
                      onChange={(e) => setReleaseConfirmation(e.target.value)}
                      className="w-full px-3.5 min-h-[42px] text-[14px] border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                      Documented Repair Outcome Summary (Optional)
                    </label>
                    <input
                      type="text"
                      disabled={!canRelease || busy}
                      value={outcomeSummary}
                      onChange={(e) => setOutcomeSummary(e.target.value)}
                      placeholder="e.g. Cooling performance verified and road-tested prior to handover"
                      className="w-full px-3.5 min-h-[42px] text-[14px] border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] text-[12px]">
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[#0F172A]">Handover Checklist</div>
                    {handoverChecklist.map((hc, idx) => (
                      <label key={hc.item} className="flex items-center gap-2 text-[#334155] cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={!canRelease || busy}
                          checked={hc.checked}
                          onChange={(e) =>
                            setHandoverChecklist((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, checked: e.target.checked } : row,
                              ),
                            )
                          }
                        />
                        <span>{hc.item}</span>
                      </label>
                    ))}
                  </div>
                  <div>
                    <label className="block font-semibold text-[#0F172A] mb-1.5">
                      Service Recommendations for Next Visit (Optional)
                    </label>
                    <textarea
                      rows={3}
                      disabled={!canRelease || busy}
                      value={serviceRecommendationsText}
                      onChange={(e) => setServiceRecommendationsText(e.target.value)}
                      placeholder="Comma or newline separated (e.g. Inspect cabin air filter at next periodic service)"
                      className="w-full px-3 py-2 text-[12px] bg-white border border-[#DCE4EE] rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!canRelease || busy || !liveGate.eligibleForRelease}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  <Truck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Release Vehicle &amp; Publish Case</span>
                </button>
              </form>
              {!canRelease && (
                <ContextualRoleSwitchBar
                  demoMode={demoMode}
                  user={user}
                  demoAccounts={demoAccounts}
                  allowedRoles={['ADVISOR', 'BILLING', 'MANAGER']}
                  branchId={job.branchId}
                  targetJobTab="history"
                  switchingRole={switchingRole}
                  onSwitchDemoRole={onSwitchDemoRole}
                  label="Switch for vehicle release:"
                />
              )}
            </div>
          )}
        </div>
        </SectionCard>
      </div>

      {/* 3. Verified Knowledge Feedback Publication */}
      {isDeliveredOrClosed && (
        <SectionCard
          title="Verified Knowledge Feedback Loop"
          subtitle="Anonymized post-delivery repair knowledge published for Collective Repair Intelligence"
          headerRight={
            publishedCase && (
              <StatusBadge
                label={`${publishedCase.id} · ${publishedCase.indexStatus}`}
                tone={
                  publishedCase.indexStatus === 'INDEXED'
                    ? 'success'
                    : publishedCase.indexStatus === 'EXCLUDED'
                      ? 'error'
                      : 'warning'
                }
              />
            )
          }
        >
          {!publishedCase ? (
            <p className="text-[13px] text-[#334155]">
              No published repair case is linked to this job yet.
            </p>
          ) : (
            <div className="space-y-4 text-[13px]">
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE]">
                <div>
                  <dt className="text-[#334155]">Anonymized Vehicle</dt>
                  <dd className="font-medium text-[#0F172A] mt-0.5">
                    {publishedCase.vehicle.year} {publishedCase.vehicle.make}{' '}
                    {publishedCase.vehicle.model} ({publishedCase.vehicle.engineVariant},{' '}
                    {publishedCase.vehicle.fuel})
                  </dd>
                </div>
                <div>
                  <dt className="text-[#334155]">Retrieval Eligibility</dt>
                  <dd className="font-medium text-[#0F172A] mt-0.5">
                    {publishedCase.qualityStatus} ·{' '}
                    {publishedCase.eligibleForRetrieval ? 'Eligible for retrieval' : 'Excluded'}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[#334155]">Confirmed Root Cause</dt>
                  <dd className="text-[#0F172A] font-medium mt-0.5">{publishedCase.rootCause}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[#334155]">Verified Repair Summary</dt>
                  <dd className="text-[#0F172A] mt-0.5">{publishedCase.repairSummary}</dd>
                </div>
              </dl>

              <TechnicalDetails summary="Case provenance & BGE vector status">
                <div className="font-mono text-[12px] text-[#334155] space-y-1">
                  <div>
                    Source: {publishedCase.source} · {publishedCase.provenance}
                  </div>
                  <div>
                    Vector:{' '}
                    {publishedCase.embeddingMetadata
                      ? `${publishedCase.embeddingMetadata.modelId} (${publishedCase.embeddingMetadata.dimensions}d)`
                      : 'Pending generation'}
                  </div>
                </div>
              </TechnicalDetails>

              {publishedCase.indexStatus === 'PENDING' && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-[#B45309]">
                  <span>
                    Vehicle delivery succeeded, but BGE embedding indexing is currently pending.
                  </span>
                  {canRetryIndex && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRetryIndex()}
                      className="px-3.5 min-h-[38px] font-medium text-[#B45309] bg-white border border-amber-300 hover:bg-amber-100 rounded-lg whitespace-nowrap"
                    >
                      Retry BGE Indexing
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </SectionCard>
      )}

      {/* 4. Prior Vehicle History & Post-Delivery Customer Feedback */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <SectionCard
          title="Prior Vehicle History & Repeat Control"
          headerRight={
            <span className="text-[12px] font-mono text-[#334155]">
              {selectablePriorJobs.length} prior job(s)
            </span>
          }
        >
          <div className="space-y-4 text-[13px]">
            {job.repeatOfJobId && (
              <InlineAlert tone="warning">
                Linked as repeat visit of prior job{' '}
                <strong className="font-mono">
                  {priorVehicleJobs.find((p) => p.id === job.repeatOfJobId)?.displayNumber ??
                    job.repeatOfJobId}
                </strong>
                .
              </InlineAlert>
            )}

            {selectablePriorJobs.length === 0 ? (
              <p className="text-[#334155]">
                No previous job cards recorded for vehicle{' '}
                <span className="font-mono">{vehicle.registration}</span>.
              </p>
            ) : (
              <div className="space-y-2.5">
                {selectablePriorJobs.map((pj) => (
                  <div
                    key={pj.id}
                    className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] space-y-1"
                  >
                    <div className="flex justify-between">
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {pj.displayNumber}
                      </span>
                      <span className="text-[#334155]">{formatStageLabel(pj.stage)}</span>
                    </div>
                    <div className="text-[#0F172A]">{pj.complaint}</div>
                    {pj.publishedCaseId && (
                      <div className="font-mono text-[11px] text-[#334155]">
                        Case {pj.publishedCaseId} · {pj.publishedCaseQualityStatus} ·{' '}
                        {pj.publishedCaseRepeatFlagged ? 'Excluded (Repeat)' : 'Verified'}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {isManager && selectablePriorJobs.length > 0 ? (
              <form
                onSubmit={handleConfirmRepeat}
                className="pt-4 border-t border-[#DCE4EE] space-y-3"
              >
                <div className="font-semibold text-[#0F172A]">
                  Confirm Recurring Complaint &amp; Exclude Prior Case
                </div>
                <div>
                  <label className="block text-[#334155] mb-1">Prior Job Card</label>
                  <select
                    value={repeatPrevJobId}
                    onChange={(e) => setRepeatPrevJobId(e.target.value)}
                    className="w-full px-3 min-h-[40px] bg-white border border-[#DCE4EE] rounded-lg font-mono"
                  >
                    {selectablePriorJobs.map((pj) => (
                      <option key={pj.id} value={pj.id}>
                        {pj.displayNumber} ({formatStageLabel(pj.stage)}) —{' '}
                        {pj.complaint.slice(0, 40)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[#334155] mb-1">
                    Repeat Complaint Reason <span className="text-[#B91C1C]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={repeatReason}
                    onChange={(e) => setRepeatReason(e.target.value)}
                    placeholder="Describe recurring fault after prior delivery..."
                    className="w-full px-3.5 min-h-[40px] border border-[#DCE4EE] rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy || !repeatPrevJobId || repeatReason.trim().length < 3}
                  className="px-4 min-h-[42px] font-medium text-[#B91C1C] bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  Confirm Repeat &amp; Flag Prior Case
                </button>
              </form>
            ) : !isManager && selectablePriorJobs.length > 0 ? (
              <div className="pt-4 border-t border-[#DCE4EE] space-y-2.5 text-[#334155]">
                <div>
                  Only a Workshop Manager can confirm a repeat complaint and exclude a prior case
                  from retrieval.
                </div>
                <ContextualRoleSwitchBar
                  demoMode={demoMode}
                  user={user}
                  demoAccounts={demoAccounts}
                  allowedRoles={['MANAGER']}
                  branchId={job.branchId}
                  targetJobTab="history"
                  switchingRole={switchingRole}
                  onSwitchDemoRole={onSwitchDemoRole}
                />
              </div>
            ) : null}
          </div>
        </SectionCard>

        <div id="section-feedback" className="scroll-mt-20">
          <SectionCard
            title="Customer Follow-up Feedback"
          headerRight={
            <span className="text-[12px] font-mono text-[#334155]">
              {feedback.length} record(s)
            </span>
          }
        >
          <div className="space-y-4 text-[13px]">
            {!isDeliveredOrClosed ? (
              <p className="text-[#334155]">
                Customer follow-up feedback opens once vehicle delivery is completed.
              </p>
            ) : (
              canFeedback && (
                <form onSubmit={handleSubmitFeedback} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-[#334155] mb-1">
                        Follow-up Comment <span className="text-[#B91C1C]">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        minLength={3}
                        value={feedbackComment}
                        onChange={(e) => setFeedbackComment(e.target.value)}
                        placeholder="Customer satisfaction or post-delivery concern..."
                        className="w-full px-3.5 min-h-[42px] border border-[#DCE4EE] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-[#334155] mb-1">Rating (1–5)</label>
                      <select
                        value={feedbackRating}
                        onChange={(e) => setFeedbackRating(e.target.value)}
                        className="w-full px-3 min-h-[42px] bg-white border border-[#DCE4EE] rounded-lg"
                      >
                        <option value="5">5 · Excellent</option>
                        <option value="4">4 · Good</option>
                        <option value="3">3 · Satisfactory</option>
                        <option value="2">2 · Issue Reported</option>
                        <option value="1">1 · Repeat Fault</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-[#334155] mb-1">
                        Follow-up Date (Optional)
                      </label>
                      <input
                        type="date"
                        value={followUpDate}
                        onChange={(e) => setFollowUpDate(e.target.value)}
                        className="w-full px-3 min-h-[40px] bg-white border border-[#DCE4EE] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-[#334155] mb-1">
                        Recurring Complaint Status
                      </label>
                      <select
                        value={recurringStatus}
                        onChange={(e) => {
                          const nextVal = e.target.value as RecurringComplaintStatus;
                          setRecurringStatus(nextVal);
                          if (nextVal === 'CONFIRMED_REPEAT' && isManager) {
                            setFeedbackRepeat(true);
                          } else {
                            setFeedbackRepeat(false);
                          }
                        }}
                        className="w-full px-3 min-h-[40px] bg-white border border-[#DCE4EE] rounded-lg"
                      >
                        <option value="NONE">No Recurring Issue</option>
                        <option value="MONITORING">Monitoring</option>
                        <option value="RESOLVED">Resolved</option>
                        {isManager && <option value="CONFIRMED_REPEAT">Confirmed Repeat (Exclude Case)</option>}
                      </select>
                    </div>
                  </div>

                  {isManager && (
                    <label className="inline-flex items-center gap-2 text-[#0F172A] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={feedbackRepeat}
                        onChange={(e) => {
                          setFeedbackRepeat(e.target.checked);
                          if (e.target.checked) {
                            setRecurringStatus('CONFIRMED_REPEAT');
                          } else if (recurringStatus === 'CONFIRMED_REPEAT') {
                            setRecurringStatus('NONE');
                          }
                        }}
                      />
                      <span>
                        Manager confirmation: mark as repeat complaint &amp; exclude linked repair
                        case
                      </span>
                    </label>
                  )}

                  <div>
                    <button
                      type="submit"
                      disabled={busy || feedbackComment.trim().length < 3}
                      className="px-4 min-h-[42px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      Save Follow-up Feedback
                    </button>
                  </div>
                </form>
              )
            )}

            {feedback.length > 0 && (
              <div className="divide-y divide-[#DCE4EE] pt-2 border-t border-[#DCE4EE]">
                {feedback.map((fb) => (
                  <div key={fb.id} className="py-3 space-y-1">
                    <div className="flex flex-wrap justify-between gap-2 text-[12px] text-[#334155]">
                      <span>
                        {formatRoleLabel(fb.submittedByRole)} ·{' '}
                        {fb.rating ? `${fb.rating}/5` : 'No rating'}
                        {fb.recurringComplaintStatus
                          ? ` · ${formatRecurringStatusLabel(fb.recurringComplaintStatus)}`
                          : fb.repeatComplaint
                            ? ' · Repeat Complaint'
                            : ''}
                        {fb.followUpDate ? ` · Follow-up: ${fb.followUpDate}` : ''}
                      </span>
                      <span>{new Date(fb.submittedAt).toLocaleString()}</span>
                    </div>
                    <div className="text-[#0F172A]">{fb.comment}</div>
                    {fb.flaggedCaseId && (
                      <div className="font-mono text-[11px] text-[#B91C1C]">
                        Excluded repair case: {fb.flaggedCaseId}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
