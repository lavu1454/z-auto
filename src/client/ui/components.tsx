import type { ReactNode } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  XCircle,
} from 'lucide-react';
import type { JobStage } from '../../shared/types';
import { formatStageLabel, type SemanticTone } from './labels';

export function StatusBadge({
  label,
  tone = 'neutral',
  className = '',
}: {
  label: string;
  tone?: SemanticTone;
  className?: string;
}) {
  const toneClasses: Record<SemanticTone, string> = {
    success: 'bg-emerald-50 text-[#15803D] border-emerald-200',
    warning: 'bg-amber-50 text-[#B45309] border-amber-200',
    error: 'bg-red-50 text-[#B91C1C] border-red-200',
    info: 'bg-[#EAF1FF] text-[#155EEF] border-blue-200',
    neutral: 'bg-slate-100 text-[#334155] border-[#DCE4EE]',
  };

  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'error'
        ? XCircle
        : tone === 'warning'
          ? AlertTriangle
          : tone === 'info'
            ? Info
            : Clock;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 ${toneClasses[tone]} ${className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-[#DCE4EE]">
      <div className="min-w-0">
        <h1 className="text-[26px] sm:text-[28px] leading-[1.2] font-semibold tracking-[-0.02em] text-[#0F172A]">
          {title}
        </h1>
        {subtitle && (
          <p className="text-[14px] text-[#334155] mt-1.5 max-w-3xl">{subtitle}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">{actions}</div>
      )}
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  headerRight,
  children,
  className = '',
  noPadding = false,
}: {
  title?: string;
  subtitle?: string;
  headerRight?: ReactNode;
  children: ReactNode;
  className?: string;
  noPadding?: boolean;
}) {
  return (
    <section
      className={`bg-white border border-[#DCE4EE] rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
        noPadding ? '' : 'p-5 sm:p-6'
      } ${className}`}
    >
      {(title || headerRight) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#DCE4EE] ${
            noPadding ? 'px-5 pt-5 sm:px-6 sm:pt-6' : 'mb-5'
          }`}
        >
          <div>
            {title && (
              <h2 className="text-[18px] leading-[1.3] font-semibold text-[#0F172A]">
                {title}
              </h2>
            )}
            {subtitle && <p className="text-[13px] text-[#334155] mt-0.5">{subtitle}</p>}
          </div>
          {headerRight && <div className="min-w-0 max-w-full">{headerRight}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function InlineAlert({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  children: ReactNode;
}) {
  const styles = {
    info: 'bg-[#EAF1FF] border-blue-200 text-[#0F172A]',
    success: 'bg-emerald-50 border-emerald-200 text-[#15803D]',
    warning: 'bg-amber-50 border-amber-200 text-[#B45309]',
    error: 'bg-red-50 border-red-200 text-[#B91C1C]',
  }[tone];

  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'error'
        ? AlertCircle
        : tone === 'warning'
          ? AlertTriangle
          : Info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 px-4 py-3 rounded-lg border text-[13px] leading-relaxed ${styles}`}
    >
      <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <div className="font-semibold mb-0.5">{title}</div>}
        <div>{children}</div>
      </div>
    </div>
  );
}

export function TechnicalDetails({
  summary = 'Technical metadata & identifiers',
  children,
}: {
  summary?: string;
  children: ReactNode;
}) {
  return (
    <details className="group rounded-lg border border-[#DCE4EE] bg-[#F8FAFC] text-[13px] text-[#334155]">
      <summary className="cursor-pointer select-none px-3.5 py-2.5 font-medium text-[#334155] hover:text-[#0F172A] flex items-center gap-1.5 list-none">
        <ChevronRight
          className="w-4 h-4 text-[#334155] transition-transform group-open:rotate-90 shrink-0"
          aria-hidden="true"
        />
        <span>{summary}</span>
      </summary>
      <div className="px-4 pb-3.5 pt-2 border-t border-[#DCE4EE]">{children}</div>
    </details>
  );
}

const STEPPER_STAGES: Array<{ stage: JobStage; shortLabel: string; group: string }> = [
  { stage: 'JOB_CREATED', shortLabel: 'Intake', group: 'Intake & Estimate' },
  { stage: 'ESTIMATED', shortLabel: 'Estimate', group: 'Intake & Estimate' },
  { stage: 'APPROVED', shortLabel: 'Approved', group: 'Intake & Estimate' },
  { stage: 'ASSIGNED', shortLabel: 'Assigned', group: 'Service Execution' },
  { stage: 'PARTS_READY', shortLabel: 'Parts Ready', group: 'Service Execution' },
  { stage: 'IN_REPAIR', shortLabel: 'In Repair', group: 'Service Execution' },
  { stage: 'QC_PENDING', shortLabel: 'QC Review', group: 'Quality & Release' },
  { stage: 'QC_PASSED', shortLabel: 'QC Passed', group: 'Quality & Release' },
  { stage: 'BILLED', shortLabel: 'Billed', group: 'Quality & Release' },
  { stage: 'PAID', shortLabel: 'Paid', group: 'Quality & Release' },
  { stage: 'DELIVERED', shortLabel: 'Delivered', group: 'Quality & Release' },
];

export function WorkflowStepper({ currentStage }: { currentStage: JobStage }) {
  const isRework = currentStage === 'QC_REWORK';
  const isCancelled = currentStage === 'CANCELLED';
  const currentIdx = isRework
    ? STEPPER_STAGES.findIndex((s) => s.stage === 'IN_REPAIR')
    : currentStage === 'CLOSED'
      ? STEPPER_STAGES.length - 1
      : STEPPER_STAGES.findIndex((s) => s.stage === currentStage);

  const activeGroup =
    currentIdx >= 0 ? STEPPER_STAGES[currentIdx].group : 'Workflow';

  return (
    <div
      aria-label="Job workflow progression"
      className="bg-white border border-[#DCE4EE] rounded-xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      {/* Mobile / Tablet compact phase summary */}
      <div className="flex xl:hidden items-center justify-between gap-3 mb-3 pb-3 border-b border-[#DCE4EE] text-[13px]">
        <span className="font-medium text-[#334155]">Phase: {activeGroup}</span>
        <span className="font-semibold text-[#0F172A]">
          Step {Math.max(1, currentIdx + 1)} of {STEPPER_STAGES.length} ·{' '}
          {formatStageLabel(currentStage)}
        </span>
      </div>

      <div className="overflow-x-auto">
        <ol className="grid grid-cols-11 gap-1.5 min-w-[820px]">
          {STEPPER_STAGES.map((step, idx) => {
            const completed = !isCancelled && currentIdx > idx;
            const current = !isCancelled && currentIdx === idx;
            const barClass = isCancelled
              ? 'bg-slate-100 border-[#DCE4EE] text-slate-400'
              : current
                ? isRework
                  ? 'bg-amber-50 border-[#B45309] text-[#B45309] font-semibold'
                  : 'bg-[#155EEF] border-[#155EEF] text-white font-semibold'
                : completed
                  ? 'bg-emerald-50 border-emerald-200 text-[#15803D] font-medium'
                  : 'bg-[#F8FAFC] border-[#DCE4EE] text-[#334155]';

            return (
              <li key={step.stage} className="min-w-0">
                <div
                  className={`flex items-center justify-center gap-1 px-2 py-2 rounded-lg border text-[12px] whitespace-nowrap ${barClass}`}
                >
                  {completed && (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {current && isRework ? 'Rework' : step.shortLabel}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
