import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, AlertCircle, Eye, EyeOff, ArrowRight, Building2, UserPlus, Info } from 'lucide-react';
import { api, ApiError } from '../api';
import { formatBranchName, formatRoleLabel } from '../ui/labels';
import { InlineAlert } from '../ui/components';
import type { DemoAccountSummary, HealthResponse, PublicUser, UserRole } from '../../shared/types';

const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  ADVISOR: 'Bookings, vehicle check-in, estimates & customer approval',
  MANAGER: 'Cross-branch oversight, technician assignment & repeat flags',
  TECHNICIAN: 'Diagnosis, Collective Repair Intelligence & repair execution',
  PARTS: 'Parts reservation, stock allocation & no-parts confirmation',
  QC: 'Independent quality verification & release readiness',
  BILLING: 'Invoicing, manual demo settlement & vehicle release',
  ADMIN: 'Seed import verification, indexing & runtime diagnostics',
};

interface LoginViewProps {
  health: HealthResponse | null;
  demoMode: boolean;
  demoAccounts: DemoAccountSummary[];
  onSuccess: (user: PublicUser) => void;
}

export function LoginView({ health, demoMode, demoAccounts, onSuccess }: LoginViewProps) {
  const [authTab, setAuthTab] = useState<'login' | 'register' | 'invite'>('login');
  const [username, setUsername] = useState(demoMode ? 'advisor.chn' : '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [demoSubmittingUser, setDemoSubmittingUser] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Register Workshop form state
  const [companyName, setCompanyName] = useState('');
  const [companySlug, setCompanySlug] = useState('');
  const [firstBranchName, setFirstBranchName] = useState('');
  const [firstBranchCity, setFirstBranchCity] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerUsername, setOwnerUsername] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');

  // Accept Invitation form state
  const [inviteToken, setInviteToken] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteUsername, setInviteUsername] = useState('');
  const [invitePassword, setInvitePassword] = useState('');

  const isBusy = submitting || demoSubmittingUser !== null;
  const storeCorrupted = Boolean(health?.store.corrupted);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login(username.trim(), password);
      onSuccess(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.message} (${err.code})`);
      } else {
        setError('Unable to reach authentication server.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOneClickDemoLogin(targetUsername: string) {
    if (!demoMode || storeCorrupted || isBusy) return;
    setError(null);
    setDemoSubmittingUser(targetUsername);
    try {
      const res = await api.demoLogin(targetUsername);
      onSuccess(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.message} (${err.code})`);
      } else {
        setError('Unable to complete demo authentication.');
      }
    } finally {
      setDemoSubmittingUser(null);
    }
  }

  async function handleRegisterWorkshop(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.provisionCompany({
        companyName: companyName.trim(),
        slug: companySlug.trim().toLowerCase(),
        firstBranchName: firstBranchName.trim(),
        firstBranchCity: firstBranchCity.trim() || undefined,
        ownerName: ownerName.trim(),
        ownerEmail: ownerEmail.trim(),
        ownerUsername: ownerUsername.trim().toLowerCase(),
        ownerPassword,
      });
      onSuccess(res.ownerUser);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.message} (${err.code})`);
      } else {
        setError('Unable to register workshop company.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAcceptInvite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.acceptInvitation({
        token: inviteToken.trim(),
        email: inviteEmail.trim(),
        displayName: inviteDisplayName.trim(),
        username: inviteUsername.trim().toLowerCase(),
        password: invitePassword,
      });
      onSuccess(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.message} (${err.code})`);
      } else {
        setError('Unable to accept invitation.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#F1F5F9] flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div
        className={`w-full mx-auto grid grid-cols-1 gap-6 items-start ${
          demoMode ? 'max-w-6xl lg:grid-cols-12' : 'max-w-md'
        }`}
      >
        <section
          aria-labelledby="login-heading"
          className={`${
            demoMode ? 'lg:col-span-5' : 'w-full'
          } bg-white border border-[#DCE4EE] rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden`}
        >
          <div className="bg-[#0B1930] px-6 py-5 text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#155EEF] flex items-center justify-center font-bold text-base">
                Z
              </div>
              <div>
                <h1 id="login-heading" className="text-[20px] font-semibold tracking-tight leading-tight">
                  Z Auto
                </h1>
                <p className="text-[12px] text-slate-300 mt-0.5">
                  Automotive Workshop Management
                </p>
              </div>
            </div>
            <ShieldCheck className="w-5 h-5 text-blue-300 shrink-0" aria-hidden="true" />
          </div>

          <div className="p-6 sm:p-7 space-y-5">
            {storeCorrupted && (
              <InlineAlert tone="error" title="Store Integrity Alert">
                {health?.store.error}
              </InlineAlert>
            )}

            <div className="grid grid-cols-3 gap-1 p-1 bg-[#F1F5F9] rounded-lg border border-[#DCE4EE]">
              {(
                [
                  ['login', 'Sign In'],
                  ['register', 'New Workshop'],
                  ['invite', 'Accept Invite'],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setAuthTab(tab);
                  }}
                  className={`py-2 px-2 text-[12px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    authTab === tab
                      ? 'bg-white text-[#0B1930] shadow-xs'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {authTab === 'login' && (
              <>
                <form onSubmit={handleSubmit} className="space-y-4" noValidate={false}>
                  <div>
                    <label
                      htmlFor="zauto-username"
                      className="block text-[13px] font-medium text-[#334155] mb-1.5"
                    >
                      Workshop Username <span className="text-[#B91C1C]">*</span>
                    </label>
                    <input
                      id="zauto-username"
                      name="username"
                      type="text"
                      autoComplete="username"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full px-3.5 min-h-[44px] text-[14px] bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A]"
                      placeholder={demoMode ? 'e.g. advisor.chn' : 'Enter workshop username'}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="zauto-password"
                      className="block text-[13px] font-medium text-[#334155] mb-1.5"
                    >
                      Password <span className="text-[#B91C1C]">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="zauto-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full pl-3.5 pr-11 min-h-[44px] text-[14px] bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A]"
                        placeholder={demoMode ? 'Enter demo password' : 'Enter password'}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        className="absolute inset-y-0 right-0 px-3 flex items-center text-[#334155] hover:text-[#0F172A] rounded-r-lg"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      aria-live="polite"
                      className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-[#B91C1C]"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isBusy || storeCorrupted}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{submitting ? 'Signing in...' : 'Sign In with Credentials'}</span>
                  </button>
                </form>

                <div className="pt-4 border-t border-[#DCE4EE] text-[13px] text-[#334155] space-y-1.5">
                  <p>
                    Authenticated server session with role-based access control and branch isolation.
                  </p>
                  {demoMode && (
                    <p>
                      Demo password ({' '}
                      <span className="font-mono text-[#0F172A]">README.md</span>):{' '}
                      <span className="font-mono font-medium text-[#0F172A]">ZAutoDemo#2026</span>
                    </p>
                  )}
                </div>
              </>
            )}

            {authTab === 'register' && (
              <form onSubmit={handleRegisterWorkshop} className="space-y-3.5">
                <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[12px] text-amber-950">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    Creates a new isolated workshop with its own first branch and standard setup pack. Google Sign-In is not yet configured here, so this uses a local owner password.
                  </span>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                    Workshop Company Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => {
                      setCompanyName(e.target.value);
                      if (!companySlug) {
                        setCompanySlug(
                          e.target.value
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, '-')
                            .replace(/^-+|-+$/g, '')
                            .slice(0, 48),
                        );
                      }
                    }}
                    placeholder="e.g. Apex Motors"
                    className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      Workshop Code *
                    </label>
                    <input
                      type="text"
                      required
                      value={companySlug}
                      onChange={(e) => setCompanySlug(e.target.value.toLowerCase())}
                      placeholder="apex-motors"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      City
                    </label>
                    <input
                      type="text"
                      value={firstBranchCity}
                      onChange={(e) => setFirstBranchCity(e.target.value)}
                      placeholder="e.g. Bengaluru"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                    First Branch Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={firstBranchName}
                    onChange={(e) => setFirstBranchName(e.target.value)}
                    placeholder="e.g. Indiranagar Main"
                    className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      Owner Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="Full name"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      Owner Email *
                    </label>
                    <input
                      type="email"
                      required
                      value={ownerEmail}
                      onChange={(e) => setOwnerEmail(e.target.value)}
                      placeholder="owner@workshop.com"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      Username *
                    </label>
                    <input
                      type="text"
                      required
                      value={ownerUsername}
                      onChange={(e) => setOwnerUsername(e.target.value.toLowerCase())}
                      placeholder="owner.apex"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      Password (min 8) *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={ownerPassword}
                      onChange={(e) => setOwnerPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                </div>
                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-[#B91C1C]"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={isBusy || storeCorrupted}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg"
                >
                  <Building2 className="w-4 h-4" />
                  <span>{submitting ? 'Setting up workshop...' : 'Create Workshop Account'}</span>
                </button>
              </form>
            )}

            {authTab === 'invite' && (
              <form onSubmit={handleAcceptInvite} className="space-y-3.5">
                <div className="flex items-start gap-2 p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-[12px] text-blue-950">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-700" />
                  <span>
                    Paste the single-use invitation token shared by your workshop administrator. Tokens expire after 72 hours and require a matching email address.
                  </span>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                    Invitation Token *
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteToken}
                    onChange={(e) => setInviteToken(e.target.value)}
                    placeholder="Paste one-time token"
                    className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                    Invited Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="name@workshop.com"
                    className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={inviteDisplayName}
                      onChange={(e) => setInviteDisplayName(e.target.value)}
                      placeholder="Your name"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                      Username *
                    </label>
                    <input
                      type="text"
                      required
                      value={inviteUsername}
                      onChange={(e) => setInviteUsername(e.target.value.toLowerCase())}
                      placeholder="your.username"
                      className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#334155] mb-1">
                    Password (min 8) *
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={invitePassword}
                    onChange={(e) => setInvitePassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 min-h-[40px] text-[13px] bg-white border border-[#DCE4EE] rounded-lg"
                  />
                </div>
                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-[#B91C1C]"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={isBusy || storeCorrupted}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[44px] text-[14px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{submitting ? 'Joining workshop...' : 'Accept Invitation & Join'}</span>
                </button>
              </form>
            )}
          </div>
        </section>

        {demoMode && (
          <section
            aria-labelledby="demo-roles-heading"
            className="lg:col-span-7 bg-white border border-[#DCE4EE] rounded-xl p-6 sm:p-7 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
          >
            <div className="border-b border-[#DCE4EE] pb-4 mb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="demo-roles-heading" className="text-[18px] font-semibold text-[#0F172A]">
                  One-Click Demo Role Sign-In
                </h2>
                <span className="text-[12px] font-medium text-[#155EEF] bg-[#EAF1FF] px-2.5 py-1 rounded-md">
                  Demo Mode Active
                </span>
              </div>
              <p className="text-[13px] text-[#334155] mt-1">
                Sign in directly as any workshop role using verified backend authentication and an isolated session cookie.
              </p>
            </div>

            {demoAccounts.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[#334155]">
                Loading demo accounts...
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] text-[#334155]">
                      <th scope="col" className="py-2.5 pr-3 font-medium">
                        Role & Account
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-medium">
                        Branch Access
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-medium">
                        Responsibilities
                      </th>
                      <th scope="col" className="py-2.5 pl-3 font-medium text-right">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE4EE]">
                    {demoAccounts.map((acct) => {
                      const signingThis = demoSubmittingUser === acct.username;
                      return (
                        <tr
                          key={acct.id}
                          className={
                            username === acct.username ? 'bg-[#EAF1FF]/50' : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-3 pr-3 align-top">
                            <div className="font-semibold text-[#0F172A]">
                              {formatRoleLabel(acct.role)}
                            </div>
                            <div className="font-mono text-[12px] text-[#334155]">
                              {acct.username}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-[#334155] align-top whitespace-nowrap">
                            {acct.allowedBranchIds.map(formatBranchName).join(', ')}
                          </td>
                          <td className="py-3 px-3 text-[#334155] align-top">
                            {ROLE_DESCRIPTIONS[acct.role]}
                          </td>
                          <td className="py-3 pl-3 text-right align-top whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setUsername(acct.username);
                                  setError(null);
                                }}
                                disabled={isBusy || storeCorrupted}
                                aria-label={`Fill username ${acct.username} in login form`}
                                className="px-2.5 min-h-[36px] text-[13px] font-medium text-[#334155] hover:text-[#0F172A] hover:bg-slate-100 rounded-lg disabled:opacity-50"
                              >
                                Fill
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOneClickDemoLogin(acct.username)}
                                disabled={isBusy || storeCorrupted}
                                aria-label={`Sign in as ${acct.username} (${acct.role})`}
                                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-[13px] font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                              >
                                <span>{signingThis ? 'Signing in...' : 'Sign In'}</span>
                                {!signingThis && (
                                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-5 pt-4 border-t border-[#DCE4EE] text-[12px] text-[#334155]">
              Scope: Collective Repair Intelligence and Digital Repair Proof across authorized demo branches.
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
