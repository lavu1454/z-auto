import { AlertTriangle, ArrowRight, CheckCircle2, X, XCircle } from 'lucide-react';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import { formatRoleLabel } from '../ui/labels';
import type { DemoAccountSummary, JobTab, PublicUser, UserRole } from '../../shared/types';

export interface WorkflowGuidanceCardProps {
  title: string;
  subtitle: string;
  tone?: 'success' | 'warning' | 'error';
  nextStepLabel?: string;
  nextStepTitle: string;
  ctaLabel?: string;
  onContinue?: () => void;
  continueDisabled?: boolean;
  canCurrentUserExecute?: boolean;
  allowedRoles?: UserRole[];
  demoMode?: boolean;
  user?: PublicUser;
  demoAccounts?: DemoAccountSummary[];
  branchId?: string;
  preferredUserId?: string | null;
  targetJobTab?: JobTab;
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  onDismiss?: () => void;
}

export function WorkflowGuidanceCard({
  title,
  subtitle,
  tone = 'success',
  nextStepLabel = 'Next recommended step',
  nextStepTitle,
  ctaLabel,
  onContinue,
  continueDisabled = false,
  canCurrentUserExecute = true,
  allowedRoles = [],
  demoMode = false,
  user,
  demoAccounts = [],
  branchId,
  preferredUserId = null,
  targetJobTab,
  switchingRole = false,
  onSwitchDemoRole,
  onDismiss,
}: WorkflowGuidanceCardProps) {
  const Icon =
    tone === 'error' ? XCircle : tone === 'warning' ? AlertTriangle : CheckCircle2;
  const iconColor =
    tone === 'error'
      ? 'text-[#B91C1C]'
      : tone === 'warning'
        ? 'text-[#B45309]'
        : 'text-[#16A34A]';

  return (
    <section
      aria-live="polite"
      data-testid="workflow-guidance-card"
      className="bg-white border border-[#DCE4EE] rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden"
    >
      <div className="px-5 py-4 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[#0F172A] leading-snug">{title}</h2>
            <p className="text-[13px] text-[#475569] mt-0.5">{subtitle}</p>
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss workflow guidance"
            className="p-1 text-slate-400 hover:text-slate-600 rounded-md shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="border-t border-[#E2E8F0] px-5 py-4 space-y-3 bg-white">
        <div>
          <div className="text-[13px] text-[#475569]">{nextStepLabel}</div>
          <div className="text-[15px] font-semibold text-[#0F172A] mt-0.5">{nextStepTitle}</div>
        </div>

        {!canCurrentUserExecute && allowedRoles.length > 0 && user && (
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#DCE4EE] space-y-2">
            <div className="text-[12px] text-[#334155]">
              Next operation requires{' '}
              <strong className="font-semibold text-[#0F172A]">
                {allowedRoles.map(formatRoleLabel).join(' or ')}
              </strong>
              . Switch role to continue while keeping this job open:
            </div>
            <ContextualRoleSwitchBar
              demoMode={demoMode}
              user={user}
              demoAccounts={demoAccounts}
              allowedRoles={allowedRoles}
              branchId={branchId}
              preferredUserId={preferredUserId}
              targetJobTab={targetJobTab}
              switchingRole={switchingRole}
              onSwitchDemoRole={onSwitchDemoRole}
              label="Switch to proceed:"
            />
          </div>
        )}

        {ctaLabel && onContinue && (
          <button
            type="button"
            disabled={continueDisabled}
            onClick={onContinue}
            className={`w-full flex items-center justify-between gap-3 px-4 min-h-[46px] text-[14px] font-semibold rounded-lg transition-colors disabled:opacity-50 ${
              canCurrentUserExecute
                ? 'text-white bg-[#155EEF] hover:bg-[#1048C7]'
                : 'text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 border border-blue-200'
            }`}
          >
            <span>{ctaLabel}</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
