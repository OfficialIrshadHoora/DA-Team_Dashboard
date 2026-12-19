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
import {
  IncomingRequests,
  IntegrationStatusSummary,
} from './components/IncomingRequests';
import { NotificationBell } from './components/NotificationBell';
import { PendingApprovals } from './components/PendingApprovals';
import { PerformanceReport } from './components/PerformanceReport';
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
  createIncomingRequest,
  createInvitation,
  createTaskDoc,
  createUnassignedTaskFromExternal,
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
  recordSyncLog,
  rejectTaskRequest,
  removeTeamMember,
  resetWorkspaceFresh,
  resolveAdminMemberId,
  revokeInvitation,
  saveWorkspaceSettings,
  selfAssignUnassignedTask,
  subscribeIncomingRequests,
  subscribeInvitations,
  subscribeMemberContacts,
  subscribeMembers,
  subscribeNotifications,
  subscribeSyncLogs,
  subscribeTaskAuditLogs,
  subscribeTasks,
  subscribeWorkspaceSettings,
  syncAutomaticTatAlerts,
  syncSuperAdminProfile,
  updateIncomingRequestStatus,
  updateSyncLogRetry,
  updateTaskDoc,
  updateTeamMemberRole,
} from './services/hooraService';
import {
  MS_FORMS_OFFICIAL_URL,
  normalizeLaunchpadWebhookPayload,
  normalizeMicrosoftFormsPayload,
} from './services/integrationService';
import {
  AppNotification,
  IncomingAnalyticsRequest,
  IntegrationSyncLog,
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
  const [incomingRequests, setIncomingRequests] = useState<IncomingAnalyticsRequest[]>([]);
  const [syncLogs, setSyncLogs] = useState<IntegrationSyncLog[]>([]);
  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettings>(
    DEFAULT_WORKSPACE_SETTINGS
  );
  const [integrationStatus, setIntegrationStatus] =
    useState<IntegrationStatusSummary>({
      msFormsWebhookConfigured: false,
      launchpadWebhookConfigured: false,
      pendingCount: 0,
      lastWebhookAtMs: 0,
      lastWebhookStatus: 'idle',
      lastWebhookError: '',
    });
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [activeView, setActiveView] = useState<WorkspaceView>('tasks');
  const [selectedMemberId, setSelectedMemberId] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<'all' | TaskType>('all');
  const [sourceFilter, setSourceFilter] = useState<
    'all' | TaskSource | 'ext:microsoft_forms' | 'ext:hoora_launchpad'
  >('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [stageFilter, setStageFilter] = useState<TaskStageKey>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const cleanedLegacyRef = useRef(false);
  const migratedUrgentRef = useRef(false);
  const syncedSuperAdminRef = useRef(false);
  const checkedAcceptedInvitesRef = useRef<Set<string>>(new Set());
  const checkedTatAlertIdsRef = useRef<Set<string>>(new Set());
  const existingNotificationIdsRef = useRef<Set<string>>(new Set());
  const syncingWebhookIdsRef = useRef<Set<string>>(new Set());
  const tasksRef = useRef<TaskItem[]>([]);
  tasksRef.current = tasks;
  const inviteTokenRef = useRef(inviteTokenFromUrl);
  inviteTokenRef.current = inviteTokenFromUrl;

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [convertingRequest, setConvertingRequest] =
    useState<IncomingAnalyticsRequest | null>(null);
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
        setIncomingRequests([]);
        setSyncLogs([]);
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
    if (activeView === 'activity' || activeView === 'incoming') {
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
    const unsubIncoming = subscribeIncomingRequests(adminUser, setIncomingRequests, onListenerError);
    const unsubSettings = subscribeWorkspaceSettings(setWorkspaceSettings, onListenerError);
    const unsubSyncLogs = subscribeSyncLogs(adminUser, setSyncLogs, onListenerError);
    return () => {
      unsubMembers();
      unsubInvites();
      unsubTasks();
      unsubContacts();
      unsubAudit();
      unsubNotifs();
      unsubIncoming();
      unsubSettings();
      unsubSyncLogs();
    };
  }, [authReady, user, userLink, adminUser, currentMemberIdForSub]);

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

  // Live Admin bridge syncing Microsoft Forms & Hoora Launchpad webhook submissions into Firestore
  useEffect(() => {
    if (!authReady || !user || !userLink || !adminUser) return;

    let cancelled = false;
    let streamController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let codeOffset = 0;

    const computeNextCode = () => {
      const nums = tasksRef.current
        .map((t) => Number(t.taskCode.replace(/\D/g, '')))
        .filter((n) => !Number.isNaN(n) && n > 0);
      const next = (nums.length ? Math.max(...nums) + 1 : 101) + codeOffset;
      codeOffset += 1;
      return `HR-${next}`;
    };

    const refreshStatus = async (token: string) => {
      try {
        const resp = await fetch('/api/integrations/status', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok || cancelled) return;
        const ct = resp.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return;
        const data = (await resp.json()) as IntegrationStatusSummary;
        setIntegrationStatus(data);
      } catch {
        // Ignore transient status fetch failure
      }
    };

    const ackIds = async (token: string, ids: string[]) => {
      if (ids.length === 0) return;
      try {
        await fetch('/api/webhooks/ack', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ acknowledgedIds: ids }),
        });
      } catch {
        // Will be retried on next pending check
      }
    };

    const ingestItem = async (
      item: {
        sourceSystem: 'microsoft_forms' | 'hoora_launchpad';
        externalTicketId: string;
        title: string;
        description: string;
        requesterName: string;
        requesterTeam: string;
        priority: TaskPriority;
        taskType: TaskType;
        tatLabel: string;
        tatDeadlineMs: number;
        submittedAtMs: number;
        externalUrl: string;
        submittedResponseSummary: string;
        rawPayloadSnapshot: string;
      }
    ): Promise<boolean> => {
      const key = String(item.externalTicketId || '').trim().toLowerCase();
      if (!key || syncingWebhookIdsRef.current.has(key)) return false;
      syncingWebhookIdsRef.current.add(key);

      try {
        if (item.sourceSystem === 'microsoft_forms') {
          const res = await createUnassignedTaskFromExternal({
            taskCode: computeNextCode(),
            externalTicketId: item.externalTicketId,
            externalSource: 'microsoft_forms',
            title: item.title,
            description: item.description,
            taskType: item.taskType,
            priority: item.priority,
            tatLabel: item.tatLabel,
            tatDeadlineMs: item.tatDeadlineMs,
            submittedAtMs: item.submittedAtMs,
            externalUrl: item.externalUrl,
            requesterName: item.requesterName,
            requesterTeam: item.requesterTeam,
            submittedResponseSummary: item.submittedResponseSummary,
            actorUid: user.uid,
            actorMemberId: currentMemberIdForSub || SUPER_ADMIN_MEMBER_ID,
            actorName: userLink.displayName || user.displayName || 'Admin',
            actorRole: effectiveRole,
          });
          await recordSyncLog({
            sourceSystem: 'microsoft_forms',
            direction: 'forms_sync',
            status: res.deduplicated ? 'partial' : 'success',
            processedCount: res.deduplicated ? 0 : 1,
            duplicateCount: res.deduplicated ? 1 : 0,
            errorMessage: res.deduplicated
              ? `Deduplicated existing submission ${item.externalTicketId}`
              : '',
            payloadSnapshot: item.rawPayloadSnapshot || JSON.stringify(item),
            actorUid: user.uid,
            actorName: userLink.displayName || user.displayName || 'Admin',
          });
          if (!res.deduplicated) {
            showNotice(`New Microsoft Forms request synced to All Tasks: ${item.title}`);
          }
          return true;
        }

        const created = await createIncomingRequest({
          externalTicketId: item.externalTicketId,
          sourceSystem: 'hoora_launchpad',
          title: item.title,
          description: item.description,
          requesterName: item.requesterName,
          requesterTeam: item.requesterTeam,
          priority: item.priority,
          ticketUrl: item.externalUrl,
          suggestedTaskType: item.taskType,
          suggestedTatLabel: item.tatLabel,
          createdByUid: user.uid,
        });
        await recordSyncLog({
          sourceSystem: 'hoora_launchpad',
          direction: 'inbound_webhook',
          status: created.deduplicated ? 'partial' : 'success',
          processedCount: created.deduplicated ? 0 : 1,
          duplicateCount: created.deduplicated ? 1 : 0,
          errorMessage: created.deduplicated
            ? `Deduplicated existing ticket ${item.externalTicketId}`
            : '',
          payloadSnapshot: item.rawPayloadSnapshot || JSON.stringify(item),
          actorUid: user.uid,
          actorName: userLink.displayName || user.displayName || 'Admin',
        });
        if (!created.deduplicated) {
          showNotice(`New Launchpad request queued: ${item.externalTicketId}`);
        }
        return true;
      } catch (err) {
        syncingWebhookIdsRef.current.delete(key);
        await recordSyncLog({
          sourceSystem: item.sourceSystem,
          direction:
            item.sourceSystem === 'microsoft_forms'
              ? 'forms_sync'
              : 'inbound_webhook',
          status: 'failed',
          processedCount: 0,
          duplicateCount: 0,
          errorMessage:
            err instanceof Error ? err.message : 'Failed to sync webhook item.',
          payloadSnapshot: item.rawPayloadSnapshot || JSON.stringify(item),
          actorUid: user.uid,
          actorName: userLink.displayName || user.displayName || 'Admin',
        });
        return false;
      }
    };

    const syncPendingAndConnectStream = async () => {
      let nextDelayMs = 5000;
      try {
        const token = await user.getIdToken();
        if (cancelled) return;

        await refreshStatus(token);

        const pendingResp = await fetch('/api/webhooks/pending', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const pendingCt = pendingResp.headers.get('content-type') || '';
        if (pendingResp.ok && pendingCt.includes('application/json') && !cancelled) {
          const data = (await pendingResp.json()) as {
            items?: Array<Parameters<typeof ingestItem>[0]>;
          };
          const acked: string[] = [];
          for (const item of data.items || []) {
            if (cancelled) break;
            const ok = await ingestItem(item);
            if (ok) acked.push(item.externalTicketId);
          }
          if (acked.length > 0) {
            await ackIds(token, acked);
            await refreshStatus(token);
          }
        }

        if (cancelled) return;
        streamController = new AbortController();
        const streamResp = await fetch('/api/webhooks/stream', {
          headers: { Authorization: `Bearer ${token}` },
          signal: streamController.signal,
        });
        const streamCt = streamResp.headers.get('content-type') || '';
        if (
          !streamResp.ok ||
          !streamResp.body ||
          !streamCt.includes('text/event-stream')
        ) {
          nextDelayMs = 10000;
        } else {
          const reader = streamResp.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (!cancelled) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split('\n\n');
            buffer = frames.pop() || '';

            for (const frame of frames) {
              const lines = frame.split('\n');
              let eventName = '';
              const dataLines: string[] = [];
              for (const line of lines) {
                if (line.startsWith('event:')) {
                  eventName = line.slice(6).trim();
                } else if (line.startsWith('data:')) {
                  dataLines.push(line.slice(5).trim());
                }
              }
              if (eventName === 'webhook_submission' && dataLines.length > 0) {
                try {
                  const payload = JSON.parse(dataLines.join('\n')) as Parameters<
                    typeof ingestItem
                  >[0];
                  const freshToken = await user.getIdToken();
                  const ok = await ingestItem(payload);
                  if (ok) {
                    await ackIds(freshToken, [payload.externalTicketId]);
                    await refreshStatus(freshToken);
                  }
                } catch {
                  // Ignore malformed SSE event payload
                }
              }
            }
          }
        }
      } catch {
        // Reconnect below if still active
      }

      if (!cancelled) {
        reconnectTimer = window.setTimeout(() => {
          void syncPendingAndConnectStream();
        }, nextDelayMs);
      }
    };

    void syncPendingAndConnectStream();

    return () => {
      cancelled = true;
      streamController?.abort();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
    };
  }, [authReady, user, userLink, adminUser, currentMemberIdForSub, effectiveRole]);

  // Active official tasks assigned to operational resources ONLY
  const officialTasks = useMemo(() => {
    return tasks.filter(
      (t) => isOfficialTask(t) && !managementIds.has(t.assigneeId)
    );
  }, [tasks, managementIds]);

  useEffect(() => {
    if (!authReady || !user || !userLink || isReadOnlyViewer || officialTasks.length === 0) {
      return;
    }
    const runMonitor = () => {
      void syncAutomaticTatAlerts(
        officialTasks,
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
    officialTasks,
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
    return tasks.filter((t) => {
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
  }, [tasks, managementIds, canViewAll, user?.uid, selectedMemberId, selectedType]);

  const pendingApprovalCount = useMemo(() => {
    return tasks.filter((t) => {
      if (t.status !== 'pending_approval') return false;
      if (canViewAll) return true;
      return t.requestedByUid === user?.uid || t.createdByUid === user?.uid;
    }).length;
  }, [tasks, canViewAll, user?.uid]);

  const incomingNewCount = useMemo(
    () => incomingRequests.filter((r) => r.status === 'new').length,
    [incomingRequests]
  );

  const stageCounts = useMemo(
    () => computeStageCounts(visibleTasksPool, nowMs),
    [visibleTasksPool, nowMs]
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = visibleTasksPool.filter((t) => {
      if (sourceFilter !== 'all') {
        if (sourceFilter === 'ext:microsoft_forms') {
          if (t.externalSource !== 'microsoft_forms') return false;
        } else if (sourceFilter === 'ext:hoora_launchpad') {
          if (t.externalSource !== 'hoora_launchpad') return false;
        } else if (t.source !== sourceFilter) {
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
        (t.requesterTeam || '').toLowerCase().includes(q) ||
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

  const handleStatusChange = async (task: TaskItem, nextStatus: TaskStatus) => {
    if (isReadOnlyViewer || task.status === nextStatus || !user) return;
    const completedAtMs = nextStatus === 'completed' ? Date.now() : 0;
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
    externalSource?: 'none' | 'microsoft_forms' | 'google_sheets' | 'hoora_launchpad';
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
          externalUrl:
            data.externalUrl ||
            (data.externalSource === 'microsoft_forms'
              ? MS_FORMS_OFFICIAL_URL
              : undefined),
        });

        if (convertingRequest) {
          await updateIncomingRequestStatus(
            convertingRequest.id,
            'converted',
            result.taskId
          );
          setConvertingRequest(null);
        }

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
            : activeView === 'incoming'
              ? 'Incoming Requests'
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
        incomingRequestCount={incomingNewCount}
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
                  setConvertingRequest(null);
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
            activeView !== 'incoming' &&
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
                        e.target.value as
                          | 'all'
                          | TaskSource
                          | 'ext:microsoft_forms'
                          | 'ext:hoora_launchpad'
                      )
                    }
                    aria-label="Filter by task source"
                    className="px-2.5 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-200 focus:border-yellow-500 focus:outline-none"
                  >
                    <option value="all">All Sources</option>
                    <option value="ext:microsoft_forms">Microsoft Form</option>
                    <option value="ext:hoora_launchpad">Hoora Launchpad</option>
                    <option value="allotted">Allotted by Admin</option>
                    <option value="direct_team">Direct from Other Team</option>
                    <option value="self_initiative">Self Initiative</option>
                  </select>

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
                  try {
                    await updateTaskDoc(taskId, { updateNote: note });
                    showNotice('Progress note saved.');
                  } catch (err) {
                    showError(err, 'Unable to save progress note.');
                  }
                }}
                onEditTask={(task) => {
                  if (isReadOnlyViewer) return;
                  setEditingTask(task);
                  setConvertingRequest(null);
                  setTaskModalOpen(true);
                }}
                onDeleteTask={async (taskId) => {
                  if (isReadOnlyViewer) return;
                  try {
                    await deleteTaskDoc(taskId);
                    showNotice('Task deleted.');
                  } catch (err) {
                    showError(err, 'Unable to delete task.');
                  }
                }}
                onOpenImprovement={(task) => {
                  if (!isReadOnlyViewer) setImprovementTask(task);
                }}
                onOpenAudit={(task) => setAuditTask(task)}
                onCreateTask={() => {
                  if (isReadOnlyViewer) return;
                  setEditingTask(null);
                  setConvertingRequest(null);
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
                  setConvertingRequest(null);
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

          {adminUser && activeView === 'incoming' && (
            <IncomingRequests
              requests={incomingRequests}
              syncLogs={syncLogs}
              tasks={tasks}
              members={operationalMembers}
              currentMember={operationalMembers[0] || currentMember}
              isAdmin={adminUser}
              readOnly={isReadOnlyViewer}
              integrationStatus={integrationStatus}
              onCreateIncomingRequest={async (payload) => {
                if (isReadOnlyViewer) {
                  throw new Error('Read-only accounts cannot create incoming requests.');
                }
                const res = await createIncomingRequest({
                  ...payload,
                  createdByUid: user.uid,
                });
                if (!res.deduplicated) {
                  showNotice(`Queued incoming ticket ${payload.externalTicketId}.`);
                }
                return res;
              }}
              onViewMsFormsInAllTasks={() => {
                setSelectedMemberId('all');
                setSelectedType('all');
                setPriorityFilter('all');
                setStageFilter('all');
                setSourceFilter('ext:microsoft_forms');
                setActiveView('tasks');
              }}
              onConvertRequestToTask={(req) => {
                if (isReadOnlyViewer) return;
                setEditingTask(null);
                setConvertingRequest(req);
                setTaskModalOpen(true);
              }}
              onDismissRequest={async (requestId) => {
                if (isReadOnlyViewer) return;
                try {
                  await updateIncomingRequestStatus(requestId, 'dismissed');
                  showNotice('Incoming request dismissed.');
                } catch (err) {
                  showError(err, 'Unable to dismiss incoming request.');
                }
              }}
              onRecordSyncLog={async (input) => {
                if (isReadOnlyViewer) return;
                await recordSyncLog({
                  ...input,
                  actorUid: user.uid,
                  actorName: currentMember.name,
                });
              }}
              onRetrySyncLog={async (log) => {
                if (isReadOnlyViewer) return;
                try {
                  if (log.sourceSystem === 'hoora_launchpad') {
                    const parsed = normalizeLaunchpadWebhookPayload(
                      log.payloadSnapshot,
                      incomingRequests,
                      tasks
                    );
                    if (!parsed.ok) {
                      const errMsg = 'error' in parsed ? parsed.error : 'Invalid payload.';
                      await updateSyncLogRetry(log, {
                        status: 'failed',
                        processedCount: 0,
                        duplicateCount: 0,
                        errorMessage: errMsg,
                      });
                      showError(new Error(errMsg), 'Retry failed.');
                      return;
                    }
                    if (parsed.duplicateReason) {
                      await updateSyncLogRetry(log, {
                        status: 'partial',
                        processedCount: 0,
                        duplicateCount: 1,
                        errorMessage: parsed.duplicateReason,
                      });
                      showNotice(parsed.duplicateReason);
                      return;
                    }
                    const created = await createIncomingRequest({
                      ...parsed.ticket,
                      createdByUid: user.uid,
                    });
                    await updateSyncLogRetry(log, {
                      status: created.deduplicated ? 'partial' : 'success',
                      processedCount: created.deduplicated ? 0 : 1,
                      duplicateCount: created.deduplicated ? 1 : 0,
                      errorMessage: created.deduplicated
                        ? `Deduplicated existing ticket ${parsed.ticket.externalTicketId}`
                        : '',
                    });
                    showNotice(
                      created.deduplicated
                        ? `Deduplicated ${parsed.ticket.externalTicketId}.`
                        : `Retried and queued ${parsed.ticket.externalTicketId}.`
                    );
                  } else if (log.sourceSystem === 'microsoft_forms') {
                    const parsed = normalizeMicrosoftFormsPayload(
                      log.payloadSnapshot,
                      tasks
                    );
                    if (!parsed.ok) {
                      const errMsg = 'error' in parsed ? parsed.error : 'Invalid form payload.';
                      await updateSyncLogRetry(log, {
                        status: 'failed',
                        processedCount: 0,
                        duplicateCount: 0,
                        errorMessage: errMsg,
                      });
                      showError(new Error(errMsg), 'Retry failed.');
                      return;
                    }
                    if (parsed.duplicateReason) {
                      await updateSyncLogRetry(log, {
                        status: 'partial',
                        processedCount: 0,
                        duplicateCount: 1,
                        errorMessage: parsed.duplicateReason,
                      });
                      showNotice(parsed.duplicateReason);
                      return;
                    }
                    const res = await createUnassignedTaskFromExternal({
                      taskCode: nextTaskCode(),
                      externalTicketId: parsed.task.externalTicketId,
                      externalSource: 'microsoft_forms',
                      title: parsed.task.title,
                      description: parsed.task.description,
                      taskType: parsed.task.taskType,
                      priority: parsed.task.priority,
                      tatLabel: parsed.task.tatLabel,
                      tatDeadlineMs: parsed.task.tatDeadlineMs,
                      submittedAtMs: parsed.task.submittedAtMs,
                      externalUrl: parsed.task.externalUrl,
                      requesterName: parsed.task.requesterName,
                      requesterTeam: parsed.task.requesterTeam,
                      submittedResponseSummary: parsed.task.submittedResponseSummary,
                      actorUid: user.uid,
                      actorMemberId: currentMember.id,
                      actorName: currentMember.name,
                      actorRole: effectiveRole,
                    });
                    await updateSyncLogRetry(log, {
                      status: res.deduplicated ? 'partial' : 'success',
                      processedCount: res.deduplicated ? 0 : 1,
                      duplicateCount: res.deduplicated ? 1 : 0,
                      errorMessage: res.deduplicated
                        ? `Deduplicated existing submission ${parsed.task.externalTicketId}`
                        : '',
                    });
                    showNotice(
                      res.deduplicated
                        ? `Deduplicated ${parsed.task.externalTicketId}.`
                        : `Retried and synced ${parsed.task.externalTicketId} to All Tasks.`
                    );
                  }
                } catch (err) {
                  await updateSyncLogRetry(log, {
                    status: 'failed',
                    processedCount: 0,
                    duplicateCount: 0,
                    errorMessage:
                      err instanceof Error ? err.message : 'Retry sync failed.',
                  });
                  showError(err, 'Retry sync failed.');
                }
              }}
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
        prefillData={
          convertingRequest
            ? {
                title: convertingRequest.title,
                description: convertingRequest.description,
                taskType: convertingRequest.suggestedTaskType,
                priority: convertingRequest.priority,
                tatLabel: convertingRequest.suggestedTatLabel,
                externalTicketId: convertingRequest.externalTicketId,
                externalUrl: convertingRequest.ticketUrl,
                externalSource:
                  convertingRequest.sourceSystem === 'microsoft_forms'
                    ? 'microsoft_forms'
                    : convertingRequest.sourceSystem === 'google_sheets'
                      ? 'google_sheets'
                      : 'hoora_launchpad',
              }
            : null
        }
        members={operationalMembers}
        isAdmin={adminUser}
        currentMember={currentMember}
        onClose={() => {
          setTaskModalOpen(false);
          setEditingTask(null);
          setConvertingRequest(null);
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
    </div>
  );
}
