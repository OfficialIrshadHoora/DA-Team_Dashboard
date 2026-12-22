import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { ActivityHistoryView } from './components/ActivityHistoryView';
import { AuthGate } from './components/AuthGate';
import { CalendarWorkloadView } from './components/CalendarWorkloadView';
import { DailyChecklist } from './components/DailyChecklist';
import { ImprovementModal } from './components/ImprovementModal';
import { NotificationBell } from './components/NotificationBell';
import { PendingApprovals } from './components/PendingApprovals';
import { PerformanceReport } from './components/PerformanceReport';
import { PublicRequestDetailModal } from './components/PublicRequestDetailModal';
import { PublicRequestFormAdmin } from './components/PublicRequestFormAdmin';
import { Sidebar } from './components/Sidebar';
import { SummaryStrip } from './components/SummaryStrip';
import { TaskAuditModal } from './components/TaskAuditModal';
import { TaskModal } from './components/TaskModal';
import { TaskTable } from './components/TaskTable';
import { TatSettingsModal } from './components/TatSettingsModal';
import { buildInviteUrl, TeamModal } from './components/TeamModal';
import { TeamOverview } from './components/TeamOverview';
import { useTheme } from './context/ThemeContext';
import { auth, db, googleProvider } from './firebase';
import {
  acceptInvitation,
  approveClaimedInvitation,
  approveTaskRequest,
  assignUnassignedTask,
  cancelPendingRequest,
  checkAdminBootstrapEligibility,
  claimOpenInvitation,
  cleanupRemovedDemoProfiles,
  clearAllAuditHistory,
  createInvitation,
  createTaskDoc,
  deleteAuditHistoryLogs,
  deleteTaskDoc,
  ensureAdminSetup,
  fetchClaimedInvitationForUid,
  fetchInvitationForUser,
  fetchPendingInvitationForEmail,
  fetchUserLink,
  getEffectiveRole,
  isUserAdmin,
  isUserReadOnlyViewer,
  isUserSuperAdmin,
  markAllNotificationsRead,
  markNotificationRead,
  migrateUrgentPrioritiesToHigh,
  reconcileAcceptedInvitations,
  rejectTaskRequest,
  removeTeamMember,
  resetWorkspaceFresh,
  resolveAdminMemberId,
  revokeInvitation,
  saveWorkspaceSettings,
  selfAssignUnassignedTask,
  subscribeInvitations,
  subscribeMemberContacts,
  subscribeMembers,
  subscribeNotifications,
  subscribeTaskAuditLogs,
  subscribeTasks,
  subscribeWorkspaceSettings,
  syncAutomaticTatAlerts,
  syncSuperAdminProfile,
  updateTaskDoc,
  updateTeamMemberRole,
} from './services/hooraService';
import {
  deletePublicRequest,
  fetchPublicRequestsList,
  patchPublicRequest,
} from './services/publicRequestApi';
import {
  AppNotification,
  ExternalSource,
  PublicRequestRecord,
  SelectableTeamRole,
  TaskAuditLog,
  TaskItem,
  TaskPriority,
  TaskSource,
  TaskStatus,
  TaskType,
  TeamInvitation,
  TeamMember,
  UserLink,
  UserRole,
  WorkspaceSettings,
  WorkspaceView,
} from './types';
import {
  isGoogleSheetsPublicTask,
  publicRequestToTaskItem,
} from './utils/publicFormDefaults';
import {
  computeStageCounts,
  DEFAULT_WORKSPACE_SETTINGS,
  EXTERNAL_SOURCE_META,
  getManagementMemberIds,
  getOperationalMembers,
  getTaskStage,
  isLegacyRemovedMember,
  isOfficialTask,
  isSuperAdminEmail,
  isUnassignedIncomingTask,
  resolveHistoricalMemberName,
  ROLE_META,
  sanitizeDisplayEmail,
  sortTasks,
  SUPER_ADMIN_DESIGNATION,
  SUPER_ADMIN_MEMBER_ID,
  TaskStageKey,
} from './utils/taskHelpers';

function extractInviteToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('://') || trimmed.includes('?invite=')) {
      const parsed = new URL(
        trimmed.startsWith('http')
          ? trimmed
          : `https://hoora.local/${trimmed.replace(/^\/+/, '')}`
      );
      const token = parsed.searchParams.get('invite');
      if (token) return token.trim();
    }
  } catch {
    // Fallback to raw token string
  }
  return trimmed;
}

export default function App() {
  const { theme, toggleTheme } = useTheme();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [userLink, setUserLink] = useState<UserLink | null>(null);
  const [invitationRequired, setInvitationRequired] = useState(false);
  const [inviteTokenFromUrl, setInviteTokenFromUrl] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('invite')?.trim() || '';
    } catch {
      return '';
    }
  });
  const [activeInvitation, setActiveInvitation] = useState<TeamInvitation | null>(null);
  const [inviteLookupError, setInviteLookupError] = useState<string | null>(null);

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [contactMap, setContactMap] = useState<Record<string, string>>({});
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<TaskAuditLog[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettings>(
    DEFAULT_WORKSPACE_SETTINGS
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [activeView, setActiveView] = useState<WorkspaceView>('tasks');
  const [selectedMemberId, setSelectedMemberId] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<'all' | TaskType>('all');
  const [sourceFilter, setSourceFilter] = useState<
    'all' | TaskSource | 'ext:public_request_form'
  >('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [stageFilter, setStageFilter] = useState<TaskStageKey>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [publicRequests, setPublicRequests] = useState<PublicRequestRecord[]>([]);
  const [publicSheetsConfigured, setPublicSheetsConfigured] = useState(false);
  const [publicSheetsError, setPublicSheetsError] = useState<string | null>(null);
  const [refreshingPublicSheets, setRefreshingPublicSheets] = useState(false);
  const [activePublicRequestId, setActivePublicRequestId] = useState<string | null>(null);

  const cleanedLegacyRef = useRef(false);
  const migratedUrgentRef = useRef(false);
  const syncedSuperAdminRef = useRef(false);
  const checkedAcceptedInvitesRef = useRef<Set<string>>(new Set());
  const checkedTatAlertIdsRef = useRef<Set<string>>(new Set());
  const existingNotificationIdsRef = useRef<Set<string>>(new Set());
  const inviteTokenRef = useRef(inviteTokenFromUrl);
  inviteTokenRef.current = inviteTokenFromUrl;

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [teamModalOpen, setTeamModalOpen] = useState(false);
  const [tatSettingsOpen, setTatSettingsOpen] = useState(false);
  const [improvementTask, setImprovementTask] = useState<TaskItem | null>(null);
  const [auditTask, setAuditTask] = useState<TaskItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const showNotice = (msg: string) => {
    setErrorNotice(null);
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 3400);
  };

  const showError = (err: unknown, fallback: string) => {
    let message = fallback;
    if (err instanceof Error && err.message) {
      try {
        const parsed = JSON.parse(err.message);
        if (parsed?.error) message = String(parsed.error);
      } catch {
        message = err.message;
      }
    }
    setErrorNotice(message);
    window.setTimeout(() => {
      setErrorNotice((cur) => (cur === message ? null : cur));
    }, 5500);
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthError(null);
      setInviteLookupError(null);

      if (!firebaseUser) {
        setUserLink(null);
        setInvitationRequired(false);
        setActiveInvitation(null);
        setMembers([]);
        setInvitations([]);
        setContactMap({});
        setTasks([]);
        setAuditLogs([]);
        setNotifications([]);
        setPublicRequests([]);
        setPublicSheetsConfigured(false);
        setPublicSheetsError(null);
        setActivePublicRequestId(null);
        setWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS);
        setAuthReady(true);
        return;
      }

      try {
        let link = await fetchUserLink(firebaseUser.uid);
        const canBootstrapAdmin = await checkAdminBootstrapEligibility(firebaseUser);
        if (
          canBootstrapAdmin &&
          (!link || link.role !== 'admin' || link.memberId !== SUPER_ADMIN_MEMBER_ID)
        ) {
          link = await ensureAdminSetup(firebaseUser);
        }

        if (link) {
          setUserLink(link);
          setInvitationRequired(false);
          setActiveInvitation(null);
        } else {
          setUserLink(null);
          setInvitationRequired(true);
          const pendingToken = inviteTokenRef.current;
          if (pendingToken) {
            const lookup = await fetchInvitationForUser(pendingToken);
            setActiveInvitation(lookup.invitation);
            if (lookup.errorReason) {
              setInviteLookupError(lookup.errorReason);
            }
          } else {
            let matchedInvite: TeamInvitation | null = null;
            if (firebaseUser.email) {
              matchedInvite = await fetchPendingInvitationForEmail(firebaseUser.email);
            }
            if (!matchedInvite) {
              matchedInvite = await fetchClaimedInvitationForUid(firebaseUser.uid);
            }
            setActiveInvitation(matchedInvite);
          }
        }
      } catch (err) {
        setAuthError(
          err instanceof Error ? err.message : 'Unable to verify account.'
        );
      } finally {
        setAuthReady(true);
      }
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!authReady || !user || !invitationRequired) return;

    const unsubLink = onSnapshot(
      doc(db, 'userLinks', user.uid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Record<string, unknown>;
        const link: UserLink = {
          uid: String(d.uid || user.uid),
          workspaceId: String(d.workspaceId || 'hoora-tech'),
          memberId: String(d.memberId || ''),
          role: (d.role as UserRole) || 'resource',
          displayName: String(d.displayName || user.displayName || 'Team Member'),
          inviteToken: d.inviteToken ? String(d.inviteToken) : undefined,
        };
        setUserLink(link);
        setInvitationRequired(false);
        setActiveInvitation(null);
        setInviteLookupError(null);
        setInviteTokenFromUrl('');
        showNotice(`Welcome to Hoora Technologies, ${link.displayName}.`);
      },
      () => {
        // Ignore transient listener errors while awaiting approval
      }
    );

    const activeToken = activeInvitation?.token;
    const activeStatus = activeInvitation?.status;
    const unsubInvite = activeToken
      ? onSnapshot(
          doc(db, 'invitations', activeToken),
          (snap) => {
            if (!snap.exists()) {
              setActiveInvitation(null);
              return;
            }
            const data = snap.data() as Record<string, unknown>;
            if (String(data.status || '') !== activeStatus) {
              void fetchInvitationForUser(activeToken).then((lookup) => {
                setActiveInvitation(lookup.invitation);
                if (lookup.errorReason) {
                  setInviteLookupError(lookup.errorReason);
                }
              });
            }
          },
          () => {
            setActiveInvitation((cur) =>
              cur?.token === activeToken ? null : cur
            );
            setInviteLookupError(
              'This invitation has been revoked or is no longer active.'
            );
          }
        )
      : undefined;

    return () => {
      unsubLink();
      unsubInvite?.();
    };
  }, [authReady, user, invitationRequired, activeInvitation?.token, activeInvitation?.status]);

  const adminUser = isUserAdmin(user, userLink);
  const superAdminUser = isUserSuperAdmin(user, userLink);
  const isReadOnlyViewer = isUserReadOnlyViewer(user, userLink);
  const canViewAll = adminUser || isReadOnlyViewer;
  const effectiveRole = getEffectiveRole(user, userLink);

  const enrichedMembers = useMemo(() => {
    return members.map((m) => ({
      ...m,
      email:
        m.id === SUPER_ADMIN_MEMBER_ID
          ? undefined
          : sanitizeDisplayEmail(contactMap[m.id] || m.email),
    }));
  }, [members, contactMap]);

  const adminMemberId = useMemo(
    () => resolveAdminMemberId(enrichedMembers),
    [enrichedMembers]
  );

  const currentMemberIdForSub =
    userLink?.memberId || (adminUser ? adminMemberId : '');

  useEffect(() => {
    existingNotificationIdsRef.current = new Set(notifications.map((n) => n.id));
  }, [notifications]);

  useEffect(() => {
    if (adminUser) return;
    if (activeView === 'activity' || activeView === 'public_form') {
      setActiveView('tasks');
    }
    setTeamModalOpen(false);
    setAuditTask(null);
  }, [adminUser, activeView]);

  useEffect(() => {
    if (!authReady || !user || !userLink) return;
    const onListenerError = (message: string) => {
      if (!auth.currentUser) return;
      const lower = message.toLowerCase();
      if (lower.includes('permission') || lower.includes('insufficient')) {
        showError(new Error(message), 'Unable to sync workspace data.');
      }
    };
    const unsubMembers = subscribeMembers(setMembers, onListenerError);
    const unsubInvites = subscribeInvitations(adminUser, setInvitations, onListenerError);
    const unsubTasks = subscribeTasks(setTasks, onListenerError);
    const unsubContacts = subscribeMemberContacts(adminUser, setContactMap, onListenerError);
    const unsubAudit = subscribeTaskAuditLogs(adminUser, setAuditLogs, onListenerError);
    const unsubNotifs = subscribeNotifications(
      currentMemberIdForSub,
      setNotifications,
      onListenerError
    );
    const unsubSettings = subscribeWorkspaceSettings(setWorkspaceSettings, onListenerError);
    return () => {
      unsubMembers();
      unsubInvites();
      unsubTasks();
      unsubContacts();
      unsubAudit();
      unsubNotifs();
      unsubSettings();
    };
  }, [authReady, user, userLink, adminUser, currentMemberIdForSub]);

  // Live Firebase fetch for Custom Public Request Form (latest 12 months only)
  const refreshPublicRequests = React.useCallback(async () => {
    if (!auth.currentUser || !userLink) return;
    setRefreshingPublicSheets(true);
    try {
      const token = await auth.currentUser.getIdToken();
      let res;
      try {
        res = await fetchPublicRequestsList(token);
      } catch (firstErr) {
        const status = (firstErr as { status?: number } | null)?.status;
        if (status === 401 && auth.currentUser) {
          const freshToken = await auth.currentUser.getIdToken(true);
          res = await fetchPublicRequestsList(freshToken);
        } else {
          throw firstErr;
        }
      }
      setPublicSheetsConfigured(res.configured);
      setPublicRequests(res.requests);
      setPublicSheetsError(null);
    } catch (err) {
      setPublicSheetsError(
        err instanceof Error
          ? err.message
          : 'Unable to load public requests from Firebase.'
      );
    } finally {
      setRefreshingPublicSheets(false);
    }
  }, [userLink]);

  useEffect(() => {
    if (!authReady || !user || !userLink) return;
    void refreshPublicRequests();
    const timer = window.setInterval(() => {
      void refreshPublicRequests();
    }, 45000);
    return () => window.clearInterval(timer);
  }, [authReady, user, userLink, refreshPublicRequests]);

  // Safe one-time cleanup removing legacy hardcoded demo profiles while preserving historical tasks & audit logs
  useEffect(() => {
    if (!authReady || !user || !adminUser || cleanedLegacyRef.current || members.length === 0) {
      return;
    }
    const hasLegacy = members.some((m) => isLegacyRemovedMember(m));
    cleanedLegacyRef.current = true;
    if (!hasLegacy) return;
    void cleanupRemovedDemoProfiles(members).then((removedCount) => {
      if (removedCount > 0) {
        showNotice(`Removed ${removedCount} legacy demo profile(s); historical tasks preserved.`);
      }
    });
  }, [authReady, user, adminUser, members]);

  // Restore any accepted invitation whose member/userLink doc is missing (e.g., cleared before name-guard fix)
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !adminUser ||
      members.length === 0 ||
      invitations.length === 0
    ) {
      return;
    }
    const pendingToVerify = invitations.filter(
      (inv) =>
        inv.status === 'accepted' &&
        !checkedAcceptedInvitesRef.current.has(inv.token)
    );
    if (pendingToVerify.length === 0) return;

    pendingToVerify.forEach((inv) =>
      checkedAcceptedInvitesRef.current.add(inv.token)
    );
    void reconcileAcceptedInvitations(pendingToVerify, members).then(
      (restoredCount) => {
        if (restoredCount > 0) {
          showNotice(
            `Restored ${restoredCount} accepted workspace member profile(s).`
          );
        }
      }
    );
  }, [authReady, user, adminUser, members, invitations]);

  useEffect(() => {
    if (
      !authReady ||
      !user ||
      userLink?.memberId !== SUPER_ADMIN_MEMBER_ID ||
      syncedSuperAdminRef.current
    ) {
      return;
    }
    syncedSuperAdminRef.current = true;
    void syncSuperAdminProfile(user);
  }, [authReady, user, userLink]);

  useEffect(() => {
    if (!authReady || !user || !userLink || !adminUser || migratedUrgentRef.current) return;
    migratedUrgentRef.current = true;
    void migrateUrgentPrioritiesToHigh().then((count) => {
      if (count > 0) {
        showNotice(`Migrated ${count} legacy task/request priority item(s) to High.`);
      }
    });
  }, [authReady, user, userLink, adminUser]);

  // Operational DA team members only (excludes Admin, Manager, and Director)
  const operationalMembers = useMemo(
    () => getOperationalMembers(enrichedMembers),
    [enrichedMembers]
  );

  const managementIds = useMemo(
    () => getManagementMemberIds(enrichedMembers),
    [enrichedMembers]
  );

  const currentMember: TeamMember = useMemo(() => {
    const found = enrichedMembers.find((m) => m.id === userLink?.memberId);
    if (found) {
      if (found.id === SUPER_ADMIN_MEMBER_ID) {
        return {
          ...found,
          designation: SUPER_ADMIN_DESIGNATION,
          email: undefined,
        };
      }
      return {
        ...found,
        email: sanitizeDisplayEmail(found.email),
      };
    }
    const isSuper = userLink?.memberId === SUPER_ADMIN_MEMBER_ID;
    return {
      id: userLink?.memberId || (adminUser ? adminMemberId : 'mem_self'),
      workspaceId: 'hoora-tech',
      name: userLink?.displayName || user?.displayName || 'Team Member',
      role: effectiveRole,
      designation: isSuper
        ? SUPER_ADMIN_DESIGNATION
        : adminUser
          ? 'Workspace Lead'
          : 'Data Analyst',
      linkedUid: user?.uid || '',
      active: true,
      email: isSuper ? undefined : sanitizeDisplayEmail(user?.email),
    };
  }, [enrichedMembers, userLink, user, adminUser, adminMemberId, effectiveRole]);

  // Merge Firestore internal tasks with live Google Sheets public requests (zero Firestore duplication)
  const publicSheetTaskItems = useMemo(
    () => publicRequests.map(publicRequestToTaskItem),
    [publicRequests]
  );

  const allCombinedTasks = useMemo(
    () => [...publicSheetTaskItems, ...tasks],
    [publicSheetTaskItems, tasks]
  );

  const activePublicRequestRecord = useMemo(
    () =>
      activePublicRequestId
        ? publicRequests.find((r) => r.requestId === activePublicRequestId) || null
        : null,
    [publicRequests, activePublicRequestId]
  );

  // Active official tasks assigned to operational resources ONLY
  const officialTasks = useMemo(() => {
    return allCombinedTasks.filter(
      (t) => isOfficialTask(t) && !managementIds.has(t.assigneeId)
    );
  }, [allCombinedTasks, managementIds]);

  // Firestore-only official tasks for TAT Firestore notifications (never write public requests to Firestore)
  const firestoreOfficialTasks = useMemo(() => {
    return tasks.filter(
      (t) => isOfficialTask(t) && !managementIds.has(t.assigneeId)
    );
  }, [tasks, managementIds]);

  useEffect(() => {
    if (!authReady || !user || !userLink || isReadOnlyViewer || firestoreOfficialTasks.length === 0) {
      return;
    }
    const runMonitor = () => {
      void syncAutomaticTatAlerts(
        firestoreOfficialTasks,
        workspaceSettings,
        currentMember.id,
        adminUser,
        isReadOnlyViewer,
        checkedTatAlertIdsRef.current,
        adminMemberId,
        existingNotificationIdsRef.current
      );
    };
    runMonitor();
    const timer = window.setInterval(runMonitor, 60000);
    return () => window.clearInterval(timer);
  }, [
    authReady,
    user,
    userLink,
    firestoreOfficialTasks,
    workspaceSettings,
    currentMember.id,
    adminUser,
    adminMemberId,
    isReadOnlyViewer,
  ]);

  const scopedTasks = useMemo(() => {
    return officialTasks.filter((t) => {
      if (selectedMemberId !== 'all' && t.assigneeId !== selectedMemberId) {
        return false;
      }
      if (selectedType !== 'all' && t.taskType !== selectedType) return false;
      return true;
    });
  }, [officialTasks, selectedMemberId, selectedType]);

  // Single scoped task pool respecting role visibility & excluding management accounts
  const visibleTasksPool = useMemo(() => {
    return allCombinedTasks.filter((t) => {
      const effectiveAssignee = t.assigneeId || t.intendedAssigneeId;
      if (effectiveAssignee && managementIds.has(effectiveAssignee)) {
        return false;
      }
      if (!canViewAll) {
        const isRequester =
          t.requestedByUid === user?.uid || t.createdByUid === user?.uid;
        if (!isOfficialTask(t) && !isUnassignedIncomingTask(t) && !isRequester) {
          return false;
        }
      }
      if (selectedMemberId !== 'all' && effectiveAssignee !== selectedMemberId) {
        return false;
      }
      if (selectedType !== 'all' && t.taskType !== selectedType) return false;
      return true;
    });
  }, [allCombinedTasks, managementIds, canViewAll, user?.uid, selectedMemberId, selectedType]);

  const pendingApprovalCount = useMemo(() => {
    return tasks.filter((t) => {
      if (t.status !== 'pending_approval') return false;
      if (canViewAll) return true;
      return t.requestedByUid === user?.uid || t.createdByUid === user?.uid;
    }).length;
  }, [tasks, canViewAll, user?.uid]);

  const stageCounts = useMemo(
    () => computeStageCounts(visibleTasksPool, nowMs),
    [visibleTasksPool, nowMs]
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = visibleTasksPool.filter((t) => {
      if (sourceFilter !== 'all') {
        if (sourceFilter === 'ext:public_request_form') {
          if (t.externalSource !== 'public_request_form') return false;
        } else if (t.source !== sourceFilter || t.externalSource === 'public_request_form') {
          return false;
        }
      }
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (stageFilter !== 'all' && getTaskStage(t, nowMs) !== stageFilter) {
        return false;
      }

      if (!q) return true;
      const assigneeDisplay = resolveHistoricalMemberName(
        t.assigneeId,
        t.assigneeName,
        enrichedMembers
      );
      const intendedDisplay = resolveHistoricalMemberName(
        t.intendedAssigneeId,
        t.intendedAssigneeName,
        enrichedMembers
      );
      const externalLabel =
        t.externalSource !== 'none'
          ? EXTERNAL_SOURCE_META[t.externalSource]?.label || ''
          : '';
      return (
        t.title.toLowerCase().includes(q) ||
        t.taskCode.toLowerCase().includes(q) ||
        assigneeDisplay.toLowerCase().includes(q) ||
        intendedDisplay.toLowerCase().includes(q) ||
        t.updateNote.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        (t.requesterName || '').toLowerCase().includes(q) ||
        (t.requesterEmail || '').toLowerCase().includes(q) ||
        (t.requesterTeam || '').toLowerCase().includes(q) ||
        (t.requestCategory || '').toLowerCase().includes(q) ||
        (t.externalTicketId || '').toLowerCase().includes(q) ||
        externalLabel.toLowerCase().includes(q)
      );
    });
    return sortTasks(list, nowMs);
  }, [
    visibleTasksPool,
    enrichedMembers,
    sourceFilter,
    priorityFilter,
    stageFilter,
    searchQuery,
    nowMs,
  ]);

  const handleGoHomeRefresh = () => {
    setActiveView('tasks');
    setSelectedMemberId('all');
    setSelectedType('all');
    setSourceFilter('all');
    setPriorityFilter('all');
    setStageFilter('all');
    setSearchQuery('');
    setNowMs(Date.now());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Google sign-in failed.';
      if (rawMsg.includes('auth/unauthorized-domain')) {
        const host = window.location.hostname;
        setAuthError(
          `Domain "${host}" is not authorized in Firebase Authentication yet. Add "${host}" under Firebase Console -> Authentication -> Settings -> Authorized domains (Project: gen-lang-client-0264172943).`
        );
      } else {
        setAuthError(rawMsg);
      }
    }
  };

  const handleSignOut = async () => {
    cleanedLegacyRef.current = false;
    migratedUrgentRef.current = false;
    syncedSuperAdminRef.current = false;
    checkedAcceptedInvitesRef.current.clear();
    checkedTatAlertIdsRef.current.clear();
    await signOut(auth);
  };

  const handleVerifyInvitationToken = async (rawInput: string) => {
    setInviteLookupError(null);
    const token = extractInviteToken(rawInput);
    if (!token) {
      setInviteLookupError('Please enter a valid invitation link or token.');
      return;
    }
    setInviteTokenFromUrl(token);
    const lookup = await fetchInvitationForUser(token);
    setActiveInvitation(lookup.invitation);
    if (lookup.errorReason) {
      setInviteLookupError(lookup.errorReason);
    }
  };

  const handleAcceptInvitation = async (invite: TeamInvitation) => {
    if (!user) return;
    const link = await acceptInvitation(user, invite);
    setUserLink(link);
    setInvitationRequired(false);
    setActiveInvitation(null);
    setInviteLookupError(null);
    setInviteTokenFromUrl('');
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history errors
    }
    showNotice(`Welcome to Hoora Technologies, ${link.displayName}.`);
  };

  const handleClaimInvitation = async (invite: TeamInvitation) => {
    if (!user) return;
    const claimed = await claimOpenInvitation(user, invite);
    setActiveInvitation(claimed);
    setInviteLookupError(null);
    setInviteTokenFromUrl('');
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history errors
    }
    showNotice('Access request submitted. Waiting for Admin approval.');
  };

  const handleApproveClaimedInvitation = async (invite: TeamInvitation) => {
    if (!user || !adminUser) return;
    try {
      await approveClaimedInvitation(invite, {
        uid: user.uid,
        memberId: currentMember.id,
        name: currentMember.name,
        role: effectiveRole,
      });
      showNotice(`Approved workspace access for ${invite.name}.`);
    } catch (err) {
      showError(err, 'Unable to approve invitation.');
    }
  };

  const nextTaskCode = (offset = 0) => {
    const nums = tasks
      .map((t) => Number(t.taskCode.replace(/\D/g, '')))
      .filter((n) => !Number.isNaN(n) && n > 0);
    const next = (nums.length ? Math.max(...nums) + 1 : 101) + offset;
    return `HR-${next}`;
  };

  const handleUpdatePublicRequest = async (
    requestId: string,
    payload: Parameters<typeof patchPublicRequest>[2]
  ) => {
    if (!user) return;
    const token = await user.getIdToken();
    await patchPublicRequest(token, requestId, payload);
    await refreshPublicRequests();
  };

  const handleStatusChange = async (task: TaskItem, nextStatus: TaskStatus) => {
    if (isReadOnlyViewer || task.status === nextStatus || !user) return;
    const completedAtMs = nextStatus === 'completed' ? Date.now() : 0;

    if (isGoogleSheetsPublicTask(task) && task.publicRequestData) {
      try {
        await handleUpdatePublicRequest(task.publicRequestData.requestId, {
          status: nextStatus,
          completedAtMs,
          expectedLastUpdatedMs: task.publicRequestData.lastUpdatedMs,
        });
        showNotice(`Updated status in Firebase (${nextStatus.replace('_', ' ')}).`);
      } catch (err) {
        showError(err, 'Unable to update status in Firebase.');
      }
      return;
    }

    try {
      await updateTaskDoc(
        task.id,
        { status: nextStatus, completedAtMs },
        {
          task,
          actorUid: user.uid,
          actorMemberId: currentMember.id,
          actorName: currentMember.name,
          actorRole: effectiveRole,
          adminMemberId,
        }
      );

      if (
        nextStatus === 'completed' &&
        completedAtMs > task.tatDeadlineMs &&
        !task.delayReason
      ) {
        setImprovementTask({ ...task, status: nextStatus, completedAtMs });
        showNotice('Task completed after TAT — please log an improvement note.');
      } else {
        showNotice(`Status updated to ${nextStatus.replace('_', ' ')}.`);
      }
    } catch (err) {
      showError(err, 'Unable to update task status.');
    }
  };

  const handleToggleComplete = async (task: TaskItem) => {
    if (isReadOnlyViewer) return;
    await handleStatusChange(
      task,
      task.status === 'completed' ? 'in_progress' : 'completed'
    );
  };

  const handleSaveTask = async (data: {
    title: string;
    description: string;
    taskType: TaskType;
    source: TaskSource;
    priority: TaskPriority;
    status: TaskStatus;
    assigneeId: string;
    tatLabel: string;
    tatDeadlineMs: number;
    updateNote: string;
    externalTicketId?: string;
    externalUrl?: string;
    externalSource?: ExternalSource;
  }) => {
    if (isReadOnlyViewer || !user) return;
    const assignee =
      operationalMembers.find((m) => m.id === data.assigneeId) ||
      operationalMembers[0] ||
      currentMember;

    try {
      if (editingTask) {
        await updateTaskDoc(
          editingTask.id,
          {
            title: data.title,
            description: data.description,
            taskType: data.taskType,
            priority: data.priority,
          ...(adminUser
              ? {
                  source: data.source,
                  assigneeId: assignee.id,
                  assigneeName: assignee.name,
                  intendedAssigneeId: assignee.id,
                  intendedAssigneeName: assignee.name,
                  ...(data.externalSource !== undefined
                    ? { externalSource: data.externalSource }
                    : {}),
                  ...(data.externalTicketId !== undefined
                    ? { externalTicketId: data.externalTicketId }
                    : {}),
                }
              : {}),
            status: data.status,
            tatLabel: data.tatLabel,
            tatDeadlineMs: data.tatDeadlineMs,
            updateNote: data.updateNote,
            completedAtMs:
              data.status === 'completed'
                ? editingTask.completedAtMs || Date.now()
                : 0,
          },
          {
            task: editingTask,
            actorUid: user.uid,
            actorMemberId: currentMember.id,
            actorName: currentMember.name,
            actorRole: effectiveRole,
            adminMemberId,
          }
        );
        showNotice(`Updated "${data.title}".`);
      } else {
        const result = await createTaskDoc({
          taskCode: nextTaskCode(),
          title: data.title,
          description: data.description,
          taskType: data.taskType,
          source: data.source,
          priority: data.priority,
          status: data.status,
          assigneeId: assignee.id,
          assigneeName: assignee.name,
          allottedByName: currentMember.name,
          createdByUid: user.uid,
          actorMemberId: currentMember.id,
          actorRole: effectiveRole,
          isAdminActor: adminUser,
          adminMemberId,
          tatLabel: data.tatLabel,
          tatDeadlineMs: data.tatDeadlineMs,
          updateNote: data.updateNote,
          externalSource: data.externalSource,
          externalTicketId: data.externalTicketId,
          externalUrl: data.externalUrl,
        });

        if (result.requiresApproval) {
          showNotice(
            `Submitted "${data.title}" for Admin approval before assigning to ${assignee.name}.`
          );
        } else {
          showNotice(
            adminUser
              ? `Allotted "${data.title}" to ${assignee.name}.`
              : `Added "${data.title}" with TAT ${data.tatLabel}.`
          );
        }
      }

      setTaskModalOpen(false);
      setEditingTask(null);
    } catch (err) {
      showError(err, 'Unable to save task.');
    }
  };

  const handleQuickAssignTask = async (task: TaskItem, assigneeId: string) => {
    if (!adminUser || isReadOnlyViewer || !user) return;
    const assignee = operationalMembers.find((m) => m.id === assigneeId);
    if (!assignee) {
      showError(new Error('Selected member is not an active operational resource.'), 'Unable to assign task.');
      return;
    }

    if (isGoogleSheetsPublicTask(task) && task.publicRequestData) {
      try {
        await handleUpdatePublicRequest(task.publicRequestData.requestId, {
          assignedToId: assignee.id,
          assignedToName: assignee.name,
          assignmentDateMs: Date.now(),
          status: 'allotted',
          expectedLastUpdatedMs: task.publicRequestData.lastUpdatedMs,
        });
        showNotice(`Assigned ${task.taskCode} to ${assignee.name} in Firebase.`);
      } catch (err) {
        showError(err, 'Unable to assign public request in Firebase.');
      }
      return;
    }

    try {
      await assignUnassignedTask(task, assignee, {
        uid: user.uid,
        memberId: currentMember.id,
        name: currentMember.name,
        role: effectiveRole,
      });
      showNotice(`Assigned ${task.taskCode} to ${assignee.name}.`);
    } catch (err) {
      showError(err, 'Unable to assign incoming request.');
    }
  };

  const handleSelfAssignTask = async (task: TaskItem) => {
    if (isReadOnlyViewer || !user) return;

    if (isGoogleSheetsPublicTask(task) && task.publicRequestData) {
      try {
        await handleUpdatePublicRequest(task.publicRequestData.requestId, {
          assignedToId: currentMember.id,
          assignedToName: currentMember.name,
          assignmentDateMs: Date.now(),
          status: 'allotted',
          expectedLastUpdatedMs: task.publicRequestData.lastUpdatedMs,
        });
        showNotice(`You self-assigned ${task.taskCode} in Firebase.`);
      } catch (err) {
        showError(err, 'Unable to self-assign public request.');
      }
      return;
    }

    try {
      await selfAssignUnassignedTask(task, currentMember, user);
      showNotice(`You self-assigned ${task.taskCode}.`);
    } catch (err) {
      showError(err, 'Unable to self-assign request.');
    }
  };

  if (!authReady || !user || invitationRequired || !userLink) {
    return (
      <AuthGate
        user={user}
        loading={!authReady}
        invitationRequired={invitationRequired}
        inviteTokenFromUrl={inviteTokenFromUrl}
        activeInvitation={activeInvitation}
        inviteLookupError={inviteLookupError}
        authError={authError}
        onSignIn={handleSignIn}
        onVerifyInvitationToken={handleVerifyInvitationToken}
        onAcceptInvitation={handleAcceptInvitation}
        onClaimInvitation={handleClaimInvitation}
        onSignOut={handleSignOut}
      />
    );
  }

  const activeMemberName =
    selectedMemberId === 'all'
      ? null
      : enrichedMembers.find((m) => m.id === selectedMemberId)?.name || null;

  const viewTitle =
    activeView === 'tasks'
      ? 'All Team Tasks'
      : activeView === 'daily'
        ? 'By Task Type'
        : activeView === 'calendar'
          ? 'Calendar & Workload'
          : activeView === 'approvals'
            ? canViewAll
              ? 'Pending Approvals'
              : 'Approval Queue'
            : activeView === 'public_form'
              ? 'Public Request Form'
              : activeView === 'reports'
                ? 'Performance Report'
                : activeView === 'activity'
                  ? 'Activity History'
                  : 'Team Roster';

  const hasActiveFilters =
    stageFilter !== 'all' ||
    selectedMemberId !== 'all' ||
    selectedType !== 'all' ||
    priorityFilter !== 'all' ||
    sourceFilter !== 'all' ||
    searchQuery.trim().length > 0;

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-150">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        onGoHomeRefresh={handleGoHomeRefresh}
        members={enrichedMembers}
        selectedMemberId={selectedMemberId}
        onSelectMember={setSelectedMemberId}
        selectedType={selectedType}
        onSelectType={setSelectedType}
        isAdmin={adminUser}
        isReadOnly={isReadOnlyViewer}
        currentMemberId={currentMember.id}
        currentUserUid={user.uid}
        currentMemberName={currentMember.name}
        currentDesignation={currentMember.designation}
        currentEmail={
          currentMember.id === SUPER_ADMIN_MEMBER_ID ||
          isSuperAdminEmail(user?.email)
            ? undefined
            : sanitizeDisplayEmail(currentMember.email)
        }
        currentUserPhotoUrl={user.photoURL}
        currentRole={effectiveRole}
        pendingApprovalCount={pendingApprovalCount}
        onOpenTeamModal={() => {
          if (adminUser) setTeamModalOpen(true);
        }}
        onSignOut={handleSignOut}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 lg:min-h-0 lg:overflow-hidden bg-slate-50/50 dark:bg-slate-950 transition-colors duration-150">
        <header className="h-13 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 flex items-center justify-between gap-4 shrink-0 transition-colors duration-150">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">
                Hoora Technologies · DA Team
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {viewTitle}
              </h1>
              {activeMemberName && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">/</span>
                  <span className="text-slate-900 dark:text-yellow-300 font-medium truncate">
                    {activeMemberName}
                  </span>
                </>
              )}
              {isReadOnlyViewer && (
                <>
                  <span className="text-slate-300 dark:text-slate-700 hidden md:inline">·</span>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 hidden md:inline">
                    Read-Only View
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-yellow-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label={
                theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'
              }
              title={
                theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'
              }
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            {canViewAll && (
              <button
                type="button"
                onClick={() => setTatSettingsOpen(true)}
                className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="TAT & Escalation Rules"
                title="TAT & Escalation Rules"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            )}

            <NotificationBell
              notifications={notifications}
              readOnly={isReadOnlyViewer}
              onMarkRead={(id) => {
                if (isReadOnlyViewer) return;
                void markNotificationRead(id);
              }}
              onMarkAllRead={() => {
                if (isReadOnlyViewer) return;
                void markAllNotificationsRead(notifications);
              }}
              onSelectNotification={(n) => {
                if (n.type === 'approval_requested' || n.type === 'request_rejected') {
                  setActiveView('approvals');
                } else if (n.type === 'team_invitation') {
                  setActiveView('team');
                } else {
                  setActiveView('tasks');
                }
              }}
            />

            {!isReadOnlyViewer && (
              <button
                type="button"
                onClick={() => {
                  setEditingTask(null);
                  setTaskModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{adminUser ? 'Allot Task' : 'New Task'}</span>
              </button>
            )}
          </div>
        </header>

        <main
          className={`flex-1 p-3 sm:p-4 max-w-[1440px] w-full mx-auto flex flex-col gap-3 min-h-0 ${
            activeView === 'tasks' ? 'lg:overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {canViewAll && pendingApprovalCount > 0 && activeView !== 'approvals' && (
            <div className="shrink-0 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-xl px-4 py-2 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-yellow-400 shrink-0" />
                <span>
                  <strong className="font-semibold tabular-nums">
                    {pendingApprovalCount}
                  </strong>{' '}
                  {adminUser
                    ? 'task assignment request(s) awaiting your Admin approval before being assigned.'
                    : 'task assignment request(s) currently awaiting Admin approval.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveView('approvals')}
                className="px-3 py-1 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                {adminUser ? 'Review Approvals' : 'View Approvals'}
              </button>
            </div>
          )}

          {activeView !== 'reports' &&
            activeView !== 'approvals' &&
            activeView !== 'public_form' &&
            activeView !== 'calendar' &&
            activeView !== 'activity' && (
              <SummaryStrip
                counts={stageCounts}
                activeStage={stageFilter}
                onSelectStage={(next) => {
                  setStageFilter(next);
                  if (activeView !== 'tasks') setActiveView('tasks');
                }}
                showRejectedCancelled={canViewAll}
              />
            )}

          {activeView === 'tasks' && (
            <div className="flex-1 min-h-0 flex flex-col gap-3">
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search tasks, resource, or note..."
                      className="pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-md w-64 sm:w-72 focus:border-yellow-500 focus:outline-none"
                    />
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {filteredTasks.length} of {visibleTasksPool.length} shown
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={priorityFilter}
                    onChange={(e) =>
                      setPriorityFilter(e.target.value as 'all' | TaskPriority)
                    }
                    aria-label="Filter by task priority"
                    className="px-2.5 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
                  >
                    <option value="all">All Priorities</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>

                  <select
                    value={selectedType}
                    onChange={(e) =>
                      setSelectedType(e.target.value as 'all' | TaskType)
                    }
                    aria-label="Filter by task type"
                    className="px-2.5 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
                  >
                    <option value="all">All Task Types</option>
                    <option value="regular">Ad-hoc Tasks</option>
                    <option value="daily">Recurring Tasks</option>
                    <option value="bigger">Projects</option>
                  </select>

                  <select
                    value={sourceFilter}
                    onChange={(e) =>
                      setSourceFilter(
                        e.target.value as 'all' | TaskSource | 'ext:public_request_form'
                      )
                    }
                    aria-label="Filter by task source"
                    className="px-2.5 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
                  >
                    <option value="all">All Sources</option>
                    <option value="ext:public_request_form">Public Request Form</option>
                    <option value="allotted">Allotted by Admin</option>
                    <option value="direct_team">Direct from Other Team</option>
                    <option value="self_initiative">Self Initiative</option>
                  </select>

                  {publicSheetsConfigured && (
                    <button
                      type="button"
                      disabled={refreshingPublicSheets}
                      onClick={() => void refreshPublicRequests()}
                      title="Refresh latest Public Request Form submissions (12-month window)"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${refreshingPublicSheets ? 'animate-spin' : ''}`}
                      />
                      <span className="hidden sm:inline">Refresh</span>
                    </button>
                  )}

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleGoHomeRefresh}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <TaskTable
                fillHeight
                tasks={filteredTasks}
                members={operationalMembers}
                allMembers={enrichedMembers}
                settings={workspaceSettings}
                isAdmin={adminUser}
                readOnly={isReadOnlyViewer}
                currentMemberId={currentMember.id}
                currentUserUid={user.uid}
                onToggleComplete={handleToggleComplete}
                onChangeStatus={handleStatusChange}
                onUpdateNote={async (taskId, note) => {
                  if (isReadOnlyViewer) return;
                  const target = allCombinedTasks.find((t) => t.id === taskId);
                  if (target && isGoogleSheetsPublicTask(target) && target.publicRequestData) {
                    try {
                      await handleUpdatePublicRequest(target.publicRequestData.requestId, {
                        updateNote: note,
                        expectedLastUpdatedMs: target.publicRequestData.lastUpdatedMs,
                      });
                      showNotice('Progress note saved to Firebase.');
                    } catch (err) {
                      showError(err, 'Unable to save progress note to Firebase.');
                    }
                    return;
                  }
                  try {
                    await updateTaskDoc(taskId, { updateNote: note });
                    showNotice('Progress note saved.');
                  } catch (err) {
                    showError(err, 'Unable to save progress note.');
                  }
                }}
                onEditTask={(task) => {
                  if (isReadOnlyViewer) return;
                  if (isGoogleSheetsPublicTask(task) && task.publicRequestData) {
                    setActivePublicRequestId(task.publicRequestData.requestId);
                    return;
                  }
                  setEditingTask(task);
                  setTaskModalOpen(true);
                }}
                onOpenPublicRequest={(task) => {
                  if (task.publicRequestData) {
                    setActivePublicRequestId(task.publicRequestData.requestId);
                  }
                }}
                onDeleteTask={async (taskId) => {
                  if (isReadOnlyViewer) return;
                  const target = allCombinedTasks.find((t) => t.id === taskId);
                  if (target && isGoogleSheetsPublicTask(target) && target.publicRequestData) {
                    if (!adminUser) {
                      showNotice('Only Super Admin can delete Public Request Form submissions.');
                      return;
                    }
                    try {
                      const token = await user.getIdToken();
                      const reqId = target.publicRequestData.requestId;
                      await deletePublicRequest(token, reqId);
                      setPublicRequests((prev) => prev.filter((r) => r.requestId !== reqId));
                      if (activePublicRequestId === reqId) setActivePublicRequestId(null);
                      showNotice(`Deleted ${reqId} permanently from Firebase.`);
                    } catch (err) {
                      showError(err, 'Unable to delete public request from Firebase.');
                    }
                    return;
                  }
                  try {
                    await deleteTaskDoc(taskId);
                    showNotice('Task deleted.');
                  } catch (err) {
                    showError(err, 'Unable to delete task.');
                  }
                }}
                onOpenImprovement={(task) => {
                  if (isReadOnlyViewer) return;
                  if (isGoogleSheetsPublicTask(task) && task.publicRequestData) {
                    setActivePublicRequestId(task.publicRequestData.requestId);
                    return;
                  }
                  setImprovementTask(task);
                }}
                onOpenAudit={(task) => setAuditTask(task)}
                onCreateTask={() => {
                  if (isReadOnlyViewer) return;
                  setEditingTask(null);
                  setTaskModalOpen(true);
                }}
                onAssignUnassignedTask={adminUser ? handleQuickAssignTask : undefined}
                onSelfAssignTask={!adminUser && !isReadOnlyViewer ? handleSelfAssignTask : undefined}
              />
            </div>
          )}

          {activeView === 'daily' && (
            <DailyChecklist
              tasks={scopedTasks}
              members={enrichedMembers}
              isAdmin={adminUser}
              readOnly={isReadOnlyViewer}
              currentMemberId={currentMember.id}
              onToggleComplete={handleToggleComplete}
              onUpdateNote={async (taskId, note) => {
                if (isReadOnlyViewer) return;
                try {
                  await updateTaskDoc(taskId, { updateNote: note });
                  showNotice('Update note saved.');
                } catch (err) {
                  showError(err, 'Unable to save update note.');
                }
              }}
            />
          )}

          {activeView === 'calendar' && (
            <CalendarWorkloadView
              tasks={tasks}
              members={enrichedMembers}
              settings={workspaceSettings}
              selectedMemberId={selectedMemberId}
              onSelectMemberTasks={(memberId) => {
                setSelectedMemberId(memberId);
                setActiveView('tasks');
              }}
              onOpenTask={(task) => {
                const canEdit =
                  adminUser ||
                  (!isReadOnlyViewer &&
                    task.assigneeId === currentMember.id &&
                    task.source !== 'allotted' &&
                    task.status !== 'approved' &&
                    task.approvalStatus !== 'approved');
                if (canEdit) {
                  setEditingTask(task);
                  setTaskModalOpen(true);
                } else if (adminUser) {
                  setAuditTask(task);
                }
              }}
            />
          )}

          {activeView === 'approvals' && (
            <PendingApprovals
              tasks={tasks}
              members={operationalMembers}
              allMembers={enrichedMembers}
              isAdmin={adminUser}
              canViewAll={canViewAll}
              readOnly={isReadOnlyViewer}
              currentUserUid={user.uid}
              onApprove={async (task, override) => {
                if (!adminUser) return;
                try {
                  await approveTaskRequest(task, user, currentMember, override);
                  showNotice(
                    `Approved ${task.taskCode} and assigned to ${
                      override?.assigneeName || task.intendedAssigneeName
                    }.`
                  );
                } catch (err) {
                  showError(err, 'Unable to approve task assignment.');
                }
              }}
              onReject={async (task, reason) => {
                if (!adminUser) return;
                try {
                  await rejectTaskRequest(task, user, currentMember, reason);
                  showNotice(`Rejected ${task.taskCode}.`);
                } catch (err) {
                  showError(err, 'Unable to reject task assignment.');
                }
              }}
              onCancelPending={async (task) => {
                if (isReadOnlyViewer) return;
                try {
                  await cancelPendingRequest(task, user.uid, currentMember);
                  showNotice(`Withdrew ${task.taskCode}.`);
                } catch (err) {
                  showError(err, 'Unable to withdraw request.');
                }
              }}
              onOpenAudit={(task) => setAuditTask(task)}
            />
          )}

          {adminUser && activeView === 'public_form' && (
            <PublicRequestFormAdmin
              getIdToken={() => user.getIdToken()}
              syncedRequestCount={publicRequests.length}
              requests={publicRequests}
              sheetsError={publicSheetsError}
              onRefreshRequests={refreshPublicRequests}
              onViewInAllTasks={() => {
                setSelectedMemberId('all');
                setSelectedType('all');
                setPriorityFilter('all');
                setStageFilter('all');
                setSourceFilter('ext:public_request_form');
                setActiveView('tasks');
              }}
              onNotice={showNotice}
              onError={showError}
            />
          )}

          {activeView === 'reports' && (
            <PerformanceReport
              members={operationalMembers}
              allMembers={enrichedMembers}
              tasks={tasks}
              isAdmin={adminUser}
              readOnly={isReadOnlyViewer}
              currentMemberId={currentMember.id}
              onOpenImprovement={(task) => {
                if (!isReadOnlyViewer) setImprovementTask(task);
              }}
              onSelectMemberTasks={(memberId) => {
                setSelectedMemberId(memberId);
                setActiveView('tasks');
              }}
            />
          )}

          {adminUser && activeView === 'activity' && (
            <ActivityHistoryView
              logs={auditLogs}
              members={enrichedMembers}
              isAdmin={adminUser}
              isSuperAdmin={superAdminUser}
              onDeleteLogs={
                superAdminUser
                  ? async (logIds) => {
                      try {
                        const count = await deleteAuditHistoryLogs(logIds);
                        showNotice(
                          count === 1
                            ? 'Deleted 1 activity history record.'
                            : `Deleted ${count} selected activity history records.`
                        );
                      } catch (err) {
                        showError(err, 'Unable to delete selected activity records.');
                      }
                    }
                  : undefined
              }
              onClearHistory={
                superAdminUser
                  ? async () => {
                      try {
                        await clearAllAuditHistory();
                        showNotice('Cleared all activity history records.');
                      } catch (err) {
                        showError(err, 'Unable to clear activity history.');
                      }
                    }
                  : undefined
              }
              onResetWorkspace={
                superAdminUser
                  ? async () => {
                      try {
                        await resetWorkspaceFresh();
                        setSelectedMemberId('all');
                        showNotice('Workspace cleared for a fresh start.');
                      } catch (err) {
                        showError(err, 'Unable to reset workspace.');
                      }
                    }
                  : undefined
              }
            />
          )}

          {activeView === 'team' && (
            <TeamOverview
              members={enrichedMembers}
              invitations={invitations}
              tasks={tasks}
              isAdmin={adminUser}
              onFilterMember={(memberId) => {
                setSelectedMemberId(memberId);
                setActiveView('tasks');
              }}
              onManageTeam={() => {
                if (adminUser) setTeamModalOpen(true);
              }}
              onApproveClaimedInvitation={
                adminUser ? handleApproveClaimedInvitation : undefined
              }
            />
          )}
        </main>
      </div>

      {errorNotice && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-50 px-4 py-2.5 bg-red-600 text-white text-sm rounded-md shadow-md border border-red-700 max-w-md"
        >
          {errorNotice}
        </div>
      )}

      {!errorNotice && notice && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-40 px-4 py-2.5 bg-slate-900 dark:bg-slate-800 text-white text-sm rounded-md shadow-md border border-slate-800 dark:border-slate-700"
        >
          {notice}
        </div>
      )}

      <TaskModal
        isOpen={taskModalOpen}
        editingTask={editingTask}
        prefillData={null}
        members={operationalMembers}
        isAdmin={adminUser}
        currentMember={currentMember}
        onClose={() => {
          setTaskModalOpen(false);
          setEditingTask(null);
        }}
        onSave={handleSaveTask}
      />

      {adminUser && (
        <TeamModal
          isOpen={teamModalOpen}
          members={enrichedMembers}
          invitations={invitations}
          isAdmin={adminUser}
          currentMemberId={currentMember.id}
          currentUserUid={user.uid}
          onClose={() => setTeamModalOpen(false)}
        onCreateInvitation={async (input) => {
          try {
            const invitation = await createInvitation(input, {
              uid: user.uid,
              memberId: currentMember.id,
              name: currentMember.name,
              role: effectiveRole,
            });
            const inviteUrl = buildInviteUrl(invitation.token);
            showNotice(`Invitation link created for ${invitation.name}.`);
            return { invitation, inviteUrl };
          } catch (err) {
            showError(err, 'Unable to create invitation.');
            throw err;
          }
        }}
        onRevokeInvitation={async (invite) => {
          try {
            await revokeInvitation(invite, {
              uid: user.uid,
              memberId: currentMember.id,
              name: currentMember.name,
              role: effectiveRole,
            });
            showNotice(`Revoked invitation for ${invite.email || invite.name}.`);
          } catch (err) {
            showError(err, 'Unable to revoke invitation.');
          }
        }}
        onApproveClaimedInvitation={handleApproveClaimedInvitation}
        onUpdateRole={async (member, role: SelectableTeamRole) => {
          try {
            await updateTeamMemberRole(member, role, {
              uid: user.uid,
              memberId: currentMember.id,
              name: currentMember.name,
              role: effectiveRole,
            });
            showNotice(
              `Updated ${member.name}'s role to ${ROLE_META[role]?.label || role}.`
            );
          } catch (err) {
            showError(err, 'Unable to update team member role.');
          }
        }}
        onRemoveMember={async (memberId) => {
          try {
            await removeTeamMember(memberId, {
              uid: user.uid,
              memberId: currentMember.id,
              name: currentMember.name,
              role: effectiveRole,
            });
            if (selectedMemberId === memberId) setSelectedMemberId('all');
            showNotice('Team member removed from roster.');
          } catch (err) {
            showError(err, 'Unable to remove team member.');
          }
        }}
        />
      )}

      <TatSettingsModal
        isOpen={tatSettingsOpen}
        settings={workspaceSettings}
        isAdmin={adminUser}
        onClose={() => setTatSettingsOpen(false)}
        onSave={async (next) => {
          try {
            await saveWorkspaceSettings({
              ...next,
              updatedByName: currentMember.name,
            });
            showNotice('Updated TAT & escalation thresholds.');
          } catch (err) {
            showError(err, 'Unable to save TAT thresholds.');
          }
        }}
      />

      <ImprovementModal
        isOpen={Boolean(improvementTask)}
        task={improvementTask}
        onClose={() => setImprovementTask(null)}
        onSave={async (delayReason, improvementNote) => {
          if (!improvementTask) return;
          try {
            await updateTaskDoc(improvementTask.id, {
              delayReason,
              improvementNote,
            });
            showNotice('Improvement metric saved.');
          } catch (err) {
            showError(err, 'Unable to save improvement note.');
          }
        }}
      />

      {adminUser && (
        <TaskAuditModal
          task={auditTask}
          logs={auditLogs}
          members={enrichedMembers}
          onClose={() => setAuditTask(null)}
        />
      )}

      <PublicRequestDetailModal
        record={activePublicRequestRecord}
        members={operationalMembers}
        currentMember={currentMember}
        isAdmin={adminUser}
        readOnly={isReadOnlyViewer}
        onClose={() => setActivePublicRequestId(null)}
        onSaveUpdate={async (requestId, payload) => {
          await handleUpdatePublicRequest(requestId, payload);
          showNotice(`Saved ${requestId} to Firebase.`);
        }}
        onDelete={
          adminUser
            ? async (requestId) => {
                const token = await user.getIdToken();
                await deletePublicRequest(token, requestId);
                setPublicRequests((prev) => prev.filter((r) => r.requestId !== requestId));
                showNotice(`Deleted ${requestId} permanently from Firebase.`);
              }
            : undefined
        }
      />
    </div>
  );
}
