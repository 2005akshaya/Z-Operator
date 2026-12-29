import React, { useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Cpu,
  Database,
  FileSpreadsheet,
  FolderGit2,
  GitBranch,
  History,
  KeyRound,
  LayoutDashboard,
  Layers,
  ListChecks,
  LogOut,
  Menu,
  MoreHorizontal,
  Play,
  Plug,
  Puzzle,
  RotateCcw,
  ShieldCheck,
  Target,
  UserCircle2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useApp } from './appContext';
import { PreviewToolbar } from './PreviewToolbar';
import { hasRoleAccess, type ActorRoleKey } from '../shared/security/rbac';
import { SCREEN_REGISTRY } from '../shared/types/screens';
import { BrandMark } from '../shared/ui/BrandMark';
import { IconButton } from '../shared/ui/Button';
import { Banner, PlaneBadge } from '../shared/ui/StatusIndicators';

interface NavItem {
  id: string;
  label: string;
  to: string;
  icon: React.ReactNode;
  access: ActorRoleKey[];
}

interface NavGroup {
  key: string;
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    key: 'workspace',
    title: 'WORKSPACE',
    items: [
      { id: 'D01', label: 'Overview', to: '/dashboard', icon: <LayoutDashboard className="h-4 w-4" />, access: ['read', 'admin', 'auditor'] },
      { id: 'T01', label: 'Tasks', to: '/tasks', icon: <ListChecks className="h-4 w-4" />, access: ['read', 'operator'] },
      { id: 'R01', label: 'Live runs', to: '/runs', icon: <Play className="h-4 w-4" />, access: ['read', 'operator'] },
      { id: 'AP01', label: 'Approvals', to: '/approvals', icon: <ShieldCheck className="h-4 w-4" />, access: ['approver'] },
    ],
  },
  {
    key: 'build',
    title: 'BUILD',
    items: [
      { id: 'W01', label: 'Workflows', to: '/workflows', icon: <GitBranch className="h-4 w-4" />, access: ['read', 'editor', 'workflow_reader'] },
      { id: 'W03', label: 'Templates', to: '/templates', icon: <Layers className="h-4 w-4" />, access: ['read', 'editor', 'workflow_reader'] },
      { id: 'W04', label: 'Recordings', to: '/recordings', icon: <Video className="h-4 w-4" />, access: ['editor'] },
    ],
  },
  {
    key: 'operate',
    title: 'OPERATE',
    items: [
      { id: 'S01', label: 'Schedules', to: '/schedules', icon: <CalendarClock className="h-4 w-4" />, access: ['operator', 'read'] },
      { id: 'I01', label: 'Digital employees', to: '/employees', icon: <Bot className="h-4 w-4" />, access: ['operator', 'read'] },
      { id: 'S02', label: 'Goals', to: '/goals', icon: <Target className="h-4 w-4" />, access: ['operator', 'read'] },
      { id: 'I03', label: 'Discovery', to: '/discovery', icon: <Compass className="h-4 w-4" />, access: ['operator'] },
    ],
  },
  {
    key: 'review',
    title: 'REVIEW',
    items: [
      { id: 'H01', label: 'History', to: '/history', icon: <History className="h-4 w-4" />, access: ['read'] },
      { id: 'DA01', label: 'Datasets', to: '/datasets', icon: <Database className="h-4 w-4" />, access: ['read'] },
      { id: 'DA02', label: 'Reports', to: '/reports', icon: <FileSpreadsheet className="h-4 w-4" />, access: ['read', 'operator'] },
      { id: 'E01', label: 'Exceptions', to: '/exceptions', icon: <AlertTriangle className="h-4 w-4" />, access: ['operator', 'read'] },
      { id: 'E02', label: 'Recovery', to: '/changes', icon: <RotateCcw className="h-4 w-4" />, access: ['operator', 'read'] },
    ],
  },
  {
    key: 'insights',
    title: 'INSIGHTS',
    items: [
      { id: 'AN01', label: 'Analytics', to: '/analytics', icon: <BarChart3 className="h-4 w-4" />, access: ['read', 'operator'] },
    ],
  },
  {
    key: 'settings',
    title: 'SETTINGS',
    items: [
      { id: 'SET01', label: 'Models', to: '/settings/models', icon: <Cpu className="h-4 w-4" />, access: ['user', 'admin'] },
      { id: 'SET02', label: 'Vault', to: '/vault', icon: <KeyRound className="h-4 w-4" />, access: ['operator', 'admin'] },
      { id: 'SET03', label: 'Connections', to: '/connections', icon: <Plug className="h-4 w-4" />, access: ['user', 'admin'] },
      { id: 'SET04', label: 'Team & security', to: '/settings/team', icon: <Users className="h-4 w-4" />, access: ['admin'] },
      { id: 'X01', label: 'Extension UI', to: '/extension-preview', icon: <Puzzle className="h-4 w-4" />, access: ['user'] },
    ],
  },
];

function getBreadcrumb(pathname: string): { section: string; page: string } {
  const match = SCREEN_REGISTRY.find((screen) => {
    const base = screen.route.replace(/\/:[^/]+/g, '');
    if (pathname === screen.route || (base && pathname.startsWith(base) && base !== '/')) {
      return true;
    }
    return screen.aliases?.some((a) => {
      const aliasBase = a.replace(/\/:[^/]+/g, '');
      return pathname === a || (aliasBase && pathname.startsWith(aliasBase));
    });
  });

  if (!match) {
    return { section: 'Workspace', page: 'Overview' };
  }

  const groupLabels: Record<NonNullable<typeof match.navGroup>, string> = {
    workspace: 'Workspace',
    build: 'Build',
    operate: 'Operate',
    review: 'Review',
    insights: 'Insights',
    settings: 'Settings',
    extension: 'Extension',
    system: 'System',
  };

  return {
    section: match.navGroup ? groupLabels[match.navGroup] : 'Workspace',
    page: match.title,
  };
}

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    apiClient,
    activeWorkspace,
    activeWorkspaceId,
    roles,
    roleSummary,
    user,
    userInitials,
    signOut,
    isPreviewMode,
    previewScenario,
    canTogglePreviewMode,
    switchApiMode,
  } = useApp();

  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => hasRoleAccess(roles, item.access)),
      })).filter((group) => group.items.length > 0),
    [roles],
  );

  const unreadQuery = useQuery({
    queryKey: ['notifications', activeWorkspaceId, 'unread-count'],
    queryFn: () => apiClient.listNotifications(activeWorkspaceId!, { unread: true, limit: 20 }),
    enabled: Boolean(activeWorkspaceId),
  });

  const unreadCount = unreadQuery.data?.items.length ?? 0;
  const unreadLabel = unreadQuery.data?.has_more ? `${unreadCount}+` : String(unreadCount);
  const breadcrumb = getBreadcrumb(location.pathname);
  const activePlane = activeWorkspace?.plane ?? 'local';

  const handleSignOut = async () => {
    setUserMenuOpen(false);
    await signOut();
    navigate('/auth/login', { replace: true });
  };

  const renderSidebarNav = (isCollapsed: boolean, onItemClick?: () => void) => (
    <div className="flex h-full flex-col bg-[#11263A] text-[#D8E6ED]">
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between px-4 border-b border-white/10 shrink-0">
        <Link to="/dashboard" onClick={onItemClick} className="focus-visible:outline-white">
          <BrandMark compact={isCollapsed} tone="light" />
        </Link>
        {!onItemClick && (
          <IconButton
            variant="nav"
            label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setCollapsed((c) => !c)}
            className="hidden lg:inline-flex h-8 w-8"
          >
            {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </IconButton>
        )}
        {onItemClick && (
          <IconButton variant="nav" label="Close navigation menu" onClick={onItemClick}>
            <X className="h-5 w-5" />
          </IconButton>
        )}
      </div>

      {/* Workspace switcher card */}
      {!isCollapsed && (
        <div className="px-3 pt-3 pb-2 shrink-0">
          <Link
            to="/workspaces"
            onClick={onItemClick}
            className="flex items-center justify-between gap-2 rounded-[10px] border border-white/10 bg-[#18334C] px-3 py-2.5 hover:bg-[#1E3D5A] transition-colors"
          >
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-white">
                {activeWorkspace?.name ?? 'Select workspace'}
              </p>
              <p className="truncate text-[11px] text-[#A9C2D3] mt-0.5">
                {activePlane === 'local' ? 'Local plane' : 'Cloud plane'} · {roleSummary}
              </p>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-[#A9C2D3]" aria-hidden="true" />
          </Link>
        </div>
      )}

      {/* Navigation groups */}
      <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-2.5 py-2 space-y-4">
        {visibleGroups.map((group) => (
          <div key={group.key}>
            {!isCollapsed && (
              <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-[0.06em] text-[#83A1B7]">
                {group.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.id}>
                  <NavLink
                    to={item.to}
                    onClick={onItemClick}
                    title={isCollapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      `group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                        isActive
                          ? 'bg-[#007C76]/25 text-white before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[3px] before:rounded-r before:bg-[#00A89E]'
                          : 'text-[#D8E6ED] hover:bg-white/8 hover:text-white'
                      } ${isCollapsed ? 'justify-center px-0' : ''}`
                    }
                  >
                    <span className="shrink-0 opacity-90">{item.icon}</span>
                    {!isCollapsed && <span className="truncate">{item.label}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {/* Sidebar footer */}
      {!isCollapsed && (
        <div className="border-t border-white/10 px-4 py-3 text-[11px] text-[#8CA8BC] shrink-0">
          <div className="flex items-center justify-between">
            <span>z3Connect</span>
            <Link to="/onboarding" onClick={onItemClick} className="hover:text-white hover:underline">
              Setup
            </Link>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7FA] text-[#14283C]">
      {/* Skip to content link (WCAG 2.1 AA) */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-lg focus:bg-[#11263A] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      {/* Development preview controls — strictly omitted in HTTP API mode */}
      <PreviewToolbar />

      <div className="flex flex-1 min-h-0">
        {/* Desktop fixed-rail sidebar (>= 1024px) */}
        <aside
          aria-label="Primary sidebar"
          className={`hidden lg:flex lg:flex-col lg:shrink-0 transition-[width] duration-200 ${
            collapsed ? 'w-16' : 'w-[232px]'
          }`}
        >
          <div className="sticky top-0 h-screen">{renderSidebarNav(collapsed)}</div>
        </aside>

        {/* Tablet & Mobile slide-over drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
            <div
              className="fixed inset-0 bg-[#11263A]/50"
              onClick={() => setDrawerOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 flex w-[264px] max-w-[85vw] flex-col">
              {renderSidebarNav(false, () => setDrawerOpen(false))}
            </div>
          </div>
        )}

        {/* Right content column */}
        <div className="flex flex-1 flex-col min-w-0">
          {/* Top bar (64px) */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-[#D9E3E9] bg-white px-4 sm:px-6 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <IconButton
                label="Open navigation menu"
                onClick={() => setDrawerOpen(true)}
                className="lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </IconButton>
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] min-w-0">
                <span className="text-[#526779] hidden sm:inline">{breadcrumb.section}</span>
                <span className="text-[#9BB0BE] hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <span className="font-medium text-[#14283C] truncate">{breadcrumb.page}</span>
              </nav>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
              <PlaneBadge plane={activePlane} />

              <Link
                to="/notifications"
                className="relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-[#14283C] hover:bg-[#F4F7FA] transition-colors"
                aria-label={`Notifications${unreadCount > 0 ? `, ${unreadLabel} unread` : ''}`}
              >
                <Bell className="h-4 w-4 text-[#526779]" aria-hidden="true" />
                <span className="hidden sm:inline">Notifications</span>
                {unreadCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#007C76] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                    {unreadLabel}
                  </span>
                )}
              </Link>

              {/* User menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((o) => !o)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  aria-label="Account menu"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#DBF4EF] text-[13px] font-semibold text-[#00645F] border border-[#B4E6DD] hover:bg-[#CBECE5] transition-colors cursor-pointer"
                >
                  {userInitials}
                </button>

                {userMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      onClick={() => setUserMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div
                      role="menu"
                      className="absolute right-0 z-20 mt-2 w-60 rounded-[12px] border border-[#D9E3E9] bg-white p-1.5 shadow-lg"
                    >
                      <div className="border-b border-[#E8EFF3] px-3 py-2">
                        <p className="truncate text-[13px] font-semibold text-[#14283C]">
                          {user?.name ?? 'Authorized user'}
                        </p>
                        <p className="truncate text-[12px] text-[#526779]">{user?.email}</p>
                        <p className="mt-1 text-[11px] font-medium text-[#00645F]">{roleSummary}</p>
                      </div>
                      <Link
                        to="/settings/profile"
                        role="menuitem"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] text-[#14283C] hover:bg-[#F4F7FA]"
                      >
                        <UserCircle2 className="h-4 w-4 text-[#526779]" />
                        <span>Profile & session</span>
                      </Link>
                      <Link
                        to="/workspaces"
                        role="menuitem"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] text-[#14283C] hover:bg-[#F4F7FA]"
                      >
                        <FolderGit2 className="h-4 w-4 text-[#526779]" />
                        <span>Switch workspace</span>
                      </Link>
                      <Link
                        to="/onboarding"
                        role="menuitem"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] text-[#14283C] hover:bg-[#F4F7FA]"
                      >
                        <Activity className="h-4 w-4 text-[#526779]" />
                        <span>Setup & device pairing</span>
                      </Link>
                      <div className="my-1 border-t border-[#E8EFF3]" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleSignOut()}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[13px] text-[#A32C39] hover:bg-[#FDE9EA] cursor-pointer"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Sign out</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </header>

          {/* Stale / Offline / HTTP Adapter Status Banner */}
          {isPreviewMode && previewScenario === 'offline' && (
            <div className="px-4 sm:px-6 pt-4">
              <div className="mx-auto max-w-[1360px]">
                <Banner
                  tone="warning"
                  title="Connection lost · Stale view"
                  description="No new action is authorized while offline. Reconnect and refresh the authorized snapshot before issuing commands."
                  action={
                    <Link
                      to="/offline"
                      className="inline-flex items-center rounded-lg bg-[#895213] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#70420E]"
                    >
                      Open offline view
                    </Link>
                  }
                />
              </div>
            </div>
          )}

          {!isPreviewMode && canTogglePreviewMode && (
            <div className="px-4 sm:px-6 pt-4">
              <div className="mx-auto max-w-[1360px]">
                <Banner
                  tone="info"
                  title="HTTP API adapter active (zero fixture fallback)"
                  description="All requests target the configured backend API directly. No synthetic fixture data is returned on failure."
                  action={
                    <button
                      type="button"
                      onClick={() => void switchApiMode('fixture')}
                      className="inline-flex items-center rounded-lg border border-[#245B9B]/30 bg-white px-3 py-1.5 text-[12px] font-medium text-[#245B9B] hover:bg-[#E7F0FC] cursor-pointer"
                    >
                      Return to dev preview
                    </button>
                  }
                />
              </div>
            </div>
          )}

          {/* Main page canvas */}
          <main
            id="main-content"
            className="flex-1 px-4 py-6 sm:px-6 pb-20 md:pb-8"
          >
            <div className="mx-auto max-w-[1360px]">{children}</div>
          </main>
        </div>
      </div>

      {/* Mobile bottom navigation (< 768px, 56px height matching M23) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-30 flex h-14 items-center justify-around border-t border-[#D9E3E9] bg-white md:hidden"
      >
        <NavLink
          to="/dashboard"
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#007C76]' : 'text-[#526779]'
            }`
          }
        >
          <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
          <span>Overview</span>
        </NavLink>
        {hasRoleAccess(roles, ['read', 'operator']) && <>
        <NavLink
          to="/tasks"
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#007C76]' : 'text-[#526779]'
            }`
          }
        >
          <ListChecks className="h-4 w-4" aria-hidden="true" />
          <span>Tasks</span>
        </NavLink>
        <NavLink
          to="/runs"
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#007C76]' : 'text-[#526779]'
            }`
          }
        >
          <Play className="h-4 w-4" aria-hidden="true" />
          <span>Runs</span>
        </NavLink>
        </>}
        <NavLink
          to={hasRoleAccess(roles, ['approver']) ? '/approvals' : '/notifications'}
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#007C76]' : 'text-[#526779]'
            }`
          }
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
          <span>Inbox</span>
        </NavLink>
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] font-medium text-[#526779] cursor-pointer"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
};
