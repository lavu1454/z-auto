import { useState } from 'react';
import { ArrowRight, CalendarPlus, PlayCircle, Search } from 'lucide-react';
import { formatPaise } from '../api';
import { PageHeader, SectionCard, StatusBadge } from '../ui/components';
import { formatBranchName, formatStageLabel, getStageTone } from '../ui/labels';
import { JobDetailView } from './JobDetailView';
import type {
  DemoAccountSummary,
  EvidenceTemplate,
  FollowUpBookingPrefill,
  InventoryItem,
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

const FILTER_STAGES: JobStage[] = [
  'JOB_CREATED',
  'ESTIMATED',
  'APPROVED',
  'ASSIGNED',
  'PARTS_READY',
  'IN_REPAIR',
  'QC_PENDING',
  'QC_REWORK',
  'QC_PASSED',
  'BILLED',
  'PAID',
  'DELIVERED',
  'CLOSED',
  'CANCELLED',
];

interface JobsViewProps {
  user: PublicUser;
  demoMode?: boolean;
  demoAccounts?: DemoAccountSummary[];
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  effectiveBranding?: ResolvedReportBranding | null;
  jobs: JobListItem[];
  templates: EvidenceTemplate[];
  inventory: InventoryItem[];
  selectedJobId: string | null;
  selectedJobTab: JobTab;
  onSelectJobTab: (tab: JobTab) => void;
  onSelectJob: (id: string | null) => void;
  onOpenJobWithTab?: (id: string, tab: JobTab) => void;
  onStartFollowUpBooking?: (prefill: FollowUpBookingPrefill) => void;
  lastSavedJobId?: string | null;
  onRefresh: () => void;
  onGoToBookings: () => void;
}

export function JobsView({
  user,
  demoMode = false,
  demoAccounts = [],
  switchingRole = false,
  onSwitchDemoRole,
  effectiveBranding = null,
  jobs,
  templates,
  inventory,
  selectedJobId,
  selectedJobTab,
  onSelectJobTab,
  onSelectJob,
  onOpenJobWithTab,
  onStartFollowUpBooking,
  lastSavedJobId = null,
  onRefresh,
  onGoToBookings,
}: JobsViewProps) {
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('ALL');

  if (selectedJobId) {
    return (
      <JobDetailView
        jobId={selectedJobId}
        user={user}
        demoMode={demoMode}
        demoAccounts={demoAccounts}
        switchingRole={switchingRole}
        onSwitchDemoRole={onSwitchDemoRole}
        effectiveBranding={effectiveBranding}
        activeTab={selectedJobTab}
        onSelectTab={onSelectJobTab}
        templates={templates}
        inventory={inventory}
        onBack={() => onSelectJob(null)}
        onJobUpdated={onRefresh}
        onStartFollowUpBooking={onStartFollowUpBooking}
      />
    );
  }

  const q = search.trim().toLowerCase();
  const filtered = jobs.filter((j) => {
    if (stageFilter !== 'ALL' && j.stage !== stageFilter) return false;
    if (!q) return true;
    return (
      j.displayNumber.toLowerCase().includes(q) ||
      j.vehicleRegistration.toLowerCase().includes(q) ||
      j.customerName.toLowerCase().includes(q) ||
      j.complaint.toLowerCase().includes(q)
    );
  });

  const resumeCandidate =
    (lastSavedJobId ? jobs.find((j) => j.id === lastSavedJobId) : null) ??
    jobs
      .filter((j) => !['DELIVERED', 'CLOSED', 'CANCELLED'].includes(j.stage))
      .slice()
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ??
    null;

  function openAtStageTab(j: JobListItem) {
    const tab = recommendedTabForStage(j.stage);
    if (onOpenJobWithTab) {
      onOpenJobWithTab(j.id, tab);
    } else {
      onSelectJob(j.id);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Job Cards"
        subtitle="Manage vehicle diagnosis, Collective Repair Intelligence, estimates, parts, Digital Repair Proof, and delivery."
        actions={
          <>
            {resumeCandidate && (
              <button
                type="button"
                data-testid="jobs-resume-last-btn"
                onClick={() => openAtStageTab(resumeCandidate)}
                className="inline-flex items-center gap-2 px-3.5 min-h-[42px] text-[13px] font-medium text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 border border-[#BFDBFE] rounded-lg whitespace-nowrap shrink-0"
              >
                <PlayCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Resume {resumeCandidate.displayNumber}</span>
              </button>
            )}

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
                className="w-full pl-9 pr-3 min-h-[42px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              />
            </div>

            <select
              aria-label="Filter job cards by stage"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="px-3.5 min-h-[42px] text-[13px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A]"
            >
              <option value="ALL">All Stages ({jobs.length})</option>
              {FILTER_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {formatStageLabel(stage)}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onGoToBookings}
              className="inline-flex items-center gap-2 px-4 min-h-[42px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg whitespace-nowrap shrink-0"
            >
              <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>New Intake via Bookings</span>
            </button>
          </>
        }
      />

      <SectionCard>
        {filtered.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-[14px] text-[#334155]">
              No job cards match the current search or stage filter.
            </p>
            <button
              type="button"
              onClick={onGoToBookings}
              className="inline-flex items-center gap-1.5 text-[14px] text-[#155EEF] font-medium hover:underline"
            >
              <span>Go to Bookings to check in a vehicle and create a Job Card</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[14px]">
              <thead>
                <tr className="border-b border-[#DCE4EE] text-[13px] text-[#334155]">
                  <th className="py-3 pr-4 font-medium">Job Card</th>
                  <th className="py-3 px-4 font-medium">Branch</th>
                  <th className="py-3 px-4 font-medium">Vehicle & Customer</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Technician / Bay</th>
                  <th className="py-3 px-4 font-medium text-right">Estimate</th>
                  <th className="py-3 pl-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE4EE]">
                {filtered.map((j) => (
                  <tr
                    key={j.id}
                    onClick={() => openAtStageTab(j)}
                    className="hover:bg-[#EAF1FF]/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 pr-4 font-mono text-[13px] font-semibold text-[#0F172A] whitespace-nowrap">
                      {j.displayNumber}
                    </td>
                    <td className="py-3.5 px-4 text-[13px] text-[#334155] whitespace-nowrap">
                      {formatBranchName(j.branchId)}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-[#0F172A]">
                        {j.vehicleRegistration}{' '}
                        <span className="font-normal text-[#334155]">· {j.vehicleSummary}</span>
                      </div>
                      <div className="text-[12px] text-[#334155] truncate max-w-md">
                        {j.customerName} — {j.complaint}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <StatusBadge label={formatStageLabel(j.stage)} tone={getStageTone(j.stage)} />
                    </td>
                    <td className="py-3.5 px-4 text-[13px] text-[#334155] whitespace-nowrap">
                      {j.assignedTechnicianName
                        ? `${j.assignedTechnicianName} (${j.bay ?? 'Bay assigned'})`
                        : 'Unassigned'}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-[13px] text-right text-[#0F172A] whitespace-nowrap">
                      {j.estimateVersion > 0
                        ? `${formatPaise(j.estimateTotalPaise)} · v${j.estimateVersion}`
                        : '—'}
                    </td>
                    <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-[13px] font-medium text-[#155EEF]">
                        <span>
                          {['DELIVERED', 'CLOSED', 'CANCELLED'].includes(j.stage)
                            ? 'Open'
                            : 'Resume'}
                        </span>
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
    </div>
  );
}
