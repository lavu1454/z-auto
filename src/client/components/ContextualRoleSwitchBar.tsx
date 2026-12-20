import { ArrowRightLeft } from 'lucide-react';
import { findContextualDemoAccounts } from '../demoRoleHelper';
import { formatRoleLabel } from '../ui/labels';
import type { DemoAccountSummary, JobTab, PublicUser, UserRole } from '../../shared/types';

interface ContextualRoleSwitchBarProps {
  demoMode: boolean;
  user: PublicUser;
  demoAccounts: DemoAccountSummary[];
  allowedRoles: UserRole[];
  branchId?: string;
  preferredUserId?: string | null;
  targetJobTab?: JobTab;
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  label?: string;
}

export function ContextualRoleSwitchBar({
  demoMode,
  user,
  demoAccounts,
  allowedRoles,
  branchId,
  preferredUserId,
  targetJobTab,
  switchingRole = false,
  onSwitchDemoRole,
  label = 'Switch role to proceed:',
}: ContextualRoleSwitchBarProps) {
  if (!demoMode || !user.demo || !onSwitchDemoRole) return null;

  let candidates = findContextualDemoAccounts(
    demoAccounts,
    allowedRoles,
    branchId,
    user.id,
  );

  if (preferredUserId) {
    const preferred = candidates.find((c) => c.id === preferredUserId);
    if (preferred) {
      candidates = [preferred, ...candidates.filter((c) => c.id !== preferredUserId)];
    }
  }

  const visible = candidates.slice(0, 2);
  if (visible.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[13px] font-medium text-[#334155]">{label}</span>
      {visible.map((acct) => (
        <button
          key={acct.id}
          type="button"
          disabled={switchingRole}
          onClick={() => void onSwitchDemoRole(acct.username, targetJobTab)}
          className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[13px] font-medium text-[#155EEF] bg-[#EAF1FF] hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Switch to {formatRoleLabel(acct.role)} ({acct.username})
          </span>
        </button>
      ))}
    </div>
  );
}
