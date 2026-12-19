import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  History,
  Inbox,
  LayoutGrid,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { TaskType, TeamMember, UserRole, WorkspaceView } from '../types';
import {
  getInitials,
  isSuperAdminEmail,
  PRIMARY_ADMIN_MEMBER_ID,
  ROLE_META,
  TASK_TYPE_META,
  TASK_TYPE_ORDER,
} from '../utils/taskHelpers';
import { HooraLogo } from './HooraLogo';

interface SidebarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onGoHomeRefresh: () => void;
  members: TeamMember[];
  selectedMemberId: string;
  onSelectMember: (id: string) => void;
  selectedType: 'all' | TaskType;
  onSelectType: (type: 'all' | TaskType) => void;
  isAdmin: boolean;
  isReadOnly: boolean;
  currentMemberId: string;
  currentUserUid: string;
  currentMemberName: string;
  currentDesignation: string;
  currentEmail?: string;
  currentUserPhotoUrl: string | null;
  currentRole: UserRole;
  pendingApprovalCount: number;
  incomingRequestCount: number;
  onOpenTeamModal: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const SIDEBAR_COLLAPSED_KEY = 'hoora_sidebar_collapsed';

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  onGoHomeRefresh,
  members,
  selectedMemberId,
  onSelectMember,
  selectedType,
  onSelectType,
  isAdmin,
  isReadOnly,
  currentMemberId,
  currentUserUid,
  currentMemberName,
  currentDesignation,
  currentEmail,
  currentUserPhotoUrl,
  currentRole: _currentRole,
  pendingApprovalCount,
  incomingRequestCount,
  onOpenTeamModal,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}) => {
  const [photoFailed, setPhotoFailed] = useState(false);
  const [everyoneDirectoryOpen, setEveryoneDirectoryOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    setPhotoFailed(false);
  }, [currentUserPhotoUrl]);

  const toggleDesktopCollapse = () => {
    setDesktopCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const navItems: Array<{
    id: WorkspaceView;
    label: string;
    badge?: number;
    icon: React.ReactNode;
  }> = [
    {
      id: 'tasks',
      label: 'All Tasks',
      icon: <LayoutGrid className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'daily',
      label: 'By Task Type',
      icon: <CheckSquare className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'calendar',
      label: 'Calendar & Workload',
      icon: <CalendarDays className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'approvals',
      label: isAdmin || isReadOnly ? 'Pending Approvals' : 'My Requests',
      badge: pendingApprovalCount > 0 ? pendingApprovalCount : undefined,
      icon: <CheckCircle2 className="w-4 h-4 shrink-0" />,
    },
    ...(isAdmin
      ? [
          {
            id: 'incoming' as WorkspaceView,
            label: 'Incoming Requests',
            badge: incomingRequestCount > 0 ? incomingRequestCount : undefined,
            icon: <Inbox className="w-4 h-4 shrink-0" />,
          },
        ]
      : []),
    {
      id: 'reports',
      label: 'Performance Report',
      icon: <BarChart3 className="w-4 h-4 shrink-0" />,
    },
    ...(isAdmin
      ? [
          {
            id: 'activity' as WorkspaceView,
            label: 'Activity History',
            icon: <History className="w-4 h-4 shrink-0" />,
          },
        ]
      : []),
    {
      id: 'team',
      label: 'Team Roster',
      icon: <Users className="w-4 h-4 shrink-0" />,
    },
  ];

  const isSuperAdminRecord = (m: TeamMember) =>
    m.id === PRIMARY_ADMIN_MEMBER_ID ||
    (m.role === 'admin' && m.designation.trim().toLowerCase() === 'super admin');

  const isCurrentLoggedInRecord = (m: TeamMember) =>
    m.id === currentMemberId ||
    (Boolean(m.linkedUid) && m.linkedUid === currentUserUid);

  // Only successfully joined and active workspace members (excludes pending invitations)
  const joinedActiveMembers = members
    .filter(
      (m) =>
        (m.active === true && Boolean(m.linkedUid && m.linkedUid.trim().length > 0)) ||
        (isSuperAdminRecord(m) && m.active !== false)
    )
    .sort((a, b) => {
      const aSuper = isSuperAdminRecord(a) ? 0 : 1;
      const bSuper = isSuperAdminRecord(b) ? 0 : 1;
      if (aSuper !== bSuper) return aSuper - bSuper;
      return a.name.localeCompare(b.name);
    });

  // Default TEAM visibility: always Super Admin + currently logged-in member (deduplicated)
  const defaultVisibleMembers = joinedActiveMembers.filter(
    (m) => isSuperAdminRecord(m) || isCurrentLoggedInRecord(m)
  );

  const handleNav = (view: WorkspaceView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const renderSidebarBody = (isCompact: boolean) => (
    <div
      className={`flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 select-none transition-all duration-150 ${
        isCompact ? 'w-16' : 'w-60'
      }`}
    >
      <div
        className={`h-13 flex items-center border-b border-slate-200 dark:border-slate-800 shrink-0 ${
          isCompact ? 'px-2 justify-center' : 'px-3.5 justify-between'
        }`}
      >
        {!isCompact ? (
          <>
            <button
              type="button"
              onClick={() => {
                onGoHomeRefresh();
                onCloseMobile();
              }}
              className="flex items-center min-w-0 py-1 pr-1 rounded-md text-left hover:opacity-85 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-500 cursor-pointer"
              title="Reset filters and return to All Team Tasks"
            >
              <HooraLogo variant="horizontal" size="sm" />
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={toggleDesktopCollapse}
                className="hidden lg:inline-flex p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onCloseMobile}
                className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={toggleDesktopCollapse}
            className="p-0.5 rounded-full hover:opacity-90 transition-opacity cursor-pointer"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <HooraLogo variant="mark" className="w-8 h-8" />
          </button>
        )}
      </div>

      <div
        className={`flex-1 overflow-y-auto ${
          isCompact ? 'px-2 py-3 space-y-2' : 'px-3 py-3 space-y-5'
        }`}
      >
        {isCompact && (
          <div className="flex justify-center pb-1">
            <button
              type="button"
              onClick={toggleDesktopCollapse}
              className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <div>
          {!isCompact && (
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Workspace
            </div>
          )}
          <nav className="space-y-0.5" aria-label="Workspace navigation">
            {navItems.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  title={
                    item.badge !== undefined
                      ? `${item.label} (${item.badge})`
                      : item.label
                  }
                  aria-label={item.label}
                  className={`relative w-full flex items-center ${
                    isCompact
                      ? 'justify-center px-2 py-2'
                      : 'justify-between gap-2 px-2.5 py-1.5'
                  } text-sm rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-yellow-400/20 dark:bg-yellow-400/15 text-slate-900 dark:text-yellow-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={
                        active
                          ? 'text-slate-900 dark:text-yellow-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }
                    >
                      {item.icon}
                    </span>
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </span>
                  {!isCompact && item.badge !== undefined && (
                    <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-yellow-400 text-slate-950 tabular-nums shrink-0 leading-none">
                      {item.badge}
                    </span>
                  )}
                  {isCompact && item.badge !== undefined && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-yellow-400 ring-2 ring-white dark:ring-slate-900"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {!isCompact && (
          <div>
            <div className="px-2.5 pb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Team
              </span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenTeamModal();
                    onCloseMobile();
                  }}
                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-yellow-300 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add</span>
                </button>
              )}
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                aria-expanded={everyoneDirectoryOpen}
                onClick={() => {
                  const hadSpecificMember = selectedMemberId !== 'all';
                  setEveryoneDirectoryOpen((prev) => !prev);
                  onSelectMember('all');
                  if (
                    hadSpecificMember &&
                    activeView !== 'tasks' &&
                    activeView !== 'daily' &&
                    activeView !== 'calendar'
                  ) {
                    onSelectView('tasks');
                  }
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm rounded-md transition-colors cursor-pointer ${
                  selectedMemberId === 'all' || everyoneDirectoryOpen
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Users className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                  <span className="truncate">Everyone</span>
                </span>
                {everyoneDirectoryOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                )}
              </button>

              {everyoneDirectoryOpen ? (
                <div
                  role="list"
                  aria-label="Complete team directory"
                  className="ml-2.5 pl-2 border-l border-slate-200 dark:border-slate-800 space-y-0.5 py-0.5"
                >
                  {joinedActiveMembers.map((m) => {
                    const roleSubtitle =
                      m.designation ||
                      (isSuperAdminRecord(m)
                        ? 'Super Admin'
                        : ROLE_META[m.role]?.label || 'Resource');
                    return (
                      <div
                        key={m.id}
                        role="listitem"
                        title={`${m.name} · ${roleSubtitle}`}
                        className="w-full flex items-center gap-2 px-2 py-1.5 text-sm rounded-md text-slate-600 dark:text-slate-300"
                      >
                        <span className="w-5 h-5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                          {getInitials(m.name)}
                        </span>
                        <span className="min-w-0 flex-1 leading-tight">
                          <span className="block truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                            {m.name}
                          </span>
                          <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">
                            {roleSubtitle}
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                defaultVisibleMembers.map((m) => {
                  const active = selectedMemberId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      title={
                        m.designation
                          ? isSuperAdminRecord(m)
                            ? `${m.name} · ${m.designation} (Super Admin)`
                            : `${m.name} · ${m.designation}`
                          : isSuperAdminRecord(m)
                            ? `${m.name} · Super Admin`
                            : m.name
                      }
                      onClick={() => {
                        onSelectMember(m.id);
                        if (
                          activeView !== 'tasks' &&
                          activeView !== 'daily' &&
                          activeView !== 'calendar'
                        ) {
                          onSelectView('tasks');
                        }
                        onCloseMobile();
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm rounded-md transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                          {getInitials(m.name)}
                        </span>
                        <span className="truncate">{m.name}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {!isCompact && (
          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Task Types
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  onSelectType('all');
                  if (activeView !== 'tasks' && activeView !== 'daily') {
                    onSelectView('tasks');
                  }
                  onCloseMobile();
                }}
                className={`w-full flex items-center px-2.5 py-1.5 text-sm rounded-md transition-colors cursor-pointer ${
                  selectedType === 'all'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="truncate">All Task Types</span>
              </button>
              {TASK_TYPE_ORDER.map((type) => {
                const active = selectedType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      onSelectType(type);
                      if (activeView !== 'tasks' && activeView !== 'daily') {
                        onSelectView('tasks');
                      }
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center px-2.5 py-1.5 text-sm rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="truncate">{TASK_TYPE_META[type].label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div
        className={`border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 ${
          isCompact ? 'px-2 py-2.5' : 'px-3 py-2.5'
        }`}
      >
        {isCompact ? (
          <div className="flex flex-col items-center gap-2">
            {currentUserPhotoUrl && !photoFailed ? (
              <img
                src={currentUserPhotoUrl}
                alt={currentMemberName}
                title={currentDesignation ? `${currentMemberName} · ${currentDesignation}` : currentMemberName}
                referrerPolicy="no-referrer"
                onError={() => setPhotoFailed(true)}
                className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <span
                title={currentDesignation ? `${currentMemberName} · ${currentDesignation}` : currentMemberName}
                className="w-8 h-8 rounded-full bg-yellow-100 dark:bg-yellow-400/20 border border-yellow-300/80 dark:border-yellow-500/30 text-slate-900 dark:text-yellow-300 text-xs font-semibold flex items-center justify-center shrink-0"
              >
                {getInitials(currentMemberName)}
              </span>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className="p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {currentUserPhotoUrl && !photoFailed ? (
                <img
                  src={currentUserPhotoUrl}
                  alt={currentMemberName}
                  referrerPolicy="no-referrer"
                  onError={() => setPhotoFailed(true)}
                  className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="w-9 h-9 rounded-full bg-yellow-100 dark:bg-yellow-400/20 border border-yellow-300/80 dark:border-yellow-500/30 text-slate-900 dark:text-yellow-300 text-xs font-semibold flex items-center justify-center shrink-0"
                >
                  {getInitials(currentMemberName)}
                </span>
              )}
              <div className="min-w-0 leading-tight">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {currentMemberName}
                </div>
                {currentDesignation && (
                  <div className="mt-0.5 text-xs font-normal text-slate-500 dark:text-slate-400 truncate">
                    {currentDesignation}
                  </div>
                )}
                {currentEmail && !isSuperAdminEmail(currentEmail) && (
                  <div
                    className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 truncate"
                    title={currentEmail}
                  >
                    {currentEmail}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="p-2 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-full">
        {renderSidebarBody(desktopCollapsed)}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{renderSidebarBody(false)}</div>
        </div>
      )}
    </>
  );
};
