import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Menu, RefreshCw } from 'lucide-react';
import { api, ApiError } from './client/api';
import { LoginView } from './client/components/LoginView';
import { Sidebar, type NavRoute } from './client/components/Sidebar';
import { DashboardView } from './client/components/DashboardView';
import { CustomersVehiclesView } from './client/components/CustomersVehiclesView';
import { BookingsView } from './client/components/BookingsView';
import { JobsView } from './client/components/JobsView';
import { InventoryView } from './client/components/InventoryView';
import { RepairKnowledgeView } from './client/components/RepairKnowledgeView';
import { QualityView } from './client/components/QualityView';
import { WorkshopSettingsView } from './client/components/WorkshopSettingsView';
import { DemoUtilitiesView } from './client/components/DemoUtilitiesView';
import { formatBranchName, formatRoleLabel } from './client/ui/labels';
import type {
  Booking,
  Customer,
  DashboardSummaryResponse,
  DemoAccountSummary,
  EvidenceTemplate,
  FollowUpBookingPrefill,
  HealthResponse,
  InventoryItem,
  InventoryReservation,
  JobListItem,
  JobTab,
  PublicUser,
  ResolvedReportBranding,
  Vehicle,
} from './shared/types';

const ROUTE_PATHS: Record<NavRoute, string> = {
  dashboard: '/',
  bookings: '/bookings',
  jobs: '/jobs',
  customers: '/customers',
  inventory: '/inventory',
  knowledge: '/knowledge',
  quality: '/quality',
  settings: '/settings',
  utilities: '/utilities',
};

const ROUTE_LABELS: Record<NavRoute, string> = {
  dashboard: 'Dashboard',
  bookings: 'Bookings & Intake',
  jobs: 'Job Cards',
  customers: 'Customers & Vehicles',
  inventory: 'Parts & Stock',
  knowledge: 'Repair Knowledge',
  quality: 'Quality & Release',
  settings: 'Workshop Settings',
  utilities: 'Demo Utilities',
};

const LAST_JOB_STORAGE_KEY = 'zauto_last_active_job';
const VALID_JOB_TABS: JobTab[] = ['overview', 'diagnosis', 'estimate', 'repairs', 'evidence', 'history'];

function isValidJobTab(value: string | null | undefined): value is JobTab {
  return Boolean(value && VALID_JOB_TABS.includes(value as JobTab));
}

function readLastSavedJobPointer(): { jobId: string; tab: JobTab } | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(LAST_JOB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { jobId?: unknown; tab?: unknown };
    if (typeof parsed.jobId === 'string' && parsed.jobId.trim()) {
      return {
        jobId: parsed.jobId,
        tab: isValidJobTab(typeof parsed.tab === 'string' ? parsed.tab : null)
          ? (parsed.tab as JobTab)
          : 'overview',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeLastSavedJobPointer(jobId: string, tab: JobTab) {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(
      LAST_JOB_STORAGE_KEY,
      JSON.stringify({ jobId, tab, updatedAt: new Date().toISOString() }),
    );
  } catch {
    // ignore storage errors
  }
}

function parseRouteFromPathname(pathname: string): NavRoute | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/login') return null;
  for (const [route, path] of Object.entries(ROUTE_PATHS) as Array<[NavRoute, string]>) {
    if (clean === path) return route;
  }
  return 'dashboard';
}

function buildJobsPath(jobId?: string | null, tab?: JobTab): string {
  if (!jobId) return ROUTE_PATHS.jobs;
  const sp = new URLSearchParams();
  sp.set('job', jobId);
  if (tab && tab !== 'overview') sp.set('tab', tab);
  return `${ROUTE_PATHS.jobs}?${sp.toString()}`;
}

function replacePath(path: string) {
  if (typeof window !== 'undefined') {
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== path) {
      window.history.replaceState(null, '', path);
    }
  }
}

function pushPath(path: string) {
  if (typeof window !== 'undefined') {
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== path) {
      window.history.pushState(null, '', path);
    }
  }
}

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountSummary[]>([]);

  const [dashboard, setDashboard] = useState<DashboardSummaryResponse | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [templates, setTemplates] = useState<EvidenceTemplate[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [reservations, setReservations] = useState<InventoryReservation[]>([]);
  const [effectiveBranding, setEffectiveBranding] = useState<ResolvedReportBranding | null>(null);

  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [activeRoute, setActiveRoute] = useState<NavRoute>('dashboard');
  const [postLoginRoute, setPostLoginRoute] = useState<NavRoute>('dashboard');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJobTab, setSelectedJobTab] = useState<JobTab>('overview');
  const [lastSavedJobPointer, setLastSavedJobPointer] = useState<{ jobId: string; tab: JobTab } | null>(
    () => readLastSavedJobPointer(),
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dashLoading, setDashLoading] = useState(false);
  const [dashError, setDashError] = useState<string | null>(null);
  const [switchingRole, setSwitchingRole] = useState(false);
  const [followUpPrefill, setFollowUpPrefill] = useState<FollowUpBookingPrefill | null>(null);

  const loadHealthAndSession = useCallback(async () => {
    setInitializing(true);
    try {
      const [h, demoRes] = await Promise.all([
        api.getHealth().catch(() => null),
        api.getDemoAccounts().catch(() => ({ demoMode: false, accounts: [] })),
      ]);
      setHealth(h);
      const isDemo = Boolean(demoRes.demoMode && (h?.runtime.demoMode ?? true));
      setDemoMode(isDemo);
      setDemoAccounts(isDemo ? demoRes.accounts : []);

      const currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
      const currentSearch =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const requestedRoute = parseRouteFromPathname(currentPath);
      const urlJobId = currentSearch?.get('job') ?? null;
      const urlJobTab = currentSearch?.get('tab') ?? null;

      try {
        const session = await api.getSession();
        if (session.authenticated && session.user) {
          setUser(session.user);
          const resolved = urlJobId ? 'jobs' : (requestedRoute ?? 'dashboard');
          setActiveRoute(resolved);
          if (resolved === 'jobs' && urlJobId) {
            const resolvedTab: JobTab = isValidJobTab(urlJobTab) ? urlJobTab : 'overview';
            setSelectedJobId(urlJobId);
            setSelectedJobTab(resolvedTab);
            replacePath(buildJobsPath(urlJobId, resolvedTab));
          } else {
            replacePath(ROUTE_PATHS[resolved]);
          }
        } else {
          setUser(null);
          if (urlJobId) {
            setPostLoginRoute('jobs');
            setSelectedJobId(urlJobId);
            setSelectedJobTab(isValidJobTab(urlJobTab) ? urlJobTab : 'overview');
          } else if (requestedRoute) {
            setPostLoginRoute(requestedRoute);
          }
          replacePath('/login');
        }
      } catch {
        setUser(null);
        if (urlJobId) {
          setPostLoginRoute('jobs');
          setSelectedJobId(urlJobId);
          setSelectedJobTab(isValidJobTab(urlJobTab) ? urlJobTab : 'overview');
        } else if (requestedRoute) {
          setPostLoginRoute(requestedRoute);
        }
        replacePath('/login');
      }
    } finally {
      setInitializing(false);
    }
  }, []);

  const loadWorkspaceData = useCallback(async (branch: string) => {
    setDashLoading(true);
    setDashError(null);
    try {
      const [h, d, cRes, vRes, bRes, jRes, tRes, invRes, brandRes] = await Promise.all([
        api.getHealth(),
        api.getDashboard(branch),
        api.getCustomers(branch),
        api.getVehicles(branch),
        api.getBookings(branch),
        api.getJobs({ branchId: branch }),
        api.getTemplates(),
        api.getInventory(),
        api.getEffectiveBranding(branch).catch(() => null),
      ]);
      setHealth(h);
      setDashboard(d);
      setCustomers(cRes.customers);
      setVehicles(vRes.vehicles);
      setBookings(bRes.bookings);
      setJobs(jRes.jobs);
      setTemplates(tRes.templates);
      setInventory(invRes.items);
      setReservations(invRes.reservations);
      if (brandRes) setEffectiveBranding(brandRes);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        replacePath('/login');
      } else {
        setDashError(err instanceof ApiError ? err.message : 'Failed to load workshop data');
      }
    } finally {
      setDashLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealthAndSession();
  }, [loadHealthAndSession]);

  useEffect(() => {
    if (user) {
      void loadWorkspaceData(branchFilter);
    }
  }, [user, branchFilter, loadWorkspaceData]);

  useEffect(() => {
    function handlePopState() {
      const currentPath = window.location.pathname;
      if (!user) {
        replacePath('/login');
        return;
      }
      const nextRoute = parseRouteFromPathname(currentPath) ?? 'dashboard';
      setActiveRoute(nextRoute);
      if (nextRoute !== 'jobs') {
        setSelectedJobId(null);
      }
      if (currentPath === '/login') {
        replacePath(ROUTE_PATHS[nextRoute]);
      }
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user]);

  function clearWorkspaceState(options?: { preserveContext?: boolean }) {
    setDashboard(null);
    setCustomers([]);
    setVehicles([]);
    setBookings([]);
    setJobs([]);
    setReservations([]);
    if (!options?.preserveContext) {
      setSelectedJobId(null);
      setSelectedJobTab('overview');
      setBranchFilter('ALL');
    }
    setDashError(null);
  }

  async function handleLogout() {
    await api.logout().catch(() => undefined);
    setUser(null);
    clearWorkspaceState();
    setPostLoginRoute('dashboard');
    setActiveRoute('dashboard');
    replacePath('/login');
  }

  async function handleSwitchDemoRole(targetUsername: string, targetJobTab?: JobTab) {
    if (!demoMode || !user?.demo || switchingRole) {
      return;
    }
    if (targetUsername === user.username) {
      if (targetJobTab) {
        setSelectedJobTab(targetJobTab);
      }
      return;
    }
    setSwitchingRole(true);
    setDashError(null);
    const preservedBranch = branchFilter;
    const preservedRoute = activeRoute;
    try {
      await api.logout().catch(() => undefined);
      const res = await api.demoLogin(targetUsername);
      clearWorkspaceState({ preserveContext: true });
      if (
        preservedBranch !== 'ALL' &&
        !res.user.allowedBranchIds.includes(preservedBranch)
      ) {
        setBranchFilter('ALL');
      }
      if (targetJobTab) {
        setSelectedJobTab(targetJobTab);
      }
      setUser(res.user);
      replacePath(ROUTE_PATHS[preservedRoute]);
    } catch (err) {
      setUser(null);
      clearWorkspaceState();
      replacePath('/login');
      if (err instanceof ApiError) {
        setDashError(`${err.message} (${err.code})`);
      }
    } finally {
      setSwitchingRole(false);
    }
  }

  function handleNavigate(route: NavRoute) {
    setActiveRoute(route);
    if (route !== 'jobs') {
      setSelectedJobId(null);
      setSelectedJobTab('overview');
    }
    pushPath(ROUTE_PATHS[route]);
  }

  function handleStartFollowUpBooking(prefill: FollowUpBookingPrefill) {
    setFollowUpPrefill(prefill);
    setSelectedJobId(null);
    setSelectedJobTab('overview');
    setActiveRoute('bookings');
    pushPath(ROUTE_PATHS.bookings);
  }

  function handleOpenJob(jobId: string, initialTab: JobTab = 'overview') {
    const resolvedTab =
      jobId !== selectedJobId ? initialTab : initialTab !== 'overview' ? initialTab : selectedJobTab;
    setSelectedJobTab(resolvedTab);
    setSelectedJobId(jobId);
    setActiveRoute('jobs');
    writeLastSavedJobPointer(jobId, resolvedTab);
    setLastSavedJobPointer({ jobId, tab: resolvedTab });
    pushPath(buildJobsPath(jobId, resolvedTab));
  }

  function handleSelectJob(jobId: string | null) {
    if (jobId !== selectedJobId) {
      setSelectedJobTab('overview');
    }
    setSelectedJobId(jobId);
    if (jobId) {
      const nextTab = jobId !== selectedJobId ? 'overview' : selectedJobTab;
      writeLastSavedJobPointer(jobId, nextTab);
      setLastSavedJobPointer({ jobId, tab: nextTab });
      pushPath(buildJobsPath(jobId, nextTab));
    } else {
      pushPath(ROUTE_PATHS.jobs);
    }
  }

  function handleSelectJobTab(tab: JobTab) {
    setSelectedJobTab(tab);
    if (selectedJobId) {
      writeLastSavedJobPointer(selectedJobId, tab);
      setLastSavedJobPointer({ jobId: selectedJobId, tab });
      replacePath(buildJobsPath(selectedJobId, tab));
    }
  }

  if (initializing) {
    return (
      <div className="min-h-screen bg-[#F1F5F9] flex items-center justify-center text-[14px] text-[#334155]">
        Loading Z Auto workshop session...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        health={health}
        demoMode={demoMode}
        demoAccounts={demoAccounts}
        onSuccess={(loggedInUser) => {
          const resumeId = selectedJobId;
          const resumeTab = selectedJobTab;
          const targetRoute = resumeId ? 'jobs' : postLoginRoute || 'dashboard';
          clearWorkspaceState();
          setUser(loggedInUser);
          setActiveRoute(targetRoute);
          if (resumeId) {
            setSelectedJobId(resumeId);
            setSelectedJobTab(resumeTab);
            replacePath(buildJobsPath(resumeId, resumeTab));
          } else {
            replacePath(ROUTE_PATHS[targetRoute]);
          }
        }}
      />
    );
  }

  const activeJobSummary = selectedJobId ? jobs.find((j) => j.id === selectedJobId) : null;
  const activeBranchDisplay =
    branchFilter !== 'ALL'
      ? formatBranchName(branchFilter)
      : user.allowedBranchIds.length === 1
        ? formatBranchName(user.allowedBranchIds[0])
        : 'All Authorized Branches';

  return (
    <div className="min-h-screen bg-[#F1F5F9] flex text-[#0F172A]">
      <Sidebar
        activeRoute={activeRoute}
        onNavigate={handleNavigate}
        user={user}
        effectiveBranding={effectiveBranding}
        onLogout={() => void handleLogout()}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-[#DCE4EE] px-3 sm:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-20 overflow-hidden">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-[#334155] hover:text-[#0F172A] hover:bg-slate-100 rounded-lg shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] min-w-0">
              <button
                type="button"
                onClick={() => handleNavigate('dashboard')}
                className="hidden sm:inline font-medium text-[#334155] hover:text-[#0F172A] whitespace-nowrap truncate max-w-[180px]"
                title={effectiveBranding?.config.displayWorkshopName || 'Z Auto'}
              >
                {effectiveBranding?.config.displayWorkshopName || 'Z Auto'}
              </button>
              <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <button
                type="button"
                onClick={() => {
                  if (activeRoute === 'jobs' && selectedJobId) {
                    handleSelectJob(null);
                  } else {
                    handleNavigate(activeRoute);
                  }
                }}
                className={`whitespace-nowrap truncate max-w-[140px] sm:max-w-none ${
                  activeJobSummary ? 'text-[#334155] hover:text-[#0F172A]' : 'font-semibold text-[#0F172A]'
                }`}
              >
                {ROUTE_LABELS[activeRoute]}
              </button>
              {activeRoute === 'jobs' && activeJobSummary && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="font-mono font-semibold text-[#155EEF] truncate">
                    {activeJobSummary.displayNumber}
                  </span>
                </>
              )}
              <span className="hidden xl:inline text-slate-300 mx-1.5" aria-hidden="true">
                |
              </span>
              <span className="hidden xl:inline text-[13px] text-[#334155] truncate">
                {activeBranchDisplay}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink">
            {demoMode && user.demo && demoAccounts.length > 0 && (
              <div className="flex items-center gap-2 min-w-0">
                <label
                  htmlFor="demo-role-switcher"
                  className="text-[13px] font-medium text-[#334155] hidden md:inline whitespace-nowrap"
                >
                  Demo Workspace:
                </label>
                <select
                  id="demo-role-switcher"
                  aria-label="Switch active demo role (reauthenticates via logout and login)"
                  value={user.username}
                  disabled={switchingRole}
                  onChange={(e) => void handleSwitchDemoRole(e.target.value)}
                  className="w-full min-w-0 sm:min-w-[240px] max-w-[180px] sm:max-w-[300px] lg:max-w-[360px] px-2.5 sm:px-3 min-h-[38px] text-[12px] sm:text-[13px] font-medium bg-white border border-[#DCE4EE] rounded-lg text-[#0F172A] hover:border-slate-300 disabled:opacity-50 truncate"
                >
                  {demoAccounts.map((acct) => (
                    <option key={acct.id} value={acct.username}>
                      {formatRoleLabel(acct.role)} · {acct.username} ({acct.allowedBranchIds.join(', ')})
                    </option>
                  ))}
                </select>
                {switchingRole && (
                  <RefreshCw className="w-4 h-4 text-[#155EEF] animate-spin shrink-0" aria-hidden="true" />
                )}
              </div>
            )}

            <div className="hidden sm:flex items-center gap-2 pl-3 border-l border-[#DCE4EE] whitespace-nowrap shrink-0">
              <div className="text-right leading-tight">
                <div className="text-[13px] font-semibold text-[#0F172A]">{user.displayName}</div>
                <div className="text-[11px] text-[#334155]">{formatRoleLabel(user.role)}</div>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeRoute === 'dashboard' && (
            <DashboardView
              user={user}
              dashboard={dashboard}
              health={health}
              effectiveBranding={effectiveBranding}
              jobs={jobs}
              branchFilter={branchFilter}
              onBranchFilterChange={setBranchFilter}
              onRefresh={() => void loadWorkspaceData(branchFilter)}
              onNavigateToUtilities={() => handleNavigate('utilities')}
              onNewBooking={() => handleNavigate('bookings')}
              onOpenJob={handleOpenJob}
              lastSavedJobId={lastSavedJobPointer?.jobId ?? null}
              loading={dashLoading || switchingRole}
              error={dashError}
            />
          )}

          {activeRoute === 'customers' && (
            <CustomersVehiclesView
              user={user}
              demoMode={demoMode}
              demoAccounts={demoAccounts}
              switchingRole={switchingRole}
              onSwitchDemoRole={handleSwitchDemoRole}
              branches={dashboard?.accessibleBranches ?? []}
              customers={customers}
              vehicles={vehicles}
              onRefresh={() => void loadWorkspaceData(branchFilter)}
              onStartFollowUpBooking={handleStartFollowUpBooking}
              onOpenJob={handleOpenJob}
            />
          )}

          {activeRoute === 'bookings' && (
            <BookingsView
              user={user}
              demoMode={demoMode}
              demoAccounts={demoAccounts}
              switchingRole={switchingRole}
              onSwitchDemoRole={handleSwitchDemoRole}
              branches={dashboard?.accessibleBranches ?? []}
              bookings={bookings}
              customers={customers}
              vehicles={vehicles}
              jobs={jobs}
              followUpPrefill={followUpPrefill}
              onClearFollowUpPrefill={() => setFollowUpPrefill(null)}
              onRefresh={() => void loadWorkspaceData(branchFilter)}
              onOpenJob={handleOpenJob}
              onGoToCustomers={() => handleNavigate('customers')}
            />
          )}

          {activeRoute === 'jobs' && (
            <JobsView
              user={user}
              demoMode={demoMode}
              demoAccounts={demoAccounts}
              switchingRole={switchingRole}
              onSwitchDemoRole={handleSwitchDemoRole}
              effectiveBranding={effectiveBranding}
              jobs={jobs}
              templates={templates}
              inventory={inventory}
              selectedJobId={selectedJobId}
              selectedJobTab={selectedJobTab}
              onSelectJobTab={handleSelectJobTab}
              onSelectJob={handleSelectJob}
              onOpenJobWithTab={handleOpenJob}
              onStartFollowUpBooking={handleStartFollowUpBooking}
              lastSavedJobId={lastSavedJobPointer?.jobId ?? null}
              onRefresh={() => void loadWorkspaceData(branchFilter)}
              onGoToBookings={() => handleNavigate('bookings')}
            />
          )}

          {activeRoute === 'inventory' && (
            <InventoryView items={inventory} reservations={reservations} />
          )}

          {activeRoute === 'utilities' && (
            <DemoUtilitiesView
              user={user}
              health={health}
              dashboard={dashboard}
              onStateChanged={() => void loadWorkspaceData(branchFilter)}
            />
          )}

          {activeRoute === 'knowledge' && (
            <RepairKnowledgeView
              user={user}
              onStateChanged={() => void loadWorkspaceData(branchFilter)}
            />
          )}

          {activeRoute === 'quality' && (
            <QualityView user={user} jobs={jobs} onOpenJob={handleOpenJob} />
          )}

          {activeRoute === 'settings' && (
            <WorkshopSettingsView
              user={user}
              branches={dashboard?.accessibleBranches ?? []}
              onOpenBookings={() => handleNavigate('bookings')}
              onBrandingUpdated={() => {
                void api
                  .getEffectiveBranding(branchFilter)
                  .then((b) => setEffectiveBranding(b))
                  .catch(() => undefined);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
