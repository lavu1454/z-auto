import { useState } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  Search,
  ShieldCheck,
  Wrench,
  PlayCircle,
} from 'lucide-react';
import { formatPaise } from '../api';
import {
  InlineAlert,
  PageHeader,
  SectionCard,
  StatusBadge,
  TechnicalDetails,
} from '../ui/components';
import {
  formatBranchName,
  formatRoleLabel,
  formatStageLabel,
  getStageTone,
} from '../ui/labels';
import type {
  DashboardSummaryResponse,
  HealthResponse,
  JobListItem,
  JobStage,
  JobTab,
  PublicUser,
  ResolvedReportBranding,
} from '../../shared/types';

function recommendedTabForStage(stage: JobStage): JobTab {
  switch (stage) {
    case 'JOB_CREATED':
      return 'diagnosis';
    case 'ESTIMATED':
      return 'estimate';
    case 'APPROVED':
    case 'ASSIGNED':
    case 'PARTS_READY':
    case 'IN_REPAIR':
      return 'repairs';
    case 'QC_REWORK':
    case 'QC_PENDING':
      return 'evidence';
    case 'QC_PASSED':
    case 'BILLED':
    case 'PAID':
    case 'DELIVERED':
    case 'CLOSED':
      return 'history';
    default:
      return 'overview';
  }
}

type StageBucket = 'ALL' | 'INTAKE' | 'REPAIR' | 'QC_BILLING';

interface DashboardViewProps {
  user: PublicUser;
  dashboard: DashboardSummaryResponse | null;
  health: HealthResponse | null;
  effectiveBranding?: ResolvedReportBranding | null;
  jobs: JobListItem[];
  branchFilter: string;
  onBranchFilterChange: (branchId: string) => void;
  onRefresh: () => void;
  onNavigateToUtilities: () => void;
  onNewBooking: () => void;
  onOpenJob: (jobId: string, initialTab?: JobTab) => void;
  lastSavedJobId?: string | null;
  loading: boolean;
  error: string | null;
}

export function DashboardView({
  user,
  dashboard,
  health,
  effectiveBranding = null,
  jobs,
  branchFilter,
  onBranchFilterChange,
  onRefresh,
  onNavigateToUtilities,
  onNewBooking,
  onOpenJob,
  lastSavedJobId = null,
  loading,
  error,
}: DashboardViewProps) {
  const [search, setSearch] = useState('');
  const [bucket, setBucket] = useState<StageBucket>('ALL');

  const counts = dashboard?.counts;
  const branches = dashboard?.accessibleBranches ?? [];

  const allActiveJobs = jobs.filter(
    (j) => !['DELIVERED', 'CLOSED', 'CANCELLED'].includes(j.stage),
  );
  const vehiclesUnderRepairCount = allActiveJobs.filter((j) =>
    ['ASSIGNED', 'PARTS_READY', 'IN_REPAIR', 'QC_REWORK'].includes(j.stage),
  ).length;
  const pendingVerificationCount = allActiveJobs.filter((j) =>
    ['QC_PENDING', 'QC_PASSED', 'BILLED', 'PAID'].includes(j.stage),
  ).length;

  const q = search.trim().toLowerCase();
  const filteredActiveJobs = allActiveJobs.filter((j) => {
    if (bucket === 'INTAKE' && !['JOB_CREATED', 'ESTIMATED', 'APPROVED'].includes(j.stage)) {
      return false;
    }
    if (
      bucket === 'REPAIR' &&
      !['ASSIGNED', 'PARTS_READY', 'IN_REPAIR', 'QC_REWORK'].includes(j.stage)
    ) {
      return false;
    }
    if (bucket === 'QC_BILLING' && !['QC_PENDING', 'QC_PASSED', 'BILLED', 'PAID'].includes(j.stage)) {
      return false;
    }
    if (!q) return true;
    return (
      j.displayNumber.toLowerCase().includes(q) ||
      j.vehicleRegistration.toLowerCase().includes(q) ||
      j.customerName.toLowerCase().includes(q) ||
      j.complaint.toLowerCase().includes(q)
    );
  });

  const attentionQueue = allActiveJobs.filter((j) =>
    ['ESTIMATED', 'QC_PENDING', 'QC_REWORK', 'QC_PASSED', 'BILLED', 'PAID'].includes(j.stage),
  );

  const resumeJobCandidate =
    (lastSavedJobId ? jobs.find((j) => j.id === lastSavedJobId) : null) ??
    allActiveJobs
      .slice()
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ??
    null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={effectiveBranding?.config.displayWorkshopName?.trim() || 'Workshop Overview'}
        subtitle={
          effectiveBranding?.config.tagline?.trim()
            ? `${effectiveBranding.config.tagline.trim()} · Live operations across ${user.allowedBranchIds.map(formatBranchName).join(', ')}.`
            : `Live job card operations and verification queues across ${user.allowedBranchIds.map(formatBranchName).join(', ')}.`
        }
        actions={
          <>
            {branches.length > 1 && (
              <select
                aria-label="Filter by branch"
                value={branchFilter}
                onChange={(e) => onBranchFilterChange(e.target.value)}
                className="px-3.5 min-h-[42px] text-[13px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A]"
              >
                <option value="ALL">All Authorized Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={onNewBooking}
              className="inline-flex items-center gap-2 px-4 min-h-[42px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>New Booking</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-2 px-3.5 min-h-[42px] text-[13px] font-medium text-[#334155] bg-white border border-[#DCE4EE] hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 shrink-0 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      {error && <InlineAlert tone="error">{error}</InlineAlert>}

      {resumeJobCandidate && (
        <div
          data-testid="dashboard-resume-job-card"
          className="bg-[#EAF1FF]/70 border border-[#BFDBFE] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-[#155EEF]">
                Resume Job
              </span>
              <span className="font-mono text-[14px] font-semibold text-[#0F172A]">
                {resumeJobCandidate.displayNumber}
              </span>
              <StatusBadge
                label={formatStageLabel(resumeJobCandidate.stage)}
                tone={getStageTone(resumeJobCandidate.stage)}
              />
            </div>
            <div className="text-[14px] font-medium text-[#0F172A] truncate">
              {resumeJobCandidate.vehicleRegistration} · {resumeJobCandidate.customerName} —{' '}
              {resumeJobCandidate.complaint}
            </div>
            <div className="text-[12px] text-[#334155]">
              Last saved {new Date(resumeJobCandidate.updatedAt).toLocaleString()} ·{' '}
              {formatBranchName(resumeJobCandidate.branchId)}
            </div>
          </div>
          <button
            type="button"
            data-testid="dashboard-resume-job-btn"
            onClick={() =>
              onOpenJob(resumeJobCandidate.id, recommendedTabForStage(resumeJobCandidate.stage))
            }
            className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap shrink-0"
          >
            <PlayCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Resume Job</span>
          </button>
        </div>
      )}

      {/* 4 Real KPI Cards */}
      <section aria-label="Workshop summary metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[13px] font-medium text-[#334155]">Active Jobs</div>
            <div className="text-[28px] font-semibold text-[#0F172A] tabular-nums mt-1.5 leading-none">
              {counts ? counts.activeJobs : '—'}
            </div>
            <div className="text-[12px] text-[#334155] mt-2">
              {counts ? `${counts.bookingsOpen} open booking(s)` : '—'}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-[#EAF1FF] text-[#155EEF] flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>

        <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[13px] font-medium text-[#334155]">Vehicles Under Repair</div>
            <div className="text-[28px] font-semibold text-[#0F172A] tabular-nums mt-1.5 leading-none">
              {counts ? vehiclesUnderRepairCount : '—'}
            </div>
            <div className="text-[12px] text-[#334155] mt-2">
              Assigned, parts ready, or active bay work
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-[#334155] flex items-center justify-center shrink-0">
            <Wrench className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>

        <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[13px] font-medium text-[#334155]">Pending Verification</div>
            <div className="text-[28px] font-semibold text-[#B45309] tabular-nums mt-1.5 leading-none">
              {counts ? pendingVerificationCount : '—'}
            </div>
            <div className="text-[12px] text-[#334155] mt-2">
              {counts ? `${counts.qcPending} awaiting QC · ${counts.pendingApproval} awaiting approval` : '—'}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-amber-50 text-[#B45309] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>

        <div className="bg-white border border-[#DCE4EE] rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[13px] font-medium text-[#334155]">Delivered Vehicles</div>
            <div className="text-[28px] font-semibold text-[#15803D] tabular-nums mt-1.5 leading-none">
              {counts ? counts.delivered : '—'}
            </div>
            <div className="text-[12px] text-[#334155] mt-2">
              Verified release &amp; anonymized knowledge saved
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-[#15803D] flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>
      </section>

      {/* Priority Attention Queue */}
      {attentionQueue.length > 0 && (
        <SectionCard
          title="Priority Action Queue"
          subtitle="Jobs waiting on customer approval, independent QC inspection, or billing & handover"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {attentionQueue.slice(0, 6).map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => onOpenJob(j.id)}
                className="text-left p-4 rounded-xl border border-[#DCE4EE] hover:border-[#155EEF] hover:bg-[#EAF1FF]/30 transition-colors space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[13px] font-semibold text-[#0F172A]">
                    {j.displayNumber}
                  </span>
                  <StatusBadge label={formatStageLabel(j.stage)} tone={getStageTone(j.stage)} />
                </div>
                <div className="text-[14px] font-medium text-[#0F172A] truncate">
                  {j.vehicleRegistration} · {j.customerName}
                </div>
                <div className="text-[13px] text-[#334155] truncate">{j.complaint}</div>
                <div className="flex items-center justify-between pt-1 text-[12px] text-[#155EEF] font-medium">
                  <span>{formatBranchName(j.branchId)}</span>
                  <span className="inline-flex items-center gap-1">
                    Open Workspace <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        </SectionCard>
      )}

      {/* Searchable Active Jobs Table */}
      <SectionCard
        title="Active Job Cards"
        subtitle="Select any job card to open its full workshop lifecycle, Collective Repair Intelligence, and Digital Repair Proof."
        headerRight={
          <div className="flex flex-wrap items-center gap-2.5 max-w-full">
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg max-w-full overflow-x-auto">
              {(
                [
                  ['ALL', 'All Active'],
                  ['INTAKE', 'Intake & Est.'],
                  ['REPAIR', 'In Service'],
                  ['QC_BILLING', 'QC & Billing'],
                ] as Array<[StageBucket, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setBucket(key)}
                  className={`px-3 min-h-[34px] text-[13px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    bucket === key
                      ? 'bg-white text-[#0F172A] shadow-sm'
                      : 'text-[#334155] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search job #, reg, customer..."
                className="w-full pl-9 pr-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              />
            </div>
          </div>
        }
      >
        {filteredActiveJobs.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-[14px] text-[#334155]">
              {allActiveJobs.length === 0
                ? 'No active job cards yet. Start by creating a booking and checking in a vehicle.'
                : 'No active job cards match the current search or stage filter.'}
            </p>
            {allActiveJobs.length === 0 && (
              <button
                type="button"
                onClick={onNewBooking}
                className="inline-flex items-center gap-2 px-4 min-h-[42px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg"
              >
                <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                <span>Create First Booking</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[14px]">
              <thead>
                <tr className="border-b border-[#DCE4EE] text-[13px] text-[#334155]">
                  <th className="py-3 pr-4 font-medium">Job Card</th>
                  <th className="py-3 px-4 font-medium">Vehicle & Customer</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Branch</th>
                  <th className="py-3 px-4 font-medium text-right">Estimate</th>
                  <th className="py-3 pl-4 font-medium text-right">Workspace</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE4EE]">
                {filteredActiveJobs.slice(0, 12).map((j) => (
                  <tr
                    key={j.id}
                    onClick={() => onOpenJob(j.id)}
                    className="hover:bg-[#EAF1FF]/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 pr-4 font-mono text-[13px] font-semibold text-[#0F172A] whitespace-nowrap">
                      {j.displayNumber}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-[#0F172A]">
                        {j.vehicleRegistration}{' '}
                        <span className="font-normal text-[#334155]">· {j.customerName}</span>
                      </div>
                      <div className="text-[12px] text-[#334155] truncate max-w-md">
                        {j.complaint}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <StatusBadge label={formatStageLabel(j.stage)} tone={getStageTone(j.stage)} />
                    </td>
                    <td className="py-3.5 px-4 text-[13px] text-[#334155] whitespace-nowrap">
                      {formatBranchName(j.branchId)}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-[13px] text-right text-[#0F172A] whitespace-nowrap">
                      {j.estimateVersion > 0 ? formatPaise(j.estimateTotalPaise) : '—'}
                    </td>
                    <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-[13px] font-medium text-[#155EEF]">
                        <span>Open</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Expandable Technical Store & Recent Audit Activity */}
      <TechnicalDetails summary="Workshop store health, repair knowledge counts, and recent audit activity">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-[#0F172A]">
                Persistent Store &amp; Local AI Cache
              </h3>
              <button
                type="button"
                onClick={onNavigateToUtilities}
                className="text-[13px] font-medium text-[#155EEF] hover:underline whitespace-nowrap"
              >
                Open Demo Utilities
              </button>
            </div>
            <dl className="space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[#334155]">Store Revision</dt>
                <dd className="font-mono tabular-nums text-[#0F172A]">
                  rev {dashboard?.storeInfo.revision ?? '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[#334155]">Customers &amp; Vehicles</dt>
                <dd className="font-mono tabular-nums text-[#0F172A]">
                  {counts ? `${counts.customers} customers · ${counts.vehicles} vehicles` : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[#334155]">Repair Knowledge Cases</dt>
                <dd className="font-mono tabular-nums text-[#0F172A]">
                  {counts
                    ? `${counts.repairCasesTotal} total · ${counts.repairCasesEligible} eligible · ${counts.repairCasesIndexed} indexed`
                    : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[#334155]">Evidence Templates</dt>
                <dd className="font-mono tabular-nums text-[#0F172A]">
                  {counts ? counts.evidenceTemplates : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[#334155]">Local Inference Caches</dt>
                <dd className="font-mono text-[#0F172A]">
                  BGE: {health?.runtime.transformersCacheExists ? 'Cached' : 'Uncached'} · OCR:{' '}
                  {health?.runtime.tesseractCacheExists ? 'Cached' : 'Uncached'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-[#0F172A]">Recent Audit Activity</h3>
              <span className="text-[12px] font-mono tabular-nums text-[#334155]">
                {counts ? `${counts.auditEvents} events` : ''}
              </span>
            </div>

            {!dashboard || dashboard.recentAudit.length === 0 ? (
              <div className="py-6 text-center text-[13px] text-[#334155]">
                No audit events recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto bg-white rounded-lg border border-[#DCE4EE]">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] text-[#334155]">
                      <th className="py-2 px-3 font-medium">Action</th>
                      <th className="py-2 px-3 font-medium">Actor</th>
                      <th className="py-2 px-3 font-medium">Details</th>
                      <th className="py-2 px-3 font-medium text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE4EE]">
                    {dashboard.recentAudit.slice(0, 6).map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2 px-3 font-mono font-medium text-[#0F172A] whitespace-nowrap">
                          {entry.action}
                        </td>
                        <td className="py-2 px-3 text-[#334155] whitespace-nowrap">
                          {formatRoleLabel(entry.actorRole)}
                        </td>
                        <td className="py-2 px-3 text-[#334155] max-w-xs truncate">
                          {entry.reason}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-[#334155] text-right whitespace-nowrap">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </TechnicalDetails>
    </div>
  );
}
