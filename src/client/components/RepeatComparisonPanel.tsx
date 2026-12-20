import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCompare,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import { RepairPassportModal } from './RepairPassportModal';
import { InlineAlert, StatusBadge } from '../ui/components';
import {
  formatBranchName,
  formatStageLabel,
} from '../ui/labels';
import type {
  DemoAccountSummary,
  DiagnosticTestRecord,
  EvidenceProgressSummary,
  JobCard,
  JobDetailResponse,
  JobTab,
  PublicUser,
  QcReview,
  RepairCase,
  RepairPassportResponse,
  RepairTask,
  RepeatAssessmentOutcome,
} from '../../shared/types';
import type { JobUpdateMeta } from './EvidenceAndQcPanel';

interface RepeatComparisonPanelProps {
  job: JobCard;
  currentTasks: RepairTask[];
  currentEvidenceProgress: EvidenceProgressSummary;
  currentQcReviews: QcReview[];
  user: PublicUser;
  demoMode: boolean;
  demoAccounts: DemoAccountSummary[];
  switchingRole: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  onJobUpdated?: (updated: JobDetailResponse, notice: string, meta?: JobUpdateMeta) => void;
}

function normText(v: string | null | undefined): string {
  return (v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function orNotRecorded(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return 'Not recorded';
  const s = String(v).trim();
  return s ? s : 'Not recorded';
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'Not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not recorded';
  return d.toLocaleDateString('en-IN', { dateStyle: 'medium' });
}

function formatOutcomeLabel(outcome: RepeatAssessmentOutcome): string {
  switch (outcome) {
    case 'CONFIRMED_REPEAT':
      return 'Confirmed Repeat Repair';
    case 'DIFFERENT_FAULT':
      return 'Different Fault';
    case 'INCONCLUSIVE':
      return 'Inconclusive';
  }
}

function getOutcomeTone(
  outcome: RepeatAssessmentOutcome | null | undefined,
): 'error' | 'info' | 'warning' | 'neutral' {
  if (!outcome) return 'neutral';
  if (outcome === 'CONFIRMED_REPEAT') return 'error';
  if (outcome === 'DIFFERENT_FAULT') return 'info';
  return 'warning';
}

interface TestComparisonRow {
  key: string;
  testName: string;
  previous: DiagnosticTestRecord | null;
  current: DiagnosticTestRecord | null;
  comparisonNote: string;
}

function buildTestComparisons(
  prevTests: DiagnosticTestRecord[],
  currTests: DiagnosticTestRecord[],
): TestComparisonRow[] {
  const rows: TestComparisonRow[] = [];
  const usedCurrIdx = new Set<number>();

  for (const prev of prevTests) {
    const pName = normText(prev.testName);
    const matchIdx = currTests.findIndex(
      (c, i) => !usedCurrIdx.has(i) && normText(c.testName) === pName,
    );
    if (matchIdx >= 0) {
      usedCurrIdx.add(matchIdx);
      const curr = currTests[matchIdx];
      const pUnit = normText(prev.unit);
      const cUnit = normText(curr.unit);
      const pNum = prev.measuredValue ? Number.parseFloat(prev.measuredValue) : Number.NaN;
      const cNum = curr.measuredValue ? Number.parseFloat(curr.measuredValue) : Number.NaN;

      let note = 'Same test recorded on both visits';
      if (pUnit && cUnit && pUnit === cUnit && Number.isFinite(pNum) && Number.isFinite(cNum)) {
        const diff = cNum - pNum;
        const sign = diff > 0 ? '+' : '';
        note = `Numeric change: ${sign}${diff.toFixed(2).replace(/\.00$/, '')} ${curr.unit}`;
      } else if (prev.measuredValue && curr.measuredValue && pUnit !== cUnit) {
        note = `Non-comparable (different unit: "${prev.unit || 'none'}" vs "${curr.unit || 'none'}")`;
      } else if (!prev.measuredValue || !curr.measuredValue) {
        note = 'Qualitative / incomplete numeric value — compare observed results manually';
      }

      rows.push({
        key: `matched-${prev.id}`,
        testName: prev.testName,
        previous: prev,
        current: curr,
        comparisonNote: note,
      });
    } else {
      rows.push({
        key: `prev-${prev.id}`,
        testName: prev.testName,
        previous: prev,
        current: null,
        comparisonNote: 'Recorded on previous visit only (not yet re-tested)',
      });
    }
  }

  currTests.forEach((curr, idx) => {
    if (usedCurrIdx.has(idx)) return;
    rows.push({
      key: `curr-${curr.id}`,
      testName: curr.testName,
      previous: null,
      current: curr,
      comparisonNote: 'New test recorded on current return visit',
    });
  });

  return rows;
}

export function RepeatComparisonPanel({
  job,
  currentTasks,
  currentEvidenceProgress,
  currentQcReviews,
  user,
  demoMode,
  demoAccounts,
  switchingRole,
  onSwitchDemoRole,
  onJobUpdated,
}: RepeatComparisonPanelProps) {
  const previousJobId = job.repeatOfJobId;
  const [expanded, setExpanded] = useState(true);
  const [passportOpen, setPassportOpen] = useState(false);

  const [prevPassport, setPrevPassport] = useState<RepairPassportResponse | null>(null);
  const [loadingPrev, setLoadingPrev] = useState(false);
  const [prevError, setPrevError] = useState<{ code: string; message: string } | null>(null);

  // Manager assessment form state
  const [outcome, setOutcome] = useState<RepeatAssessmentOutcome>(
    job.repeatAssessment?.outcome ?? 'INCONCLUSIVE',
  );
  const defaultInvRef = useMemo(() => {
    if (job.repeatAssessment?.investigationRef) return job.repeatAssessment.investigationRef;
    const parts: string[] = [];
    if (job.diagnosis.trim()) parts.push(`Diagnosis: ${job.diagnosis.trim().slice(0, 120)}`);
    if (job.diagnosticTests && job.diagnosticTests.length > 0) {
      parts.push(`${job.diagnosticTests.length} test reading(s) logged`);
    }
    return parts.join(' · ');
  }, [job.diagnosis, job.diagnosticTests, job.repeatAssessment?.investigationRef]);

  const [investigationRef, setInvestigationRef] = useState(defaultInvRef);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [flaggedCaseResult, setFlaggedCaseResult] = useState<RepairCase | null>(null);

  useEffect(() => {
    if (!investigationRef && defaultInvRef) {
      setInvestigationRef(defaultInvRef);
    }
  }, [defaultInvRef, investigationRef]);

  const loadPreviousPassport = useCallback(async () => {
    if (!previousJobId) return;
    setLoadingPrev(true);
    setPrevError(null);
    try {
      const data = await api.getRepairPassport(previousJobId);
      setPrevPassport(data);
    } catch (err) {
      if (err instanceof ApiError) {
        setPrevError({ code: err.code, message: err.message });
      } else {
        setPrevError({
          code: 'LOAD_ERROR',
          message: 'Unable to load previous delivered repair record.',
        });
      }
    } finally {
      setLoadingPrev(false);
    }
  }, [previousJobId]);

  useEffect(() => {
    void loadPreviousPassport();
  }, [loadPreviousPassport]);

  if (!previousJobId) return null;

  const isManager = user.role === 'MANAGER';
  const prevCaseStatus = prevPassport?.followUp.repeatCaseStatus ?? null;
  const currentAssessment = job.repeatAssessment ?? null;
  const assessmentHistory = job.repeatAssessmentHistory ?? [];
  const latestCurrQc = currentQcReviews[0] ?? null;

  const complaintDiffers =
    prevPassport && normText(prevPassport.intake.complaint) !== normText(job.complaint);
  const prevDtcs = prevPassport?.diagnosis.dtc ?? [];
  const currDtcs = job.dtc ?? [];
  const dtcDiffers =
    prevPassport &&
    [...prevDtcs].sort().join(',') !== [...currDtcs].sort().join(',');
  const prevCause = prevPassport?.diagnosis.actualCause ?? '';
  const currCause = job.actualCause ?? '';
  const causeDiffers =
    prevPassport &&
    Boolean(prevCause.trim() || currCause.trim()) &&
    normText(prevCause) !== normText(currCause);

  const testRows = buildTestComparisons(
    prevPassport?.diagnosis.diagnosticTests ?? [],
    job.diagnosticTests ?? [],
  );

  async function handleSubmitAssessment(e: FormEvent) {
    e.preventDefault();
    if (!previousJobId || reason.trim().length < 3) return;
    setSubmitting(true);
    setSubmitError(null);
    setSubmitNotice(null);
    try {
      const res = await api.confirmRepeatComplaint(job.id, {
        expectedRevision: job.revision,
        previousJobId,
        outcome,
        investigationRef: investigationRef.trim() || undefined,
        reason: reason.trim(),
      });
      setFlaggedCaseResult(res.flaggedCase ?? null);
      setReason('');

      let msg = '';
      if (res.idempotentReplay) {
        msg = `Identical ${formatOutcomeLabel(outcome)} assessment already recorded (idempotent replay; no duplicate audit created).`;
      } else if (outcome === 'CONFIRMED_REPEAT') {
        if (res.flaggedCase) {
          msg = res.alreadyUnderReview
            ? `Confirmed repeat repair recorded. Knowledge case ${res.flaggedCase.id} was already UNDER_REVIEW (excluded from retrieval).`
            : `Confirmed repeat repair recorded. Knowledge case ${res.flaggedCase.id} is now UNDER_REVIEW and immediately excluded from matching recommendations.`;
        } else {
          msg = 'Confirmed repeat repair recorded. No published knowledge case is associated with the prior job.';
        }
      } else if (res.reinstatementRequired) {
        msg = `Revised assessment recorded as ${formatOutcomeLabel(outcome)}. The previously flagged case remains UNDER_REVIEW (excluded) pending explicit authorized re-verification.`;
      } else {
        msg = `Assessment recorded as ${formatOutcomeLabel(outcome)}. Prior repair knowledge case eligibility was NOT changed.`;
      }

      setSubmitNotice(msg);
      onJobUpdated?.(res, msg, {
        tone: outcome === 'CONFIRMED_REPEAT' ? 'warning' : 'success',
        subtitle: msg,
      });
      // Refresh previous passport snapshot so its follow-up & case exclusion status stay current
      await loadPreviousPassport();
    } catch (err) {
      setSubmitError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Failed to record manager repeat assessment.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      data-testid="previous-repair-reference"
      className="bg-white border border-[#BFDBFE] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      {/* Compact Header */}
      <div className="bg-[#EAF1FF] border-b border-[#BFDBFE] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <GitCompare className="w-4 h-4 text-[#155EEF] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[13px] font-semibold text-[#0F172A]">
                Previous Repair Reference
                {prevPassport ? ` · ${prevPassport.displayNumber}` : ''}
              </h2>
              <StatusBadge
                label={
                  currentAssessment
                    ? formatOutcomeLabel(currentAssessment.outcome)
                    : 'Pending / Unassessed'
                }
                tone={getOutcomeTone(currentAssessment?.outcome)}
              />
              {prevCaseStatus?.repeatComplaint && (
                <StatusBadge label={`Case ${prevCaseStatus.caseId} Excluded`} tone="error" />
              )}
            </div>
            <p className="text-[11px] text-[#334155] mt-0.5">
              {prevPassport
                ? `Delivered ${formatDate(prevPassport.delivery?.timestamp)} · ${formatBranchName(prevPassport.branchId)} · Prior QC passed does not prove the repair cannot subsequently fail.`
                : 'Linked follow-up visit — human comparison aid (no automated blame or risk score).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="compare-repairs-toggle-btn"
            onClick={() => setExpanded((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-[12px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{expanded ? 'Hide Comparison' : 'Compare Repairs'}</span>
          </button>
          <button
            type="button"
            data-testid="open-original-passport-btn"
            onClick={() => setPassportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-[12px] font-medium text-[#155EEF] bg-white border border-[#BFDBFE] hover:bg-blue-50 rounded-lg whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>View Original Passport</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-4">
          {loadingPrev && !prevPassport && (
            <div className="py-6 text-center text-[12px] text-[#334155] flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[#155EEF]" aria-hidden="true" />
              <span>Loading prior delivered job for comparison...</span>
            </div>
          )}

          {prevError && (
            <InlineAlert tone="error" title="Could not load previous repair reference">
              <span className="font-mono font-semibold">{prevError.code}</span>: {prevError.message}
            </InlineAlert>
          )}

          {prevPassport && (
            <div className="space-y-4">
              {/* Side-by-side comparison grid */}
              <div className="overflow-x-auto rounded-lg border border-[#DCE4EE]">
                <table
                  data-testid="repair-comparison-table"
                  className="w-full text-left border-collapse text-[12px] min-w-[600px]"
                >
                  <thead>
                    <tr className="bg-[#F8FAFC] border-b border-[#DCE4EE] text-[#334155]">
                      <th className="py-2.5 px-3 font-semibold w-[160px]">Dimension</th>
                      <th className="py-2.5 px-3 font-semibold w-[42%]">
                        Previous Delivery (Read-Only)
                      </th>
                      <th className="py-2.5 px-3 font-semibold w-[42%]">
                        Current Return (Persisted Data)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE4EE] align-top">
                    {/* Row 1: Job, dates, branch */}
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#334155] bg-[#F8FAFC]/60">
                        Job, Date &amp; Branch
                      </td>
                      <td className="py-2.5 px-3 space-y-0.5">
                        <div className="font-mono font-semibold text-[#0F172A]">
                          {prevPassport.displayNumber}
                        </div>
                        <div className="text-[#334155]">
                          Delivered: {formatDate(prevPassport.delivery?.timestamp)} ·{' '}
                          {formatBranchName(prevPassport.branchId)}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B]">
                          Odometer:{' '}
                          {typeof prevPassport.intake.odometerKm === 'number'
                            ? `${prevPassport.intake.odometerKm.toLocaleString()} km`
                            : 'Not recorded'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 space-y-0.5">
                        <div className="font-mono font-semibold text-[#0F172A]">
                          {job.displayNumber}
                        </div>
                        <div className="text-[#334155]">
                          Opened: {formatDate(job.createdAt)} · {formatBranchName(job.branchId)}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B]">
                          Odometer:{' '}
                          {typeof job.intakeOdometerKm === 'number'
                            ? `${job.intakeOdometerKm.toLocaleString()} km`
                            : 'Not recorded'}
                        </div>
                      </td>
                    </tr>

                    {/* Row 2: Complaint, symptoms, conditions */}
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#334155] bg-[#F8FAFC]/60">
                        Complaint &amp; Conditions
                        {complaintDiffers && (
                          <div className="text-[10px] font-medium text-[#B45309] mt-1">
                            Text differs
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 space-y-1">
                        <div className="text-[#0F172A] font-medium">
                          {prevPassport.intake.complaint}
                        </div>
                        <div className="text-[#334155]">
                          Symptoms:{' '}
                          {prevPassport.diagnosis.structuredSymptoms.length > 0
                            ? prevPassport.diagnosis.structuredSymptoms.join(', ')
                            : 'Not recorded'}
                        </div>
                        <div className="text-[#334155]">
                          Conditions: {orNotRecorded(prevPassport.diagnosis.symptomConditions)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 space-y-1">
                        <div className="text-[#0F172A] font-medium">{job.complaint}</div>
                        <div className="text-[#334155]">
                          Symptoms:{' '}
                          {job.structuredSymptoms && job.structuredSymptoms.length > 0
                            ? job.structuredSymptoms.join(', ')
                            : 'Not recorded'}
                        </div>
                        <div className="text-[#334155]">
                          Conditions: {orNotRecorded(job.symptomConditions)}
                        </div>
                      </td>
                    </tr>

                    {/* Row 3: Diagnosis, DTCs, Confirmed Cause */}
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#334155] bg-[#F8FAFC]/60">
                        Diagnosis, DTCs &amp; Cause
                        {(dtcDiffers || causeDiffers) && (
                          <div className="text-[10px] font-medium text-[#B45309] mt-1">
                            {dtcDiffers && causeDiffers
                              ? 'DTC & cause differ'
                              : dtcDiffers
                                ? 'DTC differs'
                                : 'Cause differs'}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 space-y-1">
                        <div>
                          <span className="text-[#64748B]">DTCs: </span>
                          <span className="font-mono text-[#0F172A]">
                            {prevDtcs.length > 0 ? prevDtcs.join(', ') : 'Not recorded'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">Findings: </span>
                          <span className="text-[#0F172A]">
                            {orNotRecorded(prevPassport.diagnosis.diagnosis)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">Confirmed cause: </span>
                          <span className="font-medium text-[#0F172A]">
                            {orNotRecorded(prevCause)}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 space-y-1">
                        <div>
                          <span className="text-[#64748B]">DTCs: </span>
                          <span className="font-mono text-[#0F172A]">
                            {currDtcs.length > 0 ? currDtcs.join(', ') : 'Not recorded'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">Findings: </span>
                          <span className="text-[#0F172A]">
                            {orNotRecorded(job.diagnosis)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">Suspected / confirmed cause: </span>
                          <span className="font-medium text-[#0F172A]">
                            {orNotRecorded(currCause)}
                          </span>
                        </div>
                      </td>
                    </tr>

                    {/* Row 4: Approved tasks & parts */}
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#334155] bg-[#F8FAFC]/60">
                        Tasks &amp; Parts
                      </td>
                      <td className="py-2.5 px-3 space-y-1.5">
                        {prevPassport.tasks.length === 0 ? (
                          <span className="text-[#64748B]">Not recorded</span>
                        ) : (
                          prevPassport.tasks.map((t) => (
                            <div key={t.id} className="space-y-0.5">
                              <div className="font-medium text-[#0F172A]">
                                {t.description}{' '}
                                <span className="font-mono text-[11px] text-[#64748B]">
                                  ({t.repairType})
                                </span>
                              </div>
                              <div className="text-[11px] text-[#334155]">
                                {orNotRecorded(t.actualWork)}
                                {t.issuedParts.length > 0
                                  ? ` · Parts: ${t.issuedParts.map((p) => `${p.sku}×${p.qty}`).join(', ')}`
                                  : t.requiredParts.length > 0
                                    ? ` · Parts: ${t.requiredParts.map((p) => `${p.sku}×${p.qty}`).join(', ')}`
                                    : ' · No parts'}
                              </div>
                            </div>
                          ))
                        )}
                      </td>
                      <td className="py-2.5 px-3 space-y-1.5">
                        {currentTasks.length === 0 ? (
                          <span className="text-[#64748B]">
                            No approved repair tasks yet (awaiting estimate &amp; approval)
                          </span>
                        ) : (
                          currentTasks.map((t) => (
                            <div key={t.id} className="space-y-0.5">
                              <div className="font-medium text-[#0F172A]">
                                {t.description}{' '}
                                <span className="font-mono text-[11px] text-[#64748B]">
                                  ({t.repairType} · {t.status})
                                </span>
                              </div>
                              <div className="text-[11px] text-[#334155]">
                                {orNotRecorded(t.actualWork)}
                              </div>
                            </div>
                          ))
                        )}
                      </td>
                    </tr>

                    {/* Row 5: Evidence & QC */}
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#334155] bg-[#F8FAFC]/60">
                        Evidence &amp; QC Status
                      </td>
                      <td className="py-2.5 px-3 space-y-0.5">
                        <div>
                          Proof:{' '}
                          <span className="font-mono font-medium">
                            {prevPassport.summary.acceptedMandatoryCount}/
                            {prevPassport.summary.totalMandatoryCount}
                          </span>{' '}
                          ({prevPassport.summary.proofDenominatorLabel})
                        </div>
                        <div>
                          QC at delivery:{' '}
                          <span className="font-medium">
                            {prevPassport.qc
                              ? `${prevPassport.qc.decision} by ${orNotRecorded(prevPassport.qc.reviewerName)}`
                              : 'Not recorded'}
                          </span>
                        </div>
                        {prevPassport.summary.missingOrTamperedFileCount > 0 && (
                          <div className="text-[#B91C1C] font-medium">
                            {prevPassport.summary.missingOrTamperedFileCount} file(s) failed
                            integrity check
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 space-y-0.5">
                        <div>
                          Proof:{' '}
                          <span className="font-mono font-medium">
                            {currentEvidenceProgress.passedNonQc}/
                            {currentEvidenceProgress.totalNonQcRequired}
                          </span>{' '}
                          non-QC required
                        </div>
                        <div>
                          QC status:{' '}
                          <span className="font-medium">
                            {latestCurrQc
                              ? `${latestCurrQc.decision} (${formatStageLabel(job.stage)})`
                              : formatStageLabel(job.stage)}
                          </span>
                        </div>
                      </td>
                    </tr>

                    {/* Row 6: Case review & Manager assessment */}
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#334155] bg-[#F8FAFC]/60">
                        Knowledge Case &amp; Assessment
                      </td>
                      <td className="py-2.5 px-3 space-y-0.5">
                        {prevCaseStatus ? (
                          <>
                            <div className="font-mono font-semibold text-[#0F172A]">
                              {prevCaseStatus.caseId}
                            </div>
                            <div
                              className={
                                prevCaseStatus.repeatComplaint
                                  ? 'text-[#B91C1C] font-medium'
                                  : 'text-[#15803D] font-medium'
                              }
                            >
                              {prevCaseStatus.qualityStatus} · {prevCaseStatus.indexStatus} (
                              {prevCaseStatus.eligibleForRetrieval ? 'Eligible' : 'Excluded'})
                            </div>
                            {prevCaseStatus.repeatFlagReason && (
                              <div className="text-[11px] text-[#334155]">
                                Flag reason: {prevCaseStatus.repeatFlagReason}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-[#64748B]">No published knowledge case</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 space-y-0.5">
                        {currentAssessment ? (
                          <>
                            <div className="font-semibold text-[#0F172A]">
                              {formatOutcomeLabel(currentAssessment.outcome)}
                            </div>
                            <div className="text-[#334155]">{currentAssessment.reason}</div>
                            <div className="text-[11px] text-[#64748B]">
                              {currentAssessment.assessedByName} ·{' '}
                              {formatDate(currentAssessment.assessedAt)}
                              {currentAssessment.investigationRef
                                ? ` · Ref: ${currentAssessment.investigationRef}`
                                : ''}
                            </div>
                            {currentAssessment.reinstatementRequired && (
                              <div className="text-[11px] text-[#B45309] font-medium">
                                Prior case remains UNDER_REVIEW pending authorized re-verification.
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-[#64748B]">
                            Pending / Unassessed (booking link alone never excludes prior case)
                          </span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Numeric / Unit-Aware Diagnostic Test Comparison */}
              {testRows.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[12px] font-semibold text-[#0F172A]">
                    Diagnostic Test Comparison (unit-matched only)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {testRows.map((row) => (
                      <div
                        key={row.key}
                        className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] text-[12px] space-y-1"
                      >
                        <div className="font-semibold text-[#0F172A]">{row.testName}</div>
                        <div className="text-[#334155]">
                          <span className="text-[#64748B]">Prev: </span>
                          {row.previous
                            ? `${row.previous.observedResult}${row.previous.measuredValue ? ` (${row.previous.measuredValue}${row.previous.unit ? ` ${row.previous.unit}` : ''})` : ''}`
                            : 'Not recorded'}
                        </div>
                        <div className="text-[#334155]">
                          <span className="text-[#64748B]">Curr: </span>
                          {row.current
                            ? `${row.current.observedResult}${row.current.measuredValue ? ` (${row.current.measuredValue}${row.current.unit ? ` ${row.current.unit}` : ''})` : ''}`
                            : 'Not recorded'}
                        </div>
                        <div className="text-[11px] font-mono text-[#155EEF]">
                          {row.comparisonNote}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Independent Manager Repeat Assessment */}
              <div className="rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]">
                    <ShieldAlert className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                    <span>Independent Manager Repeat Assessment</span>
                  </div>
                  <span className="text-[11px] font-mono text-[#64748B]">
                    Manager-only · Audited · Same vehicle &amp; branch
                  </span>
                </div>

                {submitError && (
                  <InlineAlert tone="error" title="Assessment Rejected">
                    {submitError}
                  </InlineAlert>
                )}

                {submitNotice && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-[12px] text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{submitNotice}</span>
                  </div>
                )}

                {flaggedCaseResult && flaggedCaseResult.repeatComplaint && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[12px] text-[#991B1B] font-mono">
                    Flagged Case: {flaggedCaseResult.id} · Status: {flaggedCaseResult.qualityStatus}{' '}
                    · Index: {flaggedCaseResult.indexStatus} · Eligible:{' '}
                    {String(flaggedCaseResult.eligibleForRetrieval)}
                  </div>
                )}

                {!isManager ? (
                  <div className="space-y-2.5 text-[12px] text-[#334155]">
                    <div>
                      Only an authorized Workshop Manager can record the repeat assessment or
                      exclude a prior repair knowledge case from recommendations.
                    </div>
                    <ContextualRoleSwitchBar
                      demoMode={demoMode}
                      user={user}
                      demoAccounts={demoAccounts}
                      allowedRoles={['MANAGER']}
                      branchId={job.branchId}
                      targetJobTab="diagnosis"
                      switchingRole={switchingRole}
                      onSwitchDemoRole={onSwitchDemoRole}
                    />
                  </div>
                ) : (
                  <form onSubmit={handleSubmitAssessment} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="repeat-assessment-outcome"
                          className="block text-[12px] font-medium text-[#334155] mb-1"
                        >
                          Assessment Outcome
                        </label>
                        <select
                          id="repeat-assessment-outcome"
                          data-testid="repeat-assessment-outcome-select"
                          value={outcome}
                          onChange={(e) => setOutcome(e.target.value as RepeatAssessmentOutcome)}
                          className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                        >
                          <option value="INCONCLUSIVE">Inconclusive (Pending further tests)</option>
                          <option value="DIFFERENT_FAULT">Different fault (Do not exclude)</option>
                          <option value="CONFIRMED_REPEAT">
                            Confirmed repeat repair (Exclude prior case)
                          </option>
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="repeat-assessment-ref"
                          className="block text-[12px] font-medium text-[#334155] mb-1"
                        >
                          Current Investigation Reference
                        </label>
                        <input
                          id="repeat-assessment-ref"
                          type="text"
                          value={investigationRef}
                          onChange={(e) => setInvestigationRef(e.target.value)}
                          placeholder="e.g. Manifold pressure check & dye trace logged above"
                          className="w-full px-3 min-h-[38px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="repeat-assessment-reason"
                        className="block text-[12px] font-medium text-[#334155] mb-1"
                      >
                        Documented Assessment Reason <span className="text-[#B91C1C]">*</span>
                      </label>
                      <textarea
                        id="repeat-assessment-reason"
                        data-testid="repeat-assessment-reason-input"
                        rows={2}
                        required
                        minLength={3}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Explain how the current investigation relates (or does not relate) to the previous repair..."
                        className="w-full px-3 py-2 text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                      />
                    </div>

                    {outcome === 'CONFIRMED_REPEAT' ? (
                      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[12px] text-[#92400E]">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Confirming a repeat repair will remove the previous case from matching
                          recommendations. Original service records remain accessible.
                        </span>
                      </div>
                    ) : prevCaseStatus?.repeatComplaint ? (
                      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[12px] text-[#92400E]">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Prior case <strong className="font-mono">{prevCaseStatus.caseId}</strong>{' '}
                          is already UNDER_REVIEW. Recording {formatOutcomeLabel(outcome)} preserves
                          the audit trail and does NOT automatically reinstate the case.
                        </span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#334155]">
                        Recording {formatOutcomeLabel(outcome)} preserves the prior repair knowledge
                        case&apos;s current eligibility unchanged.
                      </div>
                    )}

                    <button
                      type="submit"
                      data-testid="repeat-assessment-submit-btn"
                      disabled={submitting || reason.trim().length < 3}
                      className={`px-4 min-h-[40px] text-[13px] font-medium rounded-lg whitespace-nowrap disabled:opacity-50 ${
                        outcome === 'CONFIRMED_REPEAT'
                          ? 'text-white bg-[#B91C1C] hover:bg-[#991B1B]'
                          : 'text-white bg-[#155EEF] hover:bg-[#1048C7]'
                      }`}
                    >
                      {submitting
                        ? 'Saving Assessment...'
                        : outcome === 'CONFIRMED_REPEAT'
                          ? 'Confirm Repeat & Exclude Prior Case'
                          : `Record ${formatOutcomeLabel(outcome)}`}
                    </button>
                  </form>
                )}

                {assessmentHistory.length > 0 && (
                  <details className="pt-2 border-t border-[#DCE4EE] text-[12px]">
                    <summary className="cursor-pointer font-medium text-[#334155] hover:text-[#0F172A]">
                      Assessment Audit Trail ({assessmentHistory.length})
                    </summary>
                    <ul className="mt-2 space-y-1.5">
                      {assessmentHistory
                        .slice()
                        .reverse()
                        .map((entry) => (
                          <li
                            key={entry.id}
                            className="p-2 rounded bg-white border border-[#DCE4EE] text-[11px] space-y-0.5"
                          >
                            <div className="font-semibold text-[#0F172A]">
                              {formatOutcomeLabel(entry.outcome)} · {entry.assessedByName} (
                              {formatDate(entry.assessedAt)})
                              {entry.reinstatementRequired ? ' · Flag preserved' : ''}
                            </div>
                            <div className="text-[#334155]">{entry.reason}</div>
                            {entry.investigationRef && (
                              <div className="font-mono text-[#64748B]">
                                Ref: {entry.investigationRef}
                              </div>
                            )}
                          </li>
                        ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {passportOpen && (
        <RepairPassportModal
          jobId={previousJobId}
          onClose={() => setPassportOpen(false)}
        />
      )}
    </section>
  );
}
