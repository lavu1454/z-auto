import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  UserPlus,
  Users,
  ArrowRightLeft,
  ShieldCheck,
  Copy,
  Check,
  AlertCircle,
  Ban,
  CheckCircle2,
  Plus,
  Info,
  RefreshCw,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { formatRoleLabel } from '../ui/labels';
import type {
  CompanyMemberSummary,
  CompanyOverviewResponse,
  MembershipStatus,
  PublicUser,
  UserRole,
} from '../../shared/types';

const ALL_ROLES: UserRole[] = [
  'ADMIN',
  'MANAGER',
  'ADVISOR',
  'TECHNICIAN',
  'PARTS',
  'QC',
  'BILLING',
];

interface CompanyTeamPanelProps {
  user: PublicUser;
}

export function CompanyTeamPanel({ user }: CompanyTeamPanelProps) {
  const userRoles = user.roles && user.roles.length > 0 ? user.roles : [user.role];
  const isAdmin = userRoles.includes('ADMIN');

  const [overview, setOverview] = useState<CompanyOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'info' | 'error'; text: string } | null>(null);

  // Branch creation form
  const [showBranchForm, setShowBranchForm] = useState(false);
  const [branchName, setBranchName] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [branchCity, setBranchCity] = useState('');
  const [savingBranch, setSavingBranch] = useState(false);

  // Invitation form
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePrimaryRole, setInvitePrimaryRole] = useState<UserRole>('TECHNICIAN');
  const [inviteExtraRoles, setInviteExtraRoles] = useState<UserRole[]>([]);
  const [inviteBranches, setInviteBranches] = useState<string[]>([]);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [latestInviteToken, setLatestInviteToken] = useState<{
    email: string;
    token: string;
    notice: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Edit member modal state
  const [editingMember, setEditingMember] = useState<CompanyMemberSummary | null>(null);
  const [editPrimaryRole, setEditPrimaryRole] = useState<UserRole>('TECHNICIAN');
  const [editExtraRoles, setEditExtraRoles] = useState<UserRole[]>([]);
  const [editBranches, setEditBranches] = useState<string[]>([]);
  const [editReason, setEditReason] = useState('');
  const [savingMember, setSavingMember] = useState(false);

  // Transfer modal state
  const [transferMember, setTransferMember] = useState<CompanyMemberSummary | null>(null);
  const [transferToBranches, setTransferToBranches] = useState<string[]>([]);
  const [transferReason, setTransferReason] = useState('');
  const [savingTransfer, setSavingTransfer] = useState(false);

  // Status change modal state
  const [statusTarget, setStatusTarget] = useState<{
    member: CompanyMemberSummary;
    nextStatus: MembershipStatus;
  } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getCompanyOverview();
      setOverview(data);
      if (inviteBranches.length === 0 && data.branches.length > 0) {
        const defaultBid =
          data.branches.find((b) => user.allowedBranchIds.includes(b.id))?.id ??
          data.branches[0].id;
        setInviteBranches([defaultBid]);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load workshop company and team details.',
      );
    } finally {
      setLoading(false);
    }
  }, [inviteBranches.length, user.allowedBranchIds]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  function toggleValue<T extends string>(list: T[], value: T): T[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  }

  function branchNameFor(branchId: string): string {
    return overview?.branches.find((b) => b.id === branchId)?.name ?? branchId;
  }

  async function handleCreateBranch(e: FormEvent) {
    e.preventDefault();
    setSavingBranch(true);
    setNotice(null);
    try {
      const res = await api.createCompanyBranch({
        name: branchName.trim(),
        code: branchCode.trim() || undefined,
        city: branchCity.trim() || undefined,
      });
      setBranchName('');
      setBranchCode('');
      setBranchCity('');
      setShowBranchForm(false);
      setNotice({
        kind: 'success',
        text: `Added branch "${res.branch.name}". You can now assign employees or create branch-specific setups for it.`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to add branch.',
      });
    } finally {
      setSavingBranch(false);
    }
  }

  async function handleCreateInvite(e: FormEvent) {
    e.preventDefault();
    setSendingInvite(true);
    setNotice(null);
    setLatestInviteToken(null);
    try {
      const roles = Array.from(new Set<UserRole>([invitePrimaryRole, ...inviteExtraRoles]));
      const res = await api.createEmployeeInvitation({
        email: inviteEmail.trim(),
        role: invitePrimaryRole,
        roles,
        branchIds: inviteBranches,
        expiresInHours: 72,
      });
      setLatestInviteToken({
        email: res.invitation.email,
        token: res.devInviteToken,
        notice: res.deliveryNotice,
      });
      setInviteEmail('');
      setInviteExtraRoles([]);
      setShowInviteForm(false);
      setNotice({
        kind: 'info',
        text: `Invitation link created for ${res.invitation.email}. No email was sent because email delivery is not configured here.`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to create employee invitation.',
      });
    } finally {
      setSendingInvite(false);
    }
  }

  async function handleRevokeInvite(invitationId: string, email: string) {
    setNotice(null);
    try {
      await api.revokeEmployeeInvitation(invitationId);
      setNotice({ kind: 'success', text: `Revoked pending invitation for ${email}.` });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to revoke invitation.',
      });
    }
  }

  async function handleSaveMemberEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingMember) return;
    setSavingMember(true);
    setNotice(null);
    try {
      const roles = Array.from(new Set<UserRole>([editPrimaryRole, ...editExtraRoles]));
      const res = await api.updateCompanyMembership(editingMember.membershipId, {
        role: editPrimaryRole,
        roles,
        branchIds: editBranches,
        reason: editReason.trim() || undefined,
      });
      setEditingMember(null);
      setNotice({
        kind: 'success',
        text: `Updated access for ${editingMember.displayName}. ${res.revokedSessions > 0 ? 'Active sessions were signed out so the new permissions take effect immediately.' : 'Changes apply on next sign-in.'}`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update employee access.',
      });
    } finally {
      setSavingMember(false);
    }
  }

  async function handleSaveTransfer(e: FormEvent) {
    e.preventDefault();
    if (!transferMember) return;
    setSavingTransfer(true);
    setNotice(null);
    try {
      const res = await api.transferMemberBranches(transferMember.membershipId, {
        toBranchIds: transferToBranches,
        reason: transferReason.trim(),
      });
      setTransferMember(null);
      setTransferReason('');
      setNotice({
        kind: 'success',
        text: `Recorded branch transfer for ${transferMember.displayName}.${
          res.transferLog.openJobsFlaggedForReview > 0
            ? ` ${res.transferLog.openJobsFlaggedForReview} open job card(s) were flagged for manager reassignment.`
            : ''
        }`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to transfer employee.',
      });
    } finally {
      setSavingTransfer(false);
    }
  }

  async function handleConfirmStatus(e: FormEvent) {
    e.preventDefault();
    if (!statusTarget) return;
    setSavingStatus(true);
    setNotice(null);
    try {
      const res = await api.updateCompanyMembershipStatus(statusTarget.member.membershipId, {
        status: statusTarget.nextStatus,
        reason: statusReason.trim(),
      });
      const name = statusTarget.member.displayName;
      const next = statusTarget.nextStatus;
      setStatusTarget(null);
      setStatusReason('');
      setNotice({
        kind: 'success',
        text:
          next === 'ACTIVE'
            ? `Reactivated ${name}.`
            : `Set ${name} to ${next.toLowerCase()}. ${res.revokedSessions} active session(s) signed out immediately.`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update employee status.',
      });
    } finally {
      setSavingStatus(false);
    }
  }

  if (loading && !overview) {
    return (
      <div className="bg-white border border-[#DCE4EE] rounded-xl p-10 text-center text-[14px] text-[#475569]">
        Loading company branches and team roster...
      </div>
    );
  }

  if (error && !overview) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-[14px] text-red-800 flex items-start gap-3">
        <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
        <div className="space-y-2">
          <div className="font-semibold">Unable to load Company &amp; Team settings</div>
          <div>{error}</div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 text-[13px] font-semibold bg-white border border-red-300 rounded-lg hover:bg-red-100"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!overview) return null;

  const availableInviteRoles = isAdmin
    ? ALL_ROLES
    : ALL_ROLES.filter((r) => r !== 'ADMIN');
  const availableInviteBranches = isAdmin
    ? overview.branches
    : overview.branches.filter((b) => user.allowedBranchIds.includes(b.id));

  return (
    <div className="space-y-6">
      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-3 px-4 py-3 rounded-xl border text-[13px] ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : notice.kind === 'info'
                ? 'bg-blue-50 border-blue-200 text-blue-900'
                : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : notice.kind === 'info' ? (
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[12px] font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Honest Auth & Email Readiness Banner */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px] text-amber-950">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold">
              {overview.authStatus.demoModeEnabled
                ? 'Development & manual onboarding active'
                : 'Local sign-in active (external sign-in not configured)'}
            </div>
            <div className="text-amber-900">
              Google Sign-In and automatic email delivery are not configured in this environment. Invitations produce a one-time setup token to share manually — no email is sent automatically.
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold bg-white border border-amber-300 rounded-lg hover:bg-amber-100 shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Latest One-Time Invitation Token Banner */}
      {latestInviteToken && (
        <div className="bg-[#EAF1FF] border border-blue-200 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[14px] font-semibold text-[#0B1930]">
              One-Time Invitation Token for {latestInviteToken.email}
            </div>
            <span className="text-[11px] font-semibold uppercase tracking-wide text-blue-800 bg-white border border-blue-200 px-2 py-0.5 rounded">
              Shown once · Not emailed
            </span>
          </div>
          <p className="text-[12px] text-[#334155]">{latestInviteToken.notice}</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <code className="flex-1 px-3 py-2 bg-white border border-blue-200 rounded-lg text-[12px] text-[#0F172A] break-all font-mono">
              {latestInviteToken.token}
            </code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(latestInviteToken.token);
                setCopiedToken(true);
                setTimeout(() => setCopiedToken(false), 2000);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold bg-[#155EEF] text-white rounded-lg hover:bg-[#1048C7] shrink-0"
            >
              {copiedToken ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copiedToken ? 'Copied' : 'Copy Token'}
            </button>
          </div>
        </div>
      )}

      {/* Company Overview & Branches */}
      <section className="bg-white border border-[#DCE4EE] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DCE4EE] pb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#EAF1FF] text-[#155EEF] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-[17px] font-semibold text-[#0F172A]">
                {overview.company.name}
              </h2>
              <p className="text-[13px] text-[#475569] mt-0.5">
                {overview.branches.length} branch{overview.branches.length === 1 ? '' : 'es'} · {overview.members.length} team member{overview.members.length === 1 ? '' : 's'} · Currency {overview.company.currencyCode} · Timezone {overview.company.timezone}
              </p>
            </div>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowBranchForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-semibold text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Branch
            </button>
          )}
        </div>

        {/* Standard Configuration Pack Snapshot */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-[13px]">
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#475569]">Published Setups</div>
            <div className="text-[20px] font-semibold text-[#0F172A] mt-0.5">
              {overview.configSummary.publishedSetupCount}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#475569]">Master Lists</div>
            <div className="text-[20px] font-semibold text-[#0F172A] mt-0.5">
              {overview.configSummary.publishedMasterCount}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#475569]">Branding Profiles</div>
            <div className="text-[20px] font-semibold text-[#0F172A] mt-0.5">
              {overview.configSummary.publishedBrandingCount}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#475569]">Report Templates</div>
            <div className="text-[20px] font-semibold text-[#0F172A] mt-0.5">
              {overview.configSummary.publishedReportTemplateCount}
            </div>
          </div>
        </div>

        {showBranchForm && isAdmin && (
          <form
            onSubmit={handleCreateBranch}
            className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                Branch Name *
              </label>
              <input
                type="text"
                required
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="e.g. Coimbatore Main Workshop"
                className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                Short Code
              </label>
              <input
                type="text"
                value={branchCode}
                onChange={(e) => setBranchCode(e.target.value)}
                placeholder="e.g. CBE"
                className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                City
              </label>
              <input
                type="text"
                value={branchCity}
                onChange={(e) => setBranchCity(e.target.value)}
                placeholder="e.g. Coimbatore"
                className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
              />
            </div>
            <div className="sm:col-span-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBranchForm(false)}
                className="px-3.5 py-2 text-[13px] font-semibold text-[#334155] bg-white border border-[#DCE4EE] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBranch}
                className="px-4 py-2 text-[13px] font-semibold text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg"
              >
                {savingBranch ? 'Adding...' : 'Create Branch'}
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {overview.branches.map((branch) => (
            <div
              key={branch.id}
              className="p-3.5 rounded-lg border border-[#DCE4EE] bg-white flex items-start justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[#0F172A] truncate">
                  {branch.name}
                </div>
                <div className="text-[12px] text-[#475569] mt-0.5 truncate">
                  {branch.city ? `${branch.city} · ` : ''}
                  {branch.code ? `Code ${branch.code}` : branch.id}
                </div>
              </div>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                {branch.active === false ? 'Inactive' : 'Active'}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Employees & Memberships */}
      <section className="bg-white border border-[#DCE4EE] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DCE4EE] pb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-slate-100 text-[#0B1930] flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-[#0F172A]">
                Employees &amp; Branch Access
              </h3>
              <p className="text-[13px] text-[#475569] mt-0.5">
                Assign roles and branches safely. Changing roles, branches, or status immediately signs out affected active sessions. Independent QC sign-off remains enforced even when a user holds multiple roles.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowInviteForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-[13px] font-semibold text-white bg-[#0B1930] hover:bg-slate-800 rounded-lg shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            Invite Employee
          </button>
        </div>

        {showInviteForm && (
          <form
            onSubmit={handleCreateInvite}
            className="p-4 rounded-xl bg-[#F8FAFC] border border-[#DCE4EE] space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                  Employee Email *
                </label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="name@yourworkshop.com"
                  className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                  Primary Role *
                </label>
                <select
                  value={invitePrimaryRole}
                  onChange={(e) => setInvitePrimaryRole(e.target.value as UserRole)}
                  className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                >
                  {availableInviteRoles.map((r) => (
                    <option key={r} value={r}>
                      {formatRoleLabel(r)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="text-[12px] font-semibold text-[#334155] mb-1.5">
                Additional Roles (optional)
              </div>
              <div className="flex flex-wrap gap-2">
                {availableInviteRoles
                  .filter((r) => r !== invitePrimaryRole)
                  .map((r) => {
                    const checked = inviteExtraRoles.includes(r);
                    return (
                      <label
                        key={r}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] cursor-pointer ${
                          checked
                            ? 'bg-[#EAF1FF] border-blue-300 text-[#155EEF] font-semibold'
                            : 'bg-white border-[#DCE4EE] text-[#334155]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => setInviteExtraRoles((prev) => toggleValue(prev, r))}
                        />
                        {formatRoleLabel(r)}
                      </label>
                    );
                  })}
              </div>
            </div>

            <div>
              <div className="text-[12px] font-semibold text-[#334155] mb-1.5">
                Permitted Branches *
              </div>
              <div className="flex flex-wrap gap-2">
                {availableInviteBranches.map((b) => {
                  const checked = inviteBranches.includes(b.id);
                  return (
                    <label
                      key={b.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] cursor-pointer ${
                        checked
                          ? 'bg-[#EAF1FF] border-blue-300 text-[#155EEF] font-semibold'
                          : 'bg-white border-[#DCE4EE] text-[#334155]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setInviteBranches((prev) => toggleValue(prev, b.id))}
                      />
                      {b.name}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[#DCE4EE]">
              <span className="text-[12px] text-[#475569]">
                Expires in 72 hours · Single-use token shown once (no email sent).
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowInviteForm(false)}
                  className="px-3.5 py-2 text-[13px] font-semibold text-[#334155] bg-white border border-[#DCE4EE] rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingInvite || inviteBranches.length === 0}
                  className="px-4 py-2 text-[13px] font-semibold text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg"
                >
                  {sendingInvite ? 'Creating...' : 'Create Invitation Token'}
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-[#DCE4EE] text-[#475569]">
                <th className="py-2.5 pr-3 font-semibold">Employee</th>
                <th className="py-2.5 px-3 font-semibold">Roles</th>
                <th className="py-2.5 px-3 font-semibold">Branches</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                {isAdmin && <th className="py-2.5 pl-3 font-semibold text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {overview.members.map((m) => (
                <tr key={m.membershipId} className="hover:bg-slate-50/70">
                  <td className="py-3 pr-3 align-top">
                    <div className="font-semibold text-[#0F172A]">{m.displayName}</div>
                    <div className="text-[12px] text-[#475569] font-mono">
                      {m.username}
                      {m.email ? ` · ${m.email}` : ''}
                    </div>
                    {m.openAssignedJobCount > 0 && (
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        {m.openAssignedJobCount} active job{m.openAssignedJobCount === 1 ? '' : 's'} assigned
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 align-top">
                    <div className="flex flex-wrap gap-1">
                      {m.roles.map((r) => (
                        <span
                          key={r}
                          className="inline-block px-2 py-0.5 text-[11px] font-semibold rounded bg-[#EAF1FF] text-[#155EEF] border border-blue-200"
                        >
                          {formatRoleLabel(r)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="py-3 px-3 align-top text-[#334155]">
                    {m.allowedBranchIds.map(branchNameFor).join(', ') || 'None'}
                  </td>
                  <td className="py-3 px-3 align-top">
                    <span
                      className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${
                        m.status === 'ACTIVE'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : m.status === 'SUSPENDED'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                      }`}
                    >
                      {m.status === 'ACTIVE'
                        ? 'Active'
                        : m.status === 'SUSPENDED'
                          ? 'Suspended'
                          : 'Deactivated'}
                    </span>
                  </td>
                  {isAdmin && (
                    <td className="py-3 pl-3 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMember(m);
                            setEditPrimaryRole(m.role);
                            setEditExtraRoles(m.roles.filter((r) => r !== m.role));
                            setEditBranches([...m.allowedBranchIds]);
                            setEditReason('');
                          }}
                          className="px-2.5 py-1 text-[12px] font-semibold text-[#0F172A] bg-white border border-[#DCE4EE] rounded-md hover:bg-slate-50"
                        >
                          Edit Access
                        </button>
                        {overview.branches.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setTransferMember(m);
                              setTransferToBranches([...m.allowedBranchIds]);
                              setTransferReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-semibold text-[#155EEF] bg-white border border-blue-200 rounded-md hover:bg-blue-50"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            Transfer
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setStatusTarget({
                              member: m,
                              nextStatus: m.status === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE',
                            });
                            setStatusReason('');
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-semibold rounded-md border ${
                            m.status === 'ACTIVE'
                              ? 'text-red-700 bg-white border-red-200 hover:bg-red-50'
                              : 'text-emerald-800 bg-white border-emerald-200 hover:bg-emerald-50'
                          }`}
                        >
                          {m.status === 'ACTIVE' ? (
                            <>
                              <Ban className="w-3.5 h-3.5" />
                              Deactivate
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Reactivate
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Invitations List */}
      <section className="bg-white border border-[#DCE4EE] rounded-xl p-5 sm:p-6 space-y-4">
        <div className="border-b border-[#DCE4EE] pb-3">
          <h3 className="text-[16px] font-semibold text-[#0F172A]">Invitations</h3>
          <p className="text-[13px] text-[#475569] mt-0.5">
            Track pending, accepted, revoked, and expired invitations. Tokens expire after 72 hours and can only be used once by the matching email address.
          </p>
        </div>
        {overview.invitations.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-[#64748B]">
            No invitations have been created yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[#DCE4EE] text-[#475569]">
                  <th className="py-2 pr-3 font-semibold">Email</th>
                  <th className="py-2 px-3 font-semibold">Roles</th>
                  <th className="py-2 px-3 font-semibold">Branches</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                  <th className="py-2 px-3 font-semibold">Expires</th>
                  <th className="py-2 pl-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {overview.invitations.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 pr-3 font-medium text-[#0F172A]">{inv.email}</td>
                    <td className="py-2.5 px-3 text-[#334155]">
                      {inv.roles.map(formatRoleLabel).join(', ')}
                    </td>
                    <td className="py-2.5 px-3 text-[#334155]">
                      {inv.branchIds.map(branchNameFor).join(', ')}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${
                          inv.status === 'PENDING'
                            ? 'bg-blue-50 text-blue-800 border-blue-200'
                            : inv.status === 'ACCEPTED'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-700 border-slate-300'
                        }`}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[12px] text-[#475569]">
                      {new Date(inv.expiresAt).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      {inv.status === 'PENDING' ? (
                        <button
                          type="button"
                          onClick={() => void handleRevokeInvite(inv.id, inv.email)}
                          className="text-[12px] font-semibold text-red-700 hover:underline"
                        >
                          Revoke
                        </button>
                      ) : (
                        <span className="text-[12px] text-[#94A3B8]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Branch Transfer Audit History */}
      {overview.transferLogs.length > 0 && (
        <section className="bg-white border border-[#DCE4EE] rounded-xl p-5 sm:p-6 space-y-3">
          <h3 className="text-[16px] font-semibold text-[#0F172A]">Branch Transfer History</h3>
          <div className="divide-y divide-[#E2E8F0] text-[13px]">
            {overview.transferLogs.map((log) => (
              <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#0F172A]">{log.userDisplayName}</span>{' '}
                  <span className="text-[#475569]">
                    moved from {log.fromBranchIds.map(branchNameFor).join(', ')} to{' '}
                    {log.toBranchIds.map(branchNameFor).join(', ')} — {log.reason}
                  </span>
                </div>
                <div className="text-[12px] text-[#64748B] shrink-0">
                  Approved by {log.approvedByName} · {new Date(log.createdAt).toLocaleDateString()}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Edit Access Modal */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveMemberEdit}
            className="bg-white rounded-xl border border-[#DCE4EE] shadow-xl max-w-lg w-full p-6 space-y-4"
          >
            <h4 className="text-[17px] font-semibold text-[#0F172A]">
              Edit Access — {editingMember.displayName}
            </h4>
            <div>
              <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                Primary Role
              </label>
              <select
                value={editPrimaryRole}
                onChange={(e) => setEditPrimaryRole(e.target.value as UserRole)}
                className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="text-[12px] font-semibold text-[#334155] mb-1.5">
                Additional Roles
              </div>
              <div className="flex flex-wrap gap-2">
                {ALL_ROLES.filter((r) => r !== editPrimaryRole).map((r) => (
                  <label key={r} className="inline-flex items-center gap-1.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={editExtraRoles.includes(r)}
                      onChange={() => setEditExtraRoles((prev) => toggleValue(prev, r))}
                    />
                    {formatRoleLabel(r)}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-semibold text-[#334155] mb-1.5">
                Permitted Branches *
              </div>
              <div className="flex flex-wrap gap-2">
                {overview.branches.map((b) => (
                  <label key={b.id} className="inline-flex items-center gap-1.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={editBranches.includes(b.id)}
                      onChange={() => setEditBranches((prev) => toggleValue(prev, b.id))}
                    />
                    {b.name}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                Reason (optional)
              </label>
              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="e.g. Added QC certification role"
                className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE4EE]">
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="px-3.5 py-2 text-[13px] font-semibold border border-[#DCE4EE] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingMember || editBranches.length === 0}
                className="px-4 py-2 text-[13px] font-semibold text-white bg-[#155EEF] rounded-lg disabled:opacity-50"
              >
                {savingMember ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Transfer Modal */}
      {transferMember && (
        <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTransfer}
            className="bg-white rounded-xl border border-[#DCE4EE] shadow-xl max-w-lg w-full p-6 space-y-4"
          >
            <h4 className="text-[17px] font-semibold text-[#0F172A]">
              Transfer Branches — {transferMember.displayName}
            </h4>
            <div>
              <div className="text-[12px] font-semibold text-[#334155] mb-1.5">
                Destination Branches *
              </div>
              <div className="flex flex-wrap gap-2">
                {overview.branches.map((b) => (
                  <label key={b.id} className="inline-flex items-center gap-1.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={transferToBranches.includes(b.id)}
                      onChange={() => setTransferToBranches((prev) => toggleValue(prev, b.id))}
                    />
                    {b.name}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                Transfer Reason *
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="e.g. Covering peak demand at second branch"
                className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE4EE]">
              <button
                type="button"
                onClick={() => setTransferMember(null)}
                className="px-3.5 py-2 text-[13px] font-semibold border border-[#DCE4EE] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingTransfer || transferToBranches.length === 0}
                className="px-4 py-2 text-[13px] font-semibold text-white bg-[#155EEF] rounded-lg disabled:opacity-50"
              >
                {savingTransfer ? 'Transferring...' : 'Confirm Transfer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Status Confirmation Modal */}
      {statusTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1930]/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmStatus}
            className="bg-white rounded-xl border border-[#DCE4EE] shadow-xl max-w-md w-full p-6 space-y-4"
          >
            <h4 className="text-[17px] font-semibold text-[#0F172A]">
              {statusTarget.nextStatus === 'ACTIVE' ? 'Reactivate' : 'Deactivate'}{' '}
              {statusTarget.member.displayName}
            </h4>
            <p className="text-[13px] text-[#475569]">
              {statusTarget.nextStatus === 'ACTIVE'
                ? 'This employee will be able to sign in again with their assigned roles and branches.'
                : 'This immediately signs out all active sessions for this employee in your company. Historical job records and approvals remain preserved.'}
            </p>
            <div>
              <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                Reason *
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="Record a brief reason for the audit log"
                className="w-full px-3 min-h-[40px] text-[13px] border border-[#DCE4EE] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE4EE]">
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                className="px-3.5 py-2 text-[13px] font-semibold border border-[#DCE4EE] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStatus}
                className={`px-4 py-2 text-[13px] font-semibold text-white rounded-lg disabled:opacity-50 ${
                  statusTarget.nextStatus === 'ACTIVE' ? 'bg-emerald-700' : 'bg-red-700'
                }`}
              >
                {savingStatus ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
