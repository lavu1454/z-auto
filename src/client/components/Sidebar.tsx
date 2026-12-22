import { useState } from 'react';
import {
  LayoutDashboard,
  CalendarClock,
  ClipboardList,
  CarFront,
  Package,
  BrainCircuit,
  ShieldCheck,
  Settings2,
  SlidersHorizontal,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { AuthorizedLogoPreview } from '../ui/BrandingLogo';
import { formatBranchName, formatRoleLabel } from '../ui/labels';
import type { PublicUser, ResolvedReportBranding } from '../../shared/types';

export type NavRoute =
  | 'dashboard'
  | 'bookings'
  | 'jobs'
  | 'customers'
  | 'inventory'
  | 'knowledge'
  | 'quality'
  | 'settings'
  | 'utilities';

interface NavGroup {
  heading: string;
  items: Array<{
    id: NavRoute;
    label: string;
    icon: typeof LayoutDashboard;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Operations',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'bookings', label: 'Bookings & Intake', icon: CalendarClock },
      { id: 'jobs', label: 'Job Cards', icon: ClipboardList },
      { id: 'customers', label: 'Customers & Vehicles', icon: CarFront },
      { id: 'inventory', label: 'Parts & Stock', icon: Package },
    ],
  },
  {
    heading: 'Intelligence & Quality',
    items: [
      { id: 'knowledge', label: 'Repair Knowledge', icon: BrainCircuit },
      { id: 'quality', label: 'Quality & Release', icon: ShieldCheck },
    ],
  },
  {
    heading: 'System',
    items: [
      { id: 'settings', label: 'Workshop Settings', icon: Settings2 },
      { id: 'utilities', label: 'Demo Utilities', icon: SlidersHorizontal },
    ],
  },
];

interface SidebarProps {
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  user: PublicUser;
  effectiveBranding?: ResolvedReportBranding | null;
  onLogout: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function ZAutoBrandMark({ primaryColor = '#155EEF' }: { primaryColor?: string }) {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="8" fill={primaryColor} />
      <path
        d="M9 10.5H23L11.5 21.5H23"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Sidebar({
  activeRoute,
  onNavigate,
  user,
  effectiveBranding = null,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);

  const brandConfig = effectiveBranding?.config;
  const workshopName = brandConfig?.displayWorkshopName?.trim() || 'Z Auto';
  const workshopTagline = brandConfig?.tagline?.trim() || 'Workshop Suite';
  const primaryColor = brandConfig?.primaryColor || '#155EEF';

  const renderNavContent = (isCollapsed: boolean) => (
    <div
      className={`flex flex-col h-full bg-[#0B1930] text-slate-100 shrink-0 border-r border-slate-800/80 transition-[width] duration-200 ${
        isCollapsed ? 'w-[72px]' : 'w-64'
      }`}
    >
      <div className="px-4 h-16 border-b border-white/10 flex items-center justify-between gap-2">
        <div className={`flex items-center gap-3 min-w-0 ${isCollapsed ? 'justify-center w-full' : ''}`}>
          {brandConfig?.logoAssetId ? (
            <div className="bg-white/95 rounded-lg p-1 shrink-0">
              <AuthorizedLogoPreview
                assetId={brandConfig.logoAssetId}
                alt={workshopName}
                className="h-7 w-7 object-contain"
                fallback={<ZAutoBrandMark primaryColor={primaryColor} />}
              />
            </div>
          ) : (
            <ZAutoBrandMark primaryColor={primaryColor} />
          )}
          {!isCollapsed && (
            <div className="min-w-0">
              <div
                className="text-[15px] font-semibold tracking-tight text-white truncate leading-tight"
                title={workshopName}
              >
                {workshopName}
              </div>
              <div
                className="text-[11px] text-slate-300/80 truncate"
                title={workshopTagline}
              >
                {workshopTagline}
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 text-slate-300 hover:text-white rounded-md"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto" aria-label="Primary Navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.heading} className="space-y-1">
            {!isCollapsed && (
              <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.heading}
              </div>
            )}
            {group.items
              .filter((item) => item.id !== 'settings' || user.role === 'ADMIN' || user.role === 'MANAGER')
              .map((item) => {
                const Icon = item.icon;
                const active = activeRoute === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={isCollapsed ? item.label : undefined}
                    onClick={() => {
                      onNavigate(item.id);
                      onCloseMobile();
                    }}
                    aria-current={active ? 'page' : undefined}
                    style={active ? { backgroundColor: primaryColor } : undefined}
                    className={`w-full flex items-center ${
                      isCollapsed ? 'justify-center px-2' : 'gap-3 px-3'
                    } min-h-[40px] rounded-lg text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'text-white shadow-sm'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!isCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
          </div>
        ))}
      </nav>

      <div className="px-3 py-3.5 border-t border-white/10 space-y-2.5 bg-[#091529]">
        {!isCollapsed && (
          <div className="px-1 space-y-0.5">
            <div className="text-[13px] font-semibold text-white truncate">{user.displayName}</div>
            <div className="text-[11.5px] text-slate-300 truncate">{formatRoleLabel(user.role)}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {user.allowedBranchIds.map(formatBranchName).join(', ')}
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={onLogout}
          title={isCollapsed ? 'Sign Out' : undefined}
          className={`w-full flex items-center justify-center ${
            isCollapsed ? 'px-2' : 'gap-2 px-3'
          } min-h-[38px] text-[13px] font-medium text-slate-100 bg-white/10 hover:bg-white/15 rounded-lg transition-colors whitespace-nowrap`}
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          {!isCollapsed && <span>Sign Out</span>}
        </button>
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className={`hidden lg:flex w-full items-center ${
            isCollapsed ? 'justify-center px-2' : 'gap-2 px-3'
          } min-h-[32px] text-[12px] text-slate-400 hover:text-white rounded-md transition-colors`}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="w-4 h-4 shrink-0" />
          ) : (
            <>
              <PanelLeftClose className="w-4 h-4 shrink-0" />
              <span>Collapse</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex h-screen sticky top-0">{renderNavContent(collapsed)}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0B1930]/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">{renderNavContent(false)}</div>
        </div>
      )}
    </>
  );
}
