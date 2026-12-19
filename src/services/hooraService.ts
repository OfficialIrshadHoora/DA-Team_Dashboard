import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  buildFirestoreErrorInfo,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  AppNotification,
  ApprovalStatus,
  AuditAction,
  ExternalSource,
  IncomingAnalyticsRequest,
  IntegrationSyncLog,
  InvitationStatus,
  NotificationType,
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
} from '../types';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  formatDeadline,
  formatDurationCompact,
  isLegacyRemovedMember,
  isNonOperationalRole,
  isReadOnlyRole,
  isSuperAdminEmail,
  isTaskApproachingDeadline,
  isTaskEscalated,
  isTaskOverdue,
  isValidEmail,
  normalizeTaskPriority,
  ROLE_META,
  SUPER_ADMIN_DESIGNATION,
  SUPER_ADMIN_MEMBER_ID,
  SUPER_ADMIN_OFFICIAL_EMAIL,
} from '../utils/taskHelpers';

const WORKSPACE_ID = 'hoora-tech';
const DEFAULT_ADMIN_MEMBER_ID = SUPER_ADMIN_MEMBER_ID;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

function makeDocId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function logFirestoreListenerError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  onError?: (message: string) => void
): void {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Listener Error: ', JSON.stringify(errInfo));
  onError?.(errInfo.error);
}

function generateSecureInviteToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
  let out = 'inv_';
  for (let i = 0; i < bytes.length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function resolveAdminMemberId(members: TeamMember[]): string {
  return (
    members.find((m) => m.id === DEFAULT_ADMIN_MEMBER_ID)?.id ||
    members.find((m) => m.role === 'admin')?.id ||
    DEFAULT_ADMIN_MEMBER_ID
  );
}

export async function fetchUserLink(uid: string): Promise<UserLink | null> {
  const path = `userLinks/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'userLinks', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      uid: String(d.uid),
      workspaceId: String(d.workspaceId),
      memberId: String(d.memberId),
      role: (d.role as UserRole) || 'resource',
      displayName: String(d.displayName),
      inviteToken: d.inviteToken ? String(d.inviteToken) : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function checkAdminBootstrapEligibility(user: User): Promise<boolean> {
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    if (adminSnap.exists()) return true;
  } catch {
    // Continue to server check
  }
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/auth/admin-eligibility', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { canBootstrapAdmin?: boolean };
    return Boolean(body.canBootstrapAdmin);
  } catch {
    return false;
  }
}

function resolveSuperAdminInternalEmail(userEmail?: string | null): string {
  const clean = (userEmail || '').trim().toLowerCase();
  return isValidEmail(clean) ? clean : SUPER_ADMIN_OFFICIAL_EMAIL;
}

export async function syncSuperAdminProfile(user: User): Promise<void> {
  const memberRef = doc(db, 'members', DEFAULT_ADMIN_MEMBER_ID);
  const contactRef = doc(db, 'memberContacts', DEFAULT_ADMIN_MEMBER_ID);
  const targetEmail = resolveSuperAdminInternalEmail(user.email);

  try {
    const memberSnap = await getDoc(memberRef);
    if (memberSnap.exists()) {
      const data = memberSnap.data();
      if (
        data.designation !== SUPER_ADMIN_DESIGNATION ||
        data.role !== 'admin' ||
        data.linkedUid !== user.uid ||
        data.active !== true
      ) {
        await updateDoc(memberRef, {
          role: 'admin',
          designation: SUPER_ADMIN_DESIGNATION,
          linkedUid: user.uid,
          active: true,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const contactSnap = await getDoc(contactRef);
    if (
      !contactSnap.exists() ||
      contactSnap.data().linkedUid !== user.uid ||
      !isValidEmail(String(contactSnap.data().email || ''))
    ) {
      await setDoc(contactRef, {
        memberId: DEFAULT_ADMIN_MEMBER_ID,
        linkedUid: user.uid,
        email: targetEmail,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    console.warn('Super Admin profile sync skipped:', error);
  }
}

export async function ensureAdminSetup(user: User): Promise<UserLink> {
  const memberId = DEFAULT_ADMIN_MEMBER_ID;
  const displayName =
    (user.displayName || 'Workspace Super Admin').trim().slice(0, 100) ||
    'Workspace Super Admin';
  const officialEmail = resolveSuperAdminInternalEmail(user.email);

  // Ensure /admins/{uid} marker exists
  const adminRef = doc(db, 'admins', user.uid);
  try {
    const adminSnap = await getDoc(adminRef);
    if (!adminSnap.exists() && user.email) {
      await setDoc(adminRef, {
        uid: user.uid,
        workspaceId: WORKSPACE_ID,
        email: user.email.trim().toLowerCase().slice(0, 200),
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `admins/${user.uid}`);
  }

  const memberRef = doc(db, 'members', memberId);
  let resolvedName = displayName;
  try {
    const memberSnap = await getDoc(memberRef);
    if (!memberSnap.exists()) {
      await setDoc(memberRef, {
        workspaceId: WORKSPACE_ID,
        name: displayName,
        role: 'admin',
        designation: SUPER_ADMIN_DESIGNATION,
        linkedUid: user.uid,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = memberSnap.data();
      resolvedName = String(data.name || displayName).slice(0, 100);
      if (
        data.linkedUid !== user.uid ||
        data.role !== 'admin' ||
        data.designation !== SUPER_ADMIN_DESIGNATION
      ) {
        await updateDoc(memberRef, {
          linkedUid: user.uid,
          role: 'admin',
          designation: SUPER_ADMIN_DESIGNATION,
          active: true,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `members/${memberId}`);
  }

  try {
    await setDoc(doc(db, 'memberContacts', memberId), {
      memberId,
      linkedUid: user.uid,
      email: officialEmail,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `memberContacts/${memberId}`);
  }

  const linkRef = doc(db, 'userLinks', user.uid);
  try {
    const existingLink = await getDoc(linkRef);
    if (!existingLink.exists()) {
      await setDoc(linkRef, {
        uid: user.uid,
        workspaceId: WORKSPACE_ID,
        memberId,
        role: 'admin',
        displayName: resolvedName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existingLink.data().role !== 'admin' || existingLink.data().memberId !== memberId) {
      await updateDoc(linkRef, {
        memberId,
        role: 'admin',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userLinks/${user.uid}`);
  }

  return {
    uid: user.uid,
    workspaceId: WORKSPACE_ID,
    memberId,
    role: 'admin',
    displayName: resolvedName,
  };
}

/**
 * One-time safe cleanup removing legacy hardcoded sample/demo roster profiles
 * without touching historical tasks or audit logs.
 */
export async function cleanupRemovedDemoProfiles(
  members: TeamMember[]
): Promise<number> {
  const targets = members.filter(
    (m) => isLegacyRemovedMember(m) && !m.linkedUid
  );
  if (targets.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    targets.forEach((m) => {
      batch.delete(doc(db, 'members', m.id));
      batch.delete(doc(db, 'memberContacts', m.id));
      if (m.linkedUid) {
        batch.delete(doc(db, 'userLinks', m.linkedUid));
      }
    });
    await batch.commit();
    return targets.length;
  } catch (error) {
    console.warn('Legacy demo profile cleanup skipped or partial:', error);
    return 0;
  }
}

export async function reconcileAcceptedInvitations(
  invitations: TeamInvitation[],
  members: TeamMember[]
): Promise<number> {
  let restoredCount = 0;

  for (const inv of invitations) {
    if (
      inv.status !== 'accepted' ||
      !inv.memberId ||
      !inv.acceptedByUid ||
      !isValidEmail(inv.email) ||
      isSuperAdminEmail(inv.email) ||
      inv.memberId === DEFAULT_ADMIN_MEMBER_ID
    ) {
      continue;
    }

    const existing = members.find((m) => m.id === inv.memberId);
    if (
      existing &&
      existing.active === true &&
      existing.linkedUid === inv.acceptedByUid
    ) {
      continue;
    }

    try {
      // Do not resurrect a member who was explicitly removed by an Admin
      const removalLogsSnap = await getDocs(
        query(
          collection(db, 'taskAuditLogs'),
          where('workspaceId', '==', WORKSPACE_ID),
          where('taskId', '==', inv.memberId),
          limit(10)
        )
      );
      const wasExplicitlyRemoved = removalLogsSnap.docs.some((d) => {
        const data = d.data();
        return data.action === 'member_removed' && data.toStatus === 'removed';
      });
      if (wasExplicitlyRemoved) continue;

      const memberRef = doc(db, 'members', inv.memberId);
      const userLinkRef = doc(db, 'userLinks', inv.acceptedByUid);
      const [memberSnap, userLinkSnap] = await Promise.all([
        getDoc(memberRef),
        getDoc(userLinkRef),
      ]);

      if (
        memberSnap.exists() &&
        memberSnap.data().active === true &&
        memberSnap.data().linkedUid === inv.acceptedByUid &&
        userLinkSnap.exists()
      ) {
        continue;
      }

      const safeRole: SelectableTeamRole =
        inv.role === 'admin' ? 'admin' : 'resource';
      const cleanName = (inv.name || 'Team Member').trim().slice(0, 100);
      const cleanDesignation = (inv.designation || 'Data Analyst').trim().slice(0, 100);
      const cleanEmail = inv.email.trim().toLowerCase().slice(0, 200);

      const batch = writeBatch(db);
      if (!memberSnap.exists()) {
        batch.set(memberRef, {
          workspaceId: WORKSPACE_ID,
          name: cleanName,
          role: safeRole,
          designation: /super\s*admin/i.test(cleanDesignation)
            ? 'Data Analyst'
            : cleanDesignation,
          linkedUid: inv.acceptedByUid,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(memberRef, {
          linkedUid: inv.acceptedByUid,
          active: true,
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(doc(db, 'memberContacts', inv.memberId), {
        memberId: inv.memberId,
        linkedUid: inv.acceptedByUid,
        email: cleanEmail,
        updatedAt: serverTimestamp(),
      });

      if (!userLinkSnap.exists()) {
        batch.set(userLinkRef, {
          uid: inv.acceptedByUid,
          workspaceId: WORKSPACE_ID,
          memberId: inv.memberId,
          role: safeRole,
          displayName: cleanName,
          inviteToken: inv.token,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      restoredCount += 1;
    } catch (error) {
      console.warn(`Unable to reconcile accepted member ${inv.memberId}:`, error);
    }
  }

  return restoredCount;
}

export function subscribeInvitations(
  isAdmin: boolean,
  onData: (invitations: TeamInvitation[]) => void,
  onError?: (message: string) => void
): () => void {
  if (!isAdmin) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'invitations'),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: TeamInvitation[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          token: String(data.token || d.id),
          workspaceId: String(data.workspaceId),
          memberId: String(data.memberId),
          name: String(data.name),
          email: String(data.email),
          designation: String(data.designation || 'Data Analyst'),
          role: (data.role as SelectableTeamRole) || 'resource',
          status: (data.status as InvitationStatus) || 'pending',
          invitedByUid: String(data.invitedByUid || ''),
          invitedByName: String(data.invitedByName || 'Admin'),
          expiresAtMs: Number(data.expiresAtMs || 0),
          sentAtMs: Number(data.sentAtMs || 0),
          acceptedByUid: String(data.acceptedByUid || ''),
          acceptedAtMs: Number(data.acceptedAtMs || 0),
          createdAtMs: Number(data.createdAtMs || toMillis(data.createdAt)),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'invitations', onError);
    }
  );
}

export async function createInvitation(
  input: {
    name: string;
    designation: string;
    email: string;
    role: SelectableTeamRole;
  },
  actorContext: {
    uid: string;
    memberId: string;
    name: string;
    role: UserRole;
  }
): Promise<TeamInvitation> {
  const cleanName = input.name.trim().slice(0, 100);
  const cleanEmail = input.email.trim().toLowerCase().slice(0, 200);
  const hasEmail = cleanEmail.length > 0;
  const cleanDesignation = (input.designation.trim() || 'Data Analyst').slice(0, 100);
  const safeRole: SelectableTeamRole =
    input.role === 'admin' ? 'admin' : 'resource';

  if (!cleanName) {
    throw new Error('A valid full name is required.');
  }
  if (hasEmail && !isValidEmail(cleanEmail)) {
    throw new Error('Enter a valid email address, or leave it blank for an approval link.');
  }
  if (hasEmail && isSuperAdminEmail(cleanEmail)) {
    throw new Error('This email address is reserved for the Super Admin account.');
  }
  if (/super\s*admin/i.test(cleanDesignation)) {
    throw new Error('There can only be one Super Admin in the workspace.');
  }

  try {
    if (hasEmail) {
      const existingContactQ = query(
        collection(db, 'memberContacts'),
        where('email', '==', cleanEmail),
        limit(1)
      );
      const existingContactSnap = await getDocs(existingContactQ);
      if (!existingContactSnap.empty) {
        const existingMemberId = String(
          existingContactSnap.docs[0].data().memberId || existingContactSnap.docs[0].id
        );
        const existingMemberSnap = await getDoc(doc(db, 'members', existingMemberId));
        if (existingMemberSnap.exists() && existingMemberSnap.data().linkedUid) {
          throw new Error(`An active team member with email "${cleanEmail}" already exists.`);
        }
      }
    }

    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    const memberId = `mem_${slug || 'member'}_${Date.now().toString(36)}`;
    const token = generateSecureInviteToken();
    const now = Date.now();
    const expiresAtMs = now + INVITE_TTL_MS;

    const batch = writeBatch(db);

    batch.set(doc(db, 'members', memberId), {
      workspaceId: WORKSPACE_ID,
      name: cleanName,
      role: safeRole,
      designation: cleanDesignation,
      linkedUid: '',
      active: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (hasEmail) {
      batch.set(doc(db, 'memberContacts', memberId), {
        memberId,
        linkedUid: '',
        email: cleanEmail,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'invitations', token), {
      token,
      workspaceId: WORKSPACE_ID,
      memberId,
      name: cleanName,
      email: cleanEmail,
      designation: cleanDesignation,
      role: safeRole,
      status: 'pending',
      invitedByUid: actorContext.uid,
      invitedByName: actorContext.name.slice(0, 100) || 'Admin',
      expiresAtMs,
      expiresAt: Timestamp.fromMillis(expiresAtMs),
      sentAtMs: 0,
      acceptedByUid: '',
      acceptedAtMs: 0,
      createdAtMs: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    addAuditLogToBatch(
      batch,
      {
        taskId: memberId,
        taskCode: 'INVITE',
        taskTitle: cleanName,
        action: 'member_added',
        actorUid: actorContext.uid,
        actorMemberId: actorContext.memberId,
        actorName: actorContext.name,
        actorRole: actorContext.role,
        intendedAssigneeId: memberId,
        intendedAssigneeName: cleanName,
        fromStatus: '',
        toStatus: safeRole,
        note: hasEmail
          ? `Issued single-use ${ROLE_META[safeRole].label} invitation for ${cleanName} (${cleanEmail})`
          : `Issued open approval-link ${ROLE_META[safeRole].label} invitation for ${cleanName}`,
      },
      now
    );

    await batch.commit();

    return {
      token,
      workspaceId: WORKSPACE_ID,
      memberId,
      name: cleanName,
      email: cleanEmail,
      designation: cleanDesignation,
      role: safeRole,
      status: 'pending',
      invitedByUid: actorContext.uid,
      invitedByName: actorContext.name,
      expiresAtMs,
      sentAtMs: 0,
      acceptedByUid: '',
      acceptedAtMs: 0,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('already exists') || error.message.includes('valid full name') || error.message.includes('valid email'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `invitations/${cleanEmail || cleanName}`);
  }
}

export async function revokeInvitation(
  invite: TeamInvitation,
  actorContext: {
    uid: string;
    memberId: string;
    name: string;
    role: UserRole;
  }
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invitations', invite.token), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });

    const memberSnap = await getDoc(doc(db, 'members', invite.memberId));
    if (memberSnap.exists() && !memberSnap.data().linkedUid) {
      batch.delete(doc(db, 'members', invite.memberId));
      const contactSnap = await getDoc(doc(db, 'memberContacts', invite.memberId));
      if (contactSnap.exists()) {
        batch.delete(doc(db, 'memberContacts', invite.memberId));
      }
    }

    addAuditLogToBatch(
      batch,
      {
        taskId: invite.memberId,
        taskCode: 'INVITE',
        taskTitle: invite.name,
        action: 'member_removed',
        actorUid: actorContext.uid,
        actorMemberId: actorContext.memberId,
        actorName: actorContext.name,
        actorRole: actorContext.role,
        intendedAssigneeId: invite.memberId,
        intendedAssigneeName: invite.name,
        fromStatus: invite.status,
        toStatus: 'revoked',
        note: invite.email
          ? `Revoked invitation for ${invite.name} (${invite.email})`
          : `Revoked open approval-link invitation for ${invite.name}`,
      },
      Date.now()
    );

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `invitations/${invite.token}`);
  }
}

function mapInvitationDoc(
  id: string,
  data: Record<string, unknown>
): TeamInvitation {
  return {
    token: String(data.token || id),
    workspaceId: String(data.workspaceId),
    memberId: String(data.memberId),
    name: String(data.name),
    email: String(data.email),
    designation: String(data.designation || 'Data Analyst'),
    role: (data.role as SelectableTeamRole) || 'resource',
    status: (data.status as InvitationStatus) || 'pending',
    invitedByUid: String(data.invitedByUid || ''),
    invitedByName: String(data.invitedByName || 'Admin'),
    expiresAtMs: Number(data.expiresAtMs || 0),
    sentAtMs: Number(data.sentAtMs || 0),
    acceptedByUid: String(data.acceptedByUid || ''),
    acceptedAtMs: Number(data.acceptedAtMs || 0),
    createdAtMs: Number(data.createdAtMs || toMillis(data.createdAt)),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

export async function fetchPendingInvitationForEmail(
  email?: string | null
): Promise<TeamInvitation | null> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) return null;
  try {
    const q = query(
      collection(db, 'invitations'),
      where('workspaceId', '==', WORKSPACE_ID),
      where('email', '==', cleanEmail),
      limit(10)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const now = Date.now();
    const active = snap.docs
      .map((d) => mapInvitationDoc(d.id, d.data() as Record<string, unknown>))
      .filter(
        (inv) =>
          (inv.status === 'pending' || inv.status === 'sent') &&
          (inv.expiresAtMs === 0 || inv.expiresAtMs > now)
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
    return active[0] || null;
  } catch {
    return null;
  }
}

export async function fetchClaimedInvitationForUid(
  uid?: string | null
): Promise<TeamInvitation | null> {
  if (!uid) return null;
  try {
    const q = query(
      collection(db, 'invitations'),
      where('workspaceId', '==', WORKSPACE_ID),
      where('acceptedByUid', '==', uid),
      limit(10)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const claimed = snap.docs
      .map((d) => mapInvitationDoc(d.id, d.data() as Record<string, unknown>))
      .filter((inv) => inv.status === 'claimed')
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return claimed[0] || null;
  } catch {
    return null;
  }
}

export async function fetchInvitationForUser(
  token: string
): Promise<{ invitation: TeamInvitation | null; errorReason?: string }> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return { invitation: null, errorReason: 'Missing invitation token.' };
  }
  try {
    const snap = await getDoc(doc(db, 'invitations', cleanToken));
    if (!snap.exists()) {
      return { invitation: null, errorReason: 'This invitation link does not exist or has expired.' };
    }
    const invite = mapInvitationDoc(snap.id, snap.data() as Record<string, unknown>);
    return { invitation: invite };
  } catch {
    return {
      invitation: null,
      errorReason:
        'This invitation link has already been claimed or is restricted to another Google account.',
    };
  }
}

export async function claimOpenInvitation(
  user: User,
  invite: TeamInvitation
): Promise<TeamInvitation> {
  if (!user.emailVerified || !user.email || !isValidEmail(user.email)) {
    throw new Error('A verified Google account email is required to claim an invitation.');
  }
  if (isSuperAdminEmail(user.email)) {
    throw new Error('Super Admin accounts do not need to claim an invitation.');
  }
  if (invite.email.trim().length > 0) {
    throw new Error('This invitation requires matching the invited email directly.');
  }
  if (invite.status !== 'pending' && invite.status !== 'sent') {
    throw new Error(`This invitation is ${invite.status} and cannot be claimed.`);
  }
  if (invite.expiresAtMs > 0 && Date.now() >= invite.expiresAtMs) {
    throw new Error('This invitation link has expired. Ask the Workspace Admin for a new invitation.');
  }

  const cleanEmail = user.email.trim().toLowerCase().slice(0, 200);
  const now = Date.now();
  try {
    await updateDoc(doc(db, 'invitations', invite.token), {
      status: 'claimed',
      email: cleanEmail,
      acceptedByUid: user.uid,
      acceptedAtMs: now,
      updatedAt: serverTimestamp(),
    });
    return {
      ...invite,
      status: 'claimed',
      email: cleanEmail,
      acceptedByUid: user.uid,
      acceptedAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      throw new Error('This invitation link has already been claimed or is no longer active.');
    }
    handleFirestoreError(error, OperationType.UPDATE, `invitations/${invite.token}`);
  }
}

export async function approveClaimedInvitation(
  invite: TeamInvitation,
  actorContext: {
    uid: string;
    memberId: string;
    name: string;
    role: UserRole;
  }
): Promise<void> {
  if (invite.status !== 'claimed' || !invite.acceptedByUid || !isValidEmail(invite.email)) {
    throw new Error('Only a claimed invitation with a verified Google email can be approved.');
  }
  const cleanEmail = invite.email.trim().toLowerCase().slice(0, 200);
  if (isSuperAdminEmail(cleanEmail)) {
    throw new Error('This email address is reserved for the Super Admin account.');
  }

  try {
    const [memberSnap, userLinkSnap] = await Promise.all([
      getDoc(doc(db, 'members', invite.memberId)),
      getDoc(doc(db, 'userLinks', invite.acceptedByUid)),
    ]);

    const batch = writeBatch(db);
    batch.update(doc(db, 'invitations', invite.token), {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });

    if (memberSnap.exists()) {
      batch.update(doc(db, 'members', invite.memberId), {
        linkedUid: invite.acceptedByUid,
        active: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'members', invite.memberId), {
        workspaceId: WORKSPACE_ID,
        name: invite.name.slice(0, 100),
        role: invite.role,
        designation: invite.designation.slice(0, 100),
        linkedUid: invite.acceptedByUid,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'memberContacts', invite.memberId), {
      memberId: invite.memberId,
      linkedUid: invite.acceptedByUid,
      email: cleanEmail,
      updatedAt: serverTimestamp(),
    });

    if (!userLinkSnap.exists()) {
      batch.set(doc(db, 'userLinks', invite.acceptedByUid), {
        uid: invite.acceptedByUid,
        workspaceId: WORKSPACE_ID,
        memberId: invite.memberId,
        role: invite.role,
        displayName: invite.name.slice(0, 100),
        inviteToken: invite.token,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    addAuditLogToBatch(
      batch,
      {
        taskId: invite.memberId,
        taskCode: 'TEAM',
        taskTitle: invite.name,
        action: 'member_added',
        actorUid: actorContext.uid,
        actorMemberId: actorContext.memberId,
        actorName: actorContext.name,
        actorRole: actorContext.role,
        intendedAssigneeId: invite.memberId,
        intendedAssigneeName: invite.name,
        fromStatus: 'claimed',
        toStatus: 'accepted',
        note: `Approved workspace access for ${invite.name} (${cleanEmail}) as ${ROLE_META[invite.role]?.label || invite.role}`,
      },
      Date.now()
    );

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `invitations/${invite.token}`);
  }
}

export async function acceptInvitation(
  user: User,
  invite: TeamInvitation
): Promise<UserLink> {
  if (!user.emailVerified || !user.email || !isValidEmail(user.email)) {
    throw new Error('A verified Google account email is required to accept an invitation.');
  }
  if (!invite.email || user.email.trim().toLowerCase() !== invite.email.trim().toLowerCase()) {
    throw new Error(`Please sign in with ${invite.email || 'your invited email'} to accept this invitation.`);
  }
  if (invite.status !== 'pending' && invite.status !== 'sent') {
    throw new Error(`This invitation is ${invite.status} and cannot be used.`);
  }
  if (invite.expiresAtMs > 0 && Date.now() >= invite.expiresAtMs) {
    throw new Error('This invitation link has expired. Ask the Workspace Admin for a new invitation.');
  }

  const now = Date.now();
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invitations', invite.token), {
      status: 'accepted',
      acceptedByUid: user.uid,
      acceptedAtMs: now,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'members', invite.memberId), {
      linkedUid: user.uid,
      active: true,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'memberContacts', invite.memberId), {
      linkedUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'userLinks', user.uid), {
      uid: user.uid,
      workspaceId: WORKSPACE_ID,
      memberId: invite.memberId,
      role: invite.role,
      displayName: invite.name,
      inviteToken: invite.token,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    return {
      uid: user.uid,
      workspaceId: WORKSPACE_ID,
      memberId: invite.memberId,
      role: invite.role,
      displayName: invite.name,
      inviteToken: invite.token,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `invitations/${invite.token}`);
  }
}

export function subscribeMembers(
  onData: (members: TeamMember[]) => void,
  onError?: (message: string) => void
): () => void {
  const q = query(
    collection(db, 'members'),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(100)
  );
  const roleRank: Record<UserRole, number> = {
    admin: 0,
    director: 1,
    manager: 2,
    supervisor: 3,
    resource: 4,
  };
  return onSnapshot(
    q,
    (snap) => {
      const list: TeamMember[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: String(data.workspaceId),
          name: String(data.name),
          role: (data.role as UserRole) || 'resource',
          designation: String(data.designation),
          linkedUid: String(data.linkedUid || ''),
          active: Boolean(data.active),
        };
      });
      list.sort((a, b) => {
        const diff = (roleRank[a.role] ?? 3) - (roleRank[b.role] ?? 3);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
      });
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'members', onError);
    }
  );
}

export function subscribeMemberContacts(
  canViewAll: boolean,
  onData: (emailByMemberId: Record<string, string>) => void,
  onError?: (message: string) => void
): () => void {
  if (!canViewAll) {
    onData({});
    return () => {};
  }
  const q = query(collection(db, 'memberContacts'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, string> = {};
      snap.docs.forEach((d) => {
        const data = d.data();
        const mId = String(data.memberId || '');
        const email = String(data.email || '');
        if (mId && email && mId !== DEFAULT_ADMIN_MEMBER_ID && !isSuperAdminEmail(email)) {
          map[mId] = email;
        }
      });
      onData(map);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'memberContacts', onError);
    }
  );
}

export function subscribeTasks(
  onData: (tasks: TaskItem[]) => void,
  onError?: (message: string) => void
): () => void {
  const q = query(
    collection(db, 'tasks'),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: TaskItem[] = snap.docs.map((d) => {
        const data = d.data();
        const status = (data.status as TaskStatus) || 'allotted';
        const approvalStatus: ApprovalStatus =
          (data.approvalStatus as ApprovalStatus) ||
          (status === 'pending_approval'
            ? 'pending_approval'
            : status === 'rejected'
              ? 'rejected'
              : status === 'approved'
                ? 'approved'
                : 'not_required');

        return {
          id: d.id,
          workspaceId: String(data.workspaceId),
          taskCode: String(data.taskCode),
          title: String(data.title),
          description: String(data.description || ''),
          taskType: (data.taskType as TaskType) || 'regular',
          source: (data.source as TaskSource) || 'allotted',
          priority: normalizeTaskPriority(data.priority),
          status,
          approvalStatus,
          assigneeId: String(data.assigneeId || ''),
          assigneeName: String(data.assigneeName || ''),
          intendedAssigneeId: String(data.intendedAssigneeId || data.assigneeId || ''),
          intendedAssigneeName: String(
            data.intendedAssigneeName || data.assigneeName || ''
          ),
          allottedByName: String(data.allottedByName || ''),
          createdByUid: String(data.createdByUid || ''),
          requestedByUid: String(data.requestedByUid || data.createdByUid || ''),
          requestedByMemberId: String(data.requestedByMemberId || ''),
          requestedByName: String(data.requestedByName || data.allottedByName || ''),
          requestedByRole: (data.requestedByRole as UserRole) || 'resource',
          submittedAtMs: Number(data.submittedAtMs || toMillis(data.createdAt)),
          reviewedByUid: String(data.reviewedByUid || ''),
          reviewedByName: String(data.reviewedByName || ''),
          reviewedAtMs: Number(data.reviewedAtMs || 0),
          rejectionReason: String(data.rejectionReason || ''),
          tatLabel: String(data.tatLabel || ''),
          tatDeadlineMs: Number(data.tatDeadlineMs || 0),
          updateNote: String(data.updateNote || ''),
          delayReason: String(data.delayReason || ''),
          improvementNote: String(data.improvementNote || ''),
          completedAtMs: Number(data.completedAtMs || 0),
          externalSource: (data.externalSource as ExternalSource) || 'none',
          externalTicketId: String(data.externalTicketId || ''),
          externalUrl: String(data.externalUrl || ''),
          requesterName: String(data.requesterName || ''),
          requesterTeam: String(data.requesterTeam || ''),
          submittedResponseSummary: String(data.submittedResponseSummary || ''),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'tasks', onError);
    }
  );
}

export function subscribeTaskAuditLogs(
  isAdmin: boolean,
  onData: (logs: Array<TaskAuditLog>) => void,
  onError?: (message: string) => void
): () => void {
  if (!isAdmin) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'taskAuditLogs'),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: TaskAuditLog[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: String(data.workspaceId),
          taskId: String(data.taskId),
          taskCode: String(data.taskCode),
          taskTitle: String(data.taskTitle),
          action: data.action as AuditAction,
          actorUid: String(data.actorUid),
          actorMemberId: String(data.actorMemberId),
          actorName: String(data.actorName),
          actorRole: (data.actorRole as UserRole) || 'resource',
          intendedAssigneeId: String(data.intendedAssigneeId || ''),
          intendedAssigneeName: String(data.intendedAssigneeName || ''),
          fromStatus: String(data.fromStatus || ''),
          toStatus: String(data.toStatus || ''),
          note: String(data.note || ''),
          timestampMs: Number(data.timestampMs || toMillis(data.createdAt)),
        };
      });
      list.sort((a, b) => b.timestampMs - a.timestampMs);
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'taskAuditLogs', onError);
    }
  );
}

export function subscribeNotifications(
  memberId: string,
  onData: (notifications: AppNotification[]) => void,
  onError?: (message: string) => void
): () => void {
  if (!memberId) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'notifications'),
    where('workspaceId', '==', WORKSPACE_ID),
    where('recipientMemberId', '==', memberId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: AppNotification[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: String(data.workspaceId),
          recipientMemberId: String(data.recipientMemberId),
          type: data.type as NotificationType,
          taskId: String(data.taskId),
          taskCode: String(data.taskCode),
          title: String(data.title),
          message: String(data.message),
          actorName: String(data.actorName),
          read: Boolean(data.read),
          createdAtMs: Number(data.createdAtMs || toMillis(data.createdAt)),
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'notifications', onError);
    }
  );
}

export function subscribeIncomingRequests(
  isAdmin: boolean,
  onData: (requests: IncomingAnalyticsRequest[]) => void,
  onError?: (message: string) => void
): () => void {
  if (!isAdmin) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'incomingRequests'),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: IncomingAnalyticsRequest[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: String(data.workspaceId),
          externalTicketId: String(data.externalTicketId),
          sourceSystem:
            (data.sourceSystem as
              | 'hoora_launchpad'
              | 'microsoft_forms'
              | 'google_sheets') || 'hoora_launchpad',
          title: String(data.title),
          description: String(data.description || ''),
          requesterName: String(data.requesterName || ''),
          requesterTeam: String(data.requesterTeam || ''),
          priority: normalizeTaskPriority(data.priority),
          ticketUrl: String(data.ticketUrl || ''),
          suggestedTaskType: (data.suggestedTaskType as TaskType) || 'regular',
          suggestedTatLabel: String(data.suggestedTatLabel || '4 Hours'),
          status: (data.status as IncomingAnalyticsRequest['status']) || 'new',
          convertedTaskId: String(data.convertedTaskId || ''),
          createdByUid: String(data.createdByUid || ''),
          createdAtMs: Number(data.createdAtMs || toMillis(data.createdAt)),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'incomingRequests', onError);
    }
  );
}

export async function migrateUrgentPrioritiesToHigh(): Promise<number> {
  let updatedCount = 0;
  try {
    const taskQ = query(
      collection(db, 'tasks'),
      where('workspaceId', '==', WORKSPACE_ID),
      where('priority', 'in', ['urgent', 'critical'])
    );
    const taskSnap = await getDocs(taskQ);

    const reqQ = query(
      collection(db, 'incomingRequests'),
      where('workspaceId', '==', WORKSPACE_ID),
      where('priority', 'in', ['urgent', 'critical'])
    );
    const reqSnap = await getDocs(reqQ);

    if (taskSnap.empty && reqSnap.empty) return 0;

    const batch = writeBatch(db);
    taskSnap.docs.forEach((d) => {
      batch.update(d.ref, { priority: 'high', updatedAt: serverTimestamp() });
      updatedCount += 1;
    });
    reqSnap.docs.forEach((d) => {
      batch.update(d.ref, { priority: 'high', updatedAt: serverTimestamp() });
      updatedCount += 1;
    });
    await batch.commit();
  } catch (error) {
    console.warn('Priority migration skipped or partial:', error);
  }
  return updatedCount;
}

export async function updateTeamMemberRole(
  member: TeamMember,
  nextRole: SelectableTeamRole,
  actorContext?: {
    uid: string;
    memberId: string;
    name: string;
    role: UserRole;
  }
): Promise<void> {
  if (member.id === DEFAULT_ADMIN_MEMBER_ID) {
    throw new Error('The Super Admin role cannot be changed.');
  }
  if (actorContext && member.linkedUid && member.linkedUid === actorContext.uid && nextRole !== 'admin') {
    throw new Error('You cannot remove your own Admin access.');
  }
  const safeRole: SelectableTeamRole = nextRole === 'admin' ? 'admin' : 'resource';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'members', member.id), {
      role: safeRole,
      updatedAt: serverTimestamp(),
    });
    if (member.linkedUid) {
      batch.update(doc(db, 'userLinks', member.linkedUid), {
        role: safeRole,
        updatedAt: serverTimestamp(),
      });
    }
    if (actorContext) {
      addAuditLogToBatch(
        batch,
        {
          taskId: member.id,
          taskCode: 'TEAM',
          taskTitle: member.name,
          action: 'role_changed',
          actorUid: actorContext.uid,
          actorMemberId: actorContext.memberId,
          actorName: actorContext.name,
          actorRole: actorContext.role,
          intendedAssigneeId: member.id,
          intendedAssigneeName: member.name,
          fromStatus: member.role,
          toStatus: safeRole,
          note: `Changed ${member.name}'s access from ${ROLE_META[member.role]?.label || member.role} to ${ROLE_META[safeRole].label}`,
        },
        Date.now()
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `members/${member.id}`);
  }
}

export async function removeTeamMember(
  memberId: string,
  actorContext?: {
    uid: string;
    memberId: string;
    name: string;
    role: UserRole;
  }
): Promise<void> {
  if (memberId === DEFAULT_ADMIN_MEMBER_ID) {
    throw new Error('The Super Admin cannot be removed.');
  }
  if (actorContext && actorContext.memberId === memberId) {
    throw new Error('You cannot remove your own active Admin account.');
  }
  try {
    const memberRef = doc(db, 'members', memberId);
    const snap = await getDoc(memberRef);
    const linkedUid = snap.exists() ? String(snap.data().linkedUid || '') : '';
    const memberName = snap.exists() ? String(snap.data().name || memberId) : memberId;
    const prevRole = snap.exists() ? String(snap.data().role || 'resource') : 'resource';

    const relatedInvitesSnap = await getDocs(
      query(
        collection(db, 'invitations'),
        where('workspaceId', '==', WORKSPACE_ID),
        where('memberId', '==', memberId),
        limit(10)
      )
    );

    const batch = writeBatch(db);
    batch.delete(memberRef);
    batch.delete(doc(db, 'memberContacts', memberId));
    if (linkedUid) {
      batch.delete(doc(db, 'userLinks', linkedUid));
    }
    relatedInvitesSnap.docs.forEach((invDoc) => {
      const invStatus = String(invDoc.data().status || '');
      if (invStatus !== 'revoked') {
        batch.update(invDoc.ref, {
          status: 'revoked',
          updatedAt: serverTimestamp(),
        });
      }
    });
    if (actorContext) {
      addAuditLogToBatch(
        batch,
        {
          taskId: memberId,
          taskCode: 'TEAM',
          taskTitle: memberName,
          action: 'member_removed',
          actorUid: actorContext.uid,
          actorMemberId: actorContext.memberId,
          actorName: actorContext.name,
          actorRole: actorContext.role,
          intendedAssigneeId: memberId,
          intendedAssigneeName: memberName,
          fromStatus: prevRole,
          toStatus: 'removed',
          note: `Removed ${memberName} from Hoora Technologies roster`,
        },
        Date.now()
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `members/${memberId}`);
  }
}

interface AuditLogPayload {
  taskId: string;
  taskCode: string;
  taskTitle: string;
  action: AuditAction;
  actorUid: string;
  actorMemberId: string;
  actorName: string;
  actorRole: UserRole;
  intendedAssigneeId: string;
  intendedAssigneeName: string;
  fromStatus: string;
  toStatus: string;
  note: string;
}

function addAuditLogToBatch(
  batch: ReturnType<typeof writeBatch>,
  payload: AuditLogPayload,
  timestampMs: number
) {
  const logId = makeDocId('audit');
  batch.set(doc(db, 'taskAuditLogs', logId), {
    workspaceId: WORKSPACE_ID,
    taskId: payload.taskId,
    taskCode: payload.taskCode.slice(0, 32),
    taskTitle: payload.taskTitle.slice(0, 200),
    action: payload.action,
    actorUid: payload.actorUid,
    actorMemberId: payload.actorMemberId,
    actorName: payload.actorName.slice(0, 100),
    actorRole: payload.actorRole,
    intendedAssigneeId: payload.intendedAssigneeId,
    intendedAssigneeName: payload.intendedAssigneeName.slice(0, 100),
    fromStatus: payload.fromStatus.slice(0, 40),
    toStatus: payload.toStatus.slice(0, 40),
    note: payload.note.slice(0, 500),
    timestampMs,
    createdAt: serverTimestamp(),
  });
}

function addNotificationToBatch(
  batch: ReturnType<typeof writeBatch>,
  payload: {
    recipientMemberId: string;
    type: NotificationType;
    taskId: string;
    taskCode: string;
    title: string;
    message: string;
    actorName: string;
  },
  createdAtMs: number
) {
  const notifId = makeDocId('notif');
  batch.set(doc(db, 'notifications', notifId), {
    workspaceId: WORKSPACE_ID,
    recipientMemberId: payload.recipientMemberId,
    type: payload.type,
    taskId: payload.taskId,
    taskCode: payload.taskCode.slice(0, 32),
    title: payload.title.slice(0, 200),
    message: payload.message.slice(0, 500),
    actorName: payload.actorName.slice(0, 100),
    read: false,
    createdAtMs,
    createdAt: serverTimestamp(),
  });
}

async function assertOperationalAssignee(memberId: string): Promise<void> {
  if (!memberId) {
    throw new Error('A team assignee is required.');
  }
  const snap = await getDoc(doc(db, 'members', memberId));
  if (snap.exists()) {
    const role = snap.data().role as UserRole | undefined;
    if (isNonOperationalRole(role, memberId)) {
      throw new Error(
        'View-only accounts cannot be assigned operational tasks.'
      );
    }
  }
}

export async function createTaskDoc(input: {
  taskCode: string;
  title: string;
  description: string;
  taskType: TaskType;
  source: TaskSource;
  priority: TaskPriority;
  status: TaskStatus;
  assigneeId: string;
  assigneeName: string;
  allottedByName: string;
  createdByUid: string;
  actorMemberId: string;
  actorRole: UserRole;
  isAdminActor: boolean;
  adminMemberId?: string;
  tatLabel: string;
  tatDeadlineMs: number;
  updateNote: string;
  externalSource?: ExternalSource;
  externalTicketId?: string;
  externalUrl?: string;
}): Promise<{ taskId: string; requiresApproval: boolean }> {
  if (isReadOnlyRole(input.actorRole)) {
    throw new Error('This account has view-only access and cannot create or assign tasks.');
  }
  await assertOperationalAssignee(input.assigneeId);

  const id = makeDocId('task');
  const now = Date.now();
  const isAssigningToOther = input.assigneeId !== input.actorMemberId;
  const requiresApproval = !input.isAdminActor && isAssigningToOther;
  const targetAdminMemberId = input.adminMemberId || DEFAULT_ADMIN_MEMBER_ID;

  const taskCode = input.taskCode.trim().slice(0, 32) || 'HR-101';
  const cleanTitle = input.title.trim().slice(0, 200);
  const cleanIntendedName = input.assigneeName.trim().slice(0, 100) || 'Team Member';
  const cleanActorName = input.allottedByName.trim().slice(0, 100) || 'Team Member';

  const finalStatus: TaskStatus = requiresApproval
    ? 'pending_approval'
    : input.status;
  const finalApprovalStatus: ApprovalStatus = requiresApproval
    ? 'pending_approval'
    : 'not_required';
  const finalAssigneeId = requiresApproval ? '' : input.assigneeId;
  const finalAssigneeName = requiresApproval ? '' : cleanIntendedName;
  const completedAtMs = finalStatus === 'completed' ? now : 0;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tasks', id), {
      workspaceId: WORKSPACE_ID,
      taskCode,
      title: cleanTitle,
      description: input.description.trim().slice(0, 1000),
      taskType: input.taskType,
      source: input.source,
      priority: normalizeTaskPriority(input.priority),
      status: finalStatus,
      approvalStatus: finalApprovalStatus,
      assigneeId: finalAssigneeId,
      assigneeName: finalAssigneeName,
      intendedAssigneeId: input.assigneeId,
      intendedAssigneeName: cleanIntendedName,
      allottedByName: cleanActorName,
      createdByUid: input.createdByUid,
      requestedByUid: input.createdByUid,
      requestedByMemberId: input.actorMemberId,
      requestedByName: cleanActorName,
      requestedByRole: input.actorRole,
      submittedAtMs: now,
      reviewedByUid: '',
      reviewedByName: '',
      reviewedAtMs: 0,
      rejectionReason: '',
      tatLabel: input.tatLabel.trim().slice(0, 60) || 'Custom TAT',
      tatDeadlineMs: input.tatDeadlineMs,
      updateNote: input.updateNote.trim().slice(0, 500),
      delayReason: '',
      improvementNote: '',
      completedAtMs,
      externalSource: input.externalSource || 'none',
      externalTicketId: (input.externalTicketId || '').trim().slice(0, 128),
      externalUrl: (input.externalUrl || '').trim().slice(0, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    addAuditLogToBatch(
      batch,
      {
        taskId: id,
        taskCode,
        taskTitle: cleanTitle,
        action: requiresApproval ? 'submitted_for_approval' : 'created_direct',
        actorUid: input.createdByUid,
        actorMemberId: input.actorMemberId,
        actorName: cleanActorName,
        actorRole: input.actorRole,
        intendedAssigneeId: input.assigneeId,
        intendedAssigneeName: cleanIntendedName,
        fromStatus: '',
        toStatus: finalStatus,
        note: requiresApproval
          ? `Requested Admin approval to assign to ${cleanIntendedName}`
          : input.isAdminActor
            ? `Directly assigned to ${cleanIntendedName}`
            : 'Self-task created',
      },
      now
    );

    if (requiresApproval) {
      addNotificationToBatch(
        batch,
        {
          recipientMemberId: targetAdminMemberId,
          type: 'approval_requested',
          taskId: id,
          taskCode,
          title: `Approval needed: ${cleanTitle}`,
          message: `${cleanActorName} (${ROLE_META[input.actorRole]?.label || input.actorRole}) requested assignment to ${cleanIntendedName}.`,
          actorName: cleanActorName,
        },
        now
      );
    } else if (input.isAdminActor && finalAssigneeId && finalAssigneeId !== input.actorMemberId) {
      addNotificationToBatch(
        batch,
        {
          recipientMemberId: finalAssigneeId,
          type: 'task_assigned',
          taskId: id,
          taskCode,
          title: `New task allotted: ${cleanTitle}`,
          message: `${cleanActorName} assigned ${taskCode} (${input.tatLabel}).`,
          actorName: cleanActorName,
        },
        now
      );
    }

    await batch.commit();
    return { taskId: id, requiresApproval };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `tasks/${id}`);
  }
}

export async function approveTaskRequest(
  task: TaskItem,
  adminUser: User,
  adminMember: TeamMember,
  override?: {
    assigneeId?: string;
    assigneeName?: string;
    priority?: TaskPriority;
    tatLabel?: string;
    tatDeadlineMs?: number;
  }
): Promise<void> {
  const now = Date.now();
  const finalAssigneeId = override?.assigneeId || task.intendedAssigneeId;
  const finalAssigneeName = (
    override?.assigneeName ||
    task.intendedAssigneeName ||
    'Team Member'
  ).slice(0, 100);

  if (!finalAssigneeId) {
    throw new Error('Cannot approve task without an intended assignee.');
  }
  await assertOperationalAssignee(finalAssigneeId);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tasks', task.id), {
      status: 'approved',
      approvalStatus: 'approved',
      assigneeId: finalAssigneeId,
      assigneeName: finalAssigneeName,
      intendedAssigneeId: finalAssigneeId,
      intendedAssigneeName: finalAssigneeName,
      allottedByName: adminMember.name.slice(0, 100),
      priority: normalizeTaskPriority(override?.priority || task.priority),
      tatLabel: (override?.tatLabel || task.tatLabel).slice(0, 60),
      tatDeadlineMs: override?.tatDeadlineMs || task.tatDeadlineMs,
      reviewedByUid: adminUser.uid,
      reviewedByName: adminMember.name.slice(0, 100),
      reviewedAtMs: now,
      rejectionReason: '',
      updatedAt: serverTimestamp(),
    });

    addAuditLogToBatch(
      batch,
      {
        taskId: task.id,
        taskCode: task.taskCode,
        taskTitle: task.title,
        action: 'approved',
        actorUid: adminUser.uid,
        actorMemberId: adminMember.id,
        actorName: adminMember.name,
        actorRole: 'admin',
        intendedAssigneeId: finalAssigneeId,
        intendedAssigneeName: finalAssigneeName,
        fromStatus: task.status,
        toStatus: 'approved',
        note: `Approved by ${adminMember.name} and assigned to ${finalAssigneeName}`,
      },
      now
    );

    addNotificationToBatch(
      batch,
      {
        recipientMemberId: finalAssigneeId,
        type: 'task_assigned',
        taskId: task.id,
        taskCode: task.taskCode,
        title: `Task assigned: ${task.title}`,
        message: `Approved by ${adminMember.name} (requested by ${task.requestedByName || task.allottedByName}). TAT: ${override?.tatLabel || task.tatLabel}.`,
        actorName: adminMember.name,
      },
      now
    );

    if (
      task.requestedByMemberId &&
      task.requestedByMemberId !== adminMember.id &&
      task.requestedByMemberId !== finalAssigneeId
    ) {
      addNotificationToBatch(
        batch,
        {
          recipientMemberId: task.requestedByMemberId,
          type: 'request_approved',
          taskId: task.id,
          taskCode: task.taskCode,
          title: `Assignment approved: ${task.taskCode}`,
          message: `${adminMember.name} approved "${task.title}" for ${finalAssigneeName}.`,
          actorName: adminMember.name,
        },
        now
      );
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tasks/${task.id}`);
  }
}

export async function rejectTaskRequest(
  task: TaskItem,
  adminUser: User,
  adminMember: TeamMember,
  rejectionReason: string
): Promise<void> {
  const now = Date.now();
  const cleanReason = rejectionReason.trim().slice(0, 500);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tasks', task.id), {
      status: 'rejected',
      approvalStatus: 'rejected',
      assigneeId: '',
      assigneeName: '',
      reviewedByUid: adminUser.uid,
      reviewedByName: adminMember.name.slice(0, 100),
      reviewedAtMs: now,
      rejectionReason: cleanReason,
      updatedAt: serverTimestamp(),
    });

    addAuditLogToBatch(
      batch,
      {
        taskId: task.id,
        taskCode: task.taskCode,
        taskTitle: task.title,
        action: 'rejected',
        actorUid: adminUser.uid,
        actorMemberId: adminMember.id,
        actorName: adminMember.name,
        actorRole: 'admin',
        intendedAssigneeId: task.intendedAssigneeId,
        intendedAssigneeName: task.intendedAssigneeName,
        fromStatus: task.status,
        toStatus: 'rejected',
        note: cleanReason
          ? `Rejected by ${adminMember.name}: ${cleanReason}`
          : `Rejected by ${adminMember.name}`,
      },
      now
    );

    if (task.requestedByMemberId && task.requestedByMemberId !== adminMember.id) {
      addNotificationToBatch(
        batch,
        {
          recipientMemberId: task.requestedByMemberId,
          type: 'request_rejected',
          taskId: task.id,
          taskCode: task.taskCode,
          title: `Assignment rejected: ${task.taskCode}`,
          message: cleanReason
            ? `${adminMember.name} rejected "${task.title}": ${cleanReason}`
            : `${adminMember.name} rejected assignment request "${task.title}".`,
          actorName: adminMember.name,
        },
        now
      );
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tasks/${task.id}`);
  }
}

export async function updateTaskDoc(
  taskId: string,
  patch: Partial<{
    title: string;
    description: string;
    taskType: TaskType;
    source: TaskSource;
    priority: TaskPriority;
    status: TaskStatus;
    assigneeId: string;
    assigneeName: string;
    intendedAssigneeId: string;
    intendedAssigneeName: string;
    tatLabel: string;
    tatDeadlineMs: number;
    updateNote: string;
    delayReason: string;
    improvementNote: string;
    completedAtMs: number;
    externalSource: ExternalSource;
    externalTicketId: string;
  }>,
  auditContext?: {
    task: TaskItem;
    actorUid: string;
    actorMemberId: string;
    actorName: string;
    actorRole: UserRole;
    adminMemberId?: string;
  }
): Promise<void> {
  if (auditContext && isReadOnlyRole(auditContext.actorRole)) {
    throw new Error('Manager and Director accounts have view-only access and cannot modify tasks.');
  }
  if (typeof patch.assigneeId === 'string' && patch.assigneeId) {
    await assertOperationalAssignee(patch.assigneeId);
  }
  if (typeof patch.intendedAssigneeId === 'string' && patch.intendedAssigneeId) {
    await assertOperationalAssignee(patch.intendedAssigneeId);
  }

  const sanitized: Record<string, unknown> = { ...patch };
  if (patch.priority !== undefined) {
    sanitized.priority = normalizeTaskPriority(patch.priority);
  }
  if (typeof patch.title === 'string') {
    sanitized.title = patch.title.trim().slice(0, 200);
  }
  if (typeof patch.description === 'string') {
    sanitized.description = patch.description.trim().slice(0, 1000);
  }
  if (typeof patch.assigneeName === 'string') {
    sanitized.assigneeName = patch.assigneeName.trim().slice(0, 100) || 'Team Member';
  }
  if (typeof patch.intendedAssigneeName === 'string') {
    sanitized.intendedAssigneeName =
      patch.intendedAssigneeName.trim().slice(0, 100) || 'Team Member';
  }
  if (typeof patch.tatLabel === 'string') {
    sanitized.tatLabel = patch.tatLabel.trim().slice(0, 60) || 'Custom TAT';
  }
  if (typeof patch.updateNote === 'string') {
    sanitized.updateNote = patch.updateNote.trim().slice(0, 500);
  }
  if (typeof patch.delayReason === 'string') {
    sanitized.delayReason = patch.delayReason.trim().slice(0, 200);
  }
  if (typeof patch.improvementNote === 'string') {
    sanitized.improvementNote = patch.improvementNote.trim().slice(0, 500);
  }
  if (typeof patch.externalTicketId === 'string') {
    sanitized.externalTicketId = patch.externalTicketId.trim().slice(0, 128);
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tasks', taskId), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });

    if (auditContext) {
      const { task, actorUid, actorMemberId, actorName, actorRole } = auditContext;
      const targetAdminMemberId = auditContext.adminMemberId || DEFAULT_ADMIN_MEMBER_ID;
      const now = Date.now();
      const targetAssigneeId = String(
        sanitized.assigneeId || task.assigneeId || task.intendedAssigneeId
      );
      const targetAssigneeName = String(
        sanitized.assigneeName || task.assigneeName || task.intendedAssigneeName
      );
      const nextTitle = String(sanitized.title || task.title);

      if (patch.status && patch.status !== task.status) {
        const isCompleted = patch.status === 'completed';
        const action: AuditAction = isCompleted
          ? 'task_completed'
          : patch.status === 'cancelled'
            ? 'cancelled'
            : 'status_changed';

        addAuditLogToBatch(
          batch,
          {
            taskId,
            taskCode: task.taskCode,
            taskTitle: nextTitle,
            action,
            actorUid,
            actorMemberId,
            actorName,
            actorRole,
            intendedAssigneeId: targetAssigneeId,
            intendedAssigneeName: targetAssigneeName,
            fromStatus: task.status,
            toStatus: patch.status,
            note: isCompleted
              ? `Task marked completed by ${actorName}`
              : `Status changed from ${task.status.replace('_', ' ')} to ${patch.status.replace('_', ' ')}`,
          },
          now
        );

        if (isCompleted && actorMemberId !== targetAdminMemberId) {
          addNotificationToBatch(
            batch,
            {
              recipientMemberId: targetAdminMemberId,
              type: 'task_completed',
              taskId,
              taskCode: task.taskCode,
              title: `Task completed: ${nextTitle}`,
              message: `${actorName} completed ${task.taskCode} (${task.tatLabel}).`,
              actorName,
            },
            now
          );
        }
      }

      if (
        typeof patch.tatDeadlineMs === 'number' &&
        patch.tatDeadlineMs > 0 &&
        Math.abs(patch.tatDeadlineMs - task.tatDeadlineMs) >= 60000
      ) {
        addAuditLogToBatch(
          batch,
          {
            taskId,
            taskCode: task.taskCode,
            taskTitle: nextTitle,
            action: 'deadline_changed',
            actorUid,
            actorMemberId,
            actorName,
            actorRole,
            intendedAssigneeId: targetAssigneeId,
            intendedAssigneeName: targetAssigneeName,
            fromStatus: formatDeadline(task.tatDeadlineMs),
            toStatus: formatDeadline(patch.tatDeadlineMs),
            note: `Deadline updated from ${formatDeadline(task.tatDeadlineMs)} to ${formatDeadline(patch.tatDeadlineMs)} (${String(sanitized.tatLabel || task.tatLabel)})`,
          },
          now + 1
        );
      }

      if (patch.assigneeId && patch.assigneeId !== task.assigneeId) {
        addAuditLogToBatch(
          batch,
          {
            taskId,
            taskCode: task.taskCode,
            taskTitle: nextTitle,
            action: 'reassigned',
            actorUid,
            actorMemberId,
            actorName,
            actorRole,
            intendedAssigneeId: patch.assigneeId,
            intendedAssigneeName: String(sanitized.assigneeName || ''),
            fromStatus: task.status,
            toStatus: String(patch.status || task.status),
            note: `Reassigned from ${task.assigneeName || 'Unassigned'} to ${String(sanitized.assigneeName || patch.assigneeId)}`,
          },
          now + 2
        );
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tasks/${taskId}`);
  }
}

export async function cancelPendingRequest(
  task: TaskItem,
  actorUid: string,
  actorMember: TeamMember
): Promise<void> {
  const now = Date.now();
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tasks', task.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    addAuditLogToBatch(
      batch,
      {
        taskId: task.id,
        taskCode: task.taskCode,
        taskTitle: task.title,
        action: 'cancelled',
        actorUid,
        actorMemberId: actorMember.id,
        actorName: actorMember.name,
        actorRole: actorMember.role,
        intendedAssigneeId: task.intendedAssigneeId,
        intendedAssigneeName: task.intendedAssigneeName,
        fromStatus: task.status,
        toStatus: 'cancelled',
        note: `Withdrawn / cancelled by ${actorMember.name}`,
      },
      now
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tasks/${task.id}`);
  }
}

export async function deleteTaskDoc(taskId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tasks/${taskId}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `notifications/${notificationId}`
    );
  }
}

export async function markAllNotificationsRead(
  notifications: AppNotification[]
): Promise<void> {
  const unread = notifications.filter((n) => !n.read);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    unread.forEach((n) => {
      batch.update(doc(db, 'notifications', n.id), { read: true });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

export async function createUnassignedTaskFromExternal(input: {
  taskCode: string;
  externalTicketId: string;
  externalSource: 'microsoft_forms' | 'hoora_launchpad';
  title: string;
  description: string;
  taskType: TaskType;
  priority: TaskPriority;
  tatLabel: string;
  tatDeadlineMs: number;
  submittedAtMs: number;
  externalUrl: string;
  requesterName: string;
  requesterTeam: string;
  submittedResponseSummary: string;
  actorUid: string;
  actorMemberId: string;
  actorName: string;
  actorRole: UserRole;
}): Promise<{ taskId: string; deduplicated: boolean }> {
  const safeSlug = input.externalTicketId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  const id = `task_ext_${safeSlug || Date.now().toString(36)}`;
  const now = Date.now();
  const cleanTitle = input.title.trim().slice(0, 200) || 'External Request';
  const cleanCode = input.taskCode.trim().slice(0, 32) || 'HR-101';

  try {
    const ref = doc(db, 'tasks', id);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      return { taskId: id, deduplicated: true };
    }

    const dupQuery = query(
      collection(db, 'tasks'),
      where('workspaceId', '==', WORKSPACE_ID),
      where('externalTicketId', '==', input.externalTicketId.trim().slice(0, 128)),
      limit(1)
    );
    const dupSnap = await getDocs(dupQuery);
    if (!dupSnap.empty) {
      return { taskId: dupSnap.docs[0].id, deduplicated: true };
    }

    const batch = writeBatch(db);
    batch.set(ref, {
      workspaceId: WORKSPACE_ID,
      taskCode: cleanCode,
      title: cleanTitle,
      description: input.description.trim().slice(0, 1000),
      taskType: input.taskType,
      source: 'direct_team',
      priority: normalizeTaskPriority(input.priority),
      status: 'pending',
      approvalStatus: 'not_required',
      assigneeId: '',
      assigneeName: '',
      intendedAssigneeId: '',
      intendedAssigneeName: '',
      allottedByName: input.requesterName.trim().slice(0, 100) || 'External Form',
      createdByUid: input.actorUid,
      requestedByUid: input.actorUid,
      requestedByMemberId: input.actorMemberId,
      requestedByName: input.requesterName.trim().slice(0, 100) || 'External Form',
      requestedByRole: input.actorRole,
      submittedAtMs: input.submittedAtMs || now,
      reviewedByUid: '',
      reviewedByName: '',
      reviewedAtMs: 0,
      rejectionReason: '',
      tatLabel: input.tatLabel.trim().slice(0, 60) || '1 Day',
      tatDeadlineMs:
        input.tatDeadlineMs > 0 ? input.tatDeadlineMs : now + 24 * 3600000,
      updateNote: `Submitted via ${
        input.externalSource === 'microsoft_forms'
          ? 'Microsoft Forms'
          : 'Hoora Launchpad'
      } (${input.externalTicketId.trim().slice(0, 128)})`,
      delayReason: '',
      improvementNote: '',
      completedAtMs: 0,
      externalSource: input.externalSource,
      externalTicketId: input.externalTicketId.trim().slice(0, 128),
      externalUrl: input.externalUrl.trim().slice(0, 500),
      requesterName: input.requesterName.trim().slice(0, 100),
      requesterTeam: input.requesterTeam.trim().slice(0, 100),
      submittedResponseSummary: input.submittedResponseSummary.trim().slice(0, 4000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    addAuditLogToBatch(
      batch,
      {
        taskId: id,
        taskCode: cleanCode,
        taskTitle: cleanTitle,
        action: 'imported',
        actorUid: input.actorUid,
        actorMemberId: input.actorMemberId,
        actorName: input.actorName,
        actorRole: input.actorRole,
        intendedAssigneeId: '',
        intendedAssigneeName: '',
        fromStatus: '',
        toStatus: 'pending',
        note: `Captured from ${
          input.externalSource === 'microsoft_forms'
            ? 'Microsoft Forms'
            : 'Hoora Launchpad'
        } (${input.externalTicketId}) by ${input.requesterName || 'Requester'} — awaiting assignment`,
      },
      now
    );

    await batch.commit();
    return { taskId: id, deduplicated: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `tasks/${id}`);
  }
}

export async function assignUnassignedTask(
  task: TaskItem,
  assignee: TeamMember,
  actorContext: {
    uid: string;
    memberId: string;
    name: string;
    role: UserRole;
  }
): Promise<void> {
  await assertOperationalAssignee(assignee.id);
  const now = Date.now();
  const cleanAssigneeName = assignee.name.trim().slice(0, 100) || 'Team Member';

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tasks', task.id), {
      assigneeId: assignee.id,
      assigneeName: cleanAssigneeName,
      intendedAssigneeId: assignee.id,
      intendedAssigneeName: cleanAssigneeName,
      status: 'allotted',
      allottedByName: actorContext.name.trim().slice(0, 100) || 'Admin',
      updatedAt: serverTimestamp(),
    });

    addAuditLogToBatch(
      batch,
      {
        taskId: task.id,
        taskCode: task.taskCode,
        taskTitle: task.title,
        action: 'reassigned',
        actorUid: actorContext.uid,
        actorMemberId: actorContext.memberId,
        actorName: actorContext.name,
        actorRole: actorContext.role,
        intendedAssigneeId: assignee.id,
        intendedAssigneeName: cleanAssigneeName,
        fromStatus: task.status,
        toStatus: 'allotted',
        note: `Assigned incoming request to ${cleanAssigneeName}`,
      },
      now
    );

    if (assignee.id !== actorContext.memberId) {
      addNotificationToBatch(
        batch,
        {
          recipientMemberId: assignee.id,
          type: 'task_assigned',
          taskId: task.id,
          taskCode: task.taskCode,
          title: `Request assigned: ${task.title}`,
          message: `${actorContext.name} assigned ${task.taskCode} (${task.tatLabel}).`,
          actorName: actorContext.name,
        },
        now
      );
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tasks/${task.id}`);
  }
}

export async function selfAssignUnassignedTask(
  task: TaskItem,
  member: TeamMember,
  user: User
): Promise<void> {
  if (isReadOnlyRole(member.role)) {
    throw new Error('View-only accounts cannot self-assign tasks.');
  }
  await assertOperationalAssignee(member.id);
  const cleanName = member.name.trim().slice(0, 100) || 'Team Member';
  const taskRef = doc(db, 'tasks', task.id);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(taskRef);
      if (!snap.exists()) {
        throw new Error('This request is no longer available.');
      }
      const data = snap.data() as Record<string, unknown>;
      const existingAssigneeId = String(data.assigneeId || '').trim();
      const existingStatus = String(data.status || '');
      if (existingAssigneeId || existingStatus !== 'pending') {
        const claimedBy = String(data.assigneeName || 'another team member');
        throw new Error(
          `This request was already claimed by ${claimedBy}.`
        );
      }

      tx.update(taskRef, {
        assigneeId: member.id,
        assigneeName: cleanName,
        intendedAssigneeId: member.id,
        intendedAssigneeName: cleanName,
        status: 'in_progress',
        updatedAt: serverTimestamp(),
      });
    });

    const now = Date.now();
    try {
      const logId = makeDocId('audit');
      await setDoc(doc(db, 'taskAuditLogs', logId), {
        workspaceId: WORKSPACE_ID,
        taskId: task.id,
        taskCode: task.taskCode,
        taskTitle: task.title,
        action: 'reassigned',
        actorUid: user.uid,
        actorMemberId: member.id,
        actorName: cleanName,
        actorRole: member.role,
        intendedAssigneeId: member.id,
        intendedAssigneeName: cleanName,
        fromStatus: 'pending',
        toStatus: 'in_progress',
        note: `${cleanName} self-assigned incoming request`,
        timestampMs: now,
        createdAt: serverTimestamp(),
      });
    } catch (auditErr) {
      console.warn('Self-assignment audit log write skipped:', auditErr);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('already claimed')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `tasks/${task.id}`);
  }
}

export async function createIncomingRequest(input: {
  externalTicketId: string;
  sourceSystem: 'hoora_launchpad' | 'microsoft_forms' | 'google_sheets';
  title: string;
  description: string;
  requesterName: string;
  requesterTeam: string;
  priority: TaskPriority;
  ticketUrl: string;
  suggestedTaskType: TaskType;
  suggestedTatLabel: string;
  createdByUid: string;
}): Promise<{ id: string; deduplicated: boolean }> {
  const safeSlug = input.externalTicketId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 96);
  const id = `lp_${safeSlug || Date.now().toString(36)}`;
  const now = Date.now();

  try {
    const ref = doc(db, 'incomingRequests', id);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return { id, deduplicated: true };
    }

    await setDoc(ref, {
      workspaceId: WORKSPACE_ID,
      externalTicketId: input.externalTicketId.trim().slice(0, 128),
      sourceSystem: input.sourceSystem,
      title: input.title.trim().slice(0, 200),
      description: input.description.trim().slice(0, 1000),
      requesterName: input.requesterName.trim().slice(0, 100) || 'Launchpad Requester',
      requesterTeam: input.requesterTeam.trim().slice(0, 100) || 'Operations',
      priority: normalizeTaskPriority(input.priority),
      ticketUrl: input.ticketUrl.trim().slice(0, 500),
      suggestedTaskType: input.suggestedTaskType || 'regular',
      suggestedTatLabel: input.suggestedTatLabel.trim().slice(0, 60) || '4 Hours',
      status: 'new',
      convertedTaskId: '',
      createdByUid: input.createdByUid,
      createdAtMs: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, deduplicated: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `incomingRequests/${id}`);
  }
}

export async function updateIncomingRequestStatus(
  requestId: string,
  status: 'converted' | 'dismissed',
  convertedTaskId = ''
): Promise<void> {
  try {
    await updateDoc(doc(db, 'incomingRequests', requestId), {
      status,
      convertedTaskId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `incomingRequests/${requestId}`
    );
  }
}

export function subscribeWorkspaceSettings(
  onData: (settings: WorkspaceSettings) => void,
  onError?: (message: string) => void
): () => void {
  const ref = doc(db, 'workspaceSettings', WORKSPACE_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_WORKSPACE_SETTINGS);
        return;
      }
      const d = snap.data();
      onData({
        workspaceId: WORKSPACE_ID,
        warningMinutesBeforeDeadline: Number(
          d.warningMinutesBeforeDeadline ||
            DEFAULT_WORKSPACE_SETTINGS.warningMinutesBeforeDeadline
        ),
        escalationHoursOverdue: Number(
          d.escalationHoursOverdue ||
            DEFAULT_WORKSPACE_SETTINGS.escalationHoursOverdue
        ),
        enableTatNotifications:
          typeof d.enableTatNotifications === 'boolean'
            ? d.enableTatNotifications
            : true,
        enableEscalationAlerts:
          typeof d.enableEscalationAlerts === 'boolean'
            ? d.enableEscalationAlerts
            : true,
        escalateHighPriorityOnly:
          typeof d.escalateHighPriorityOnly === 'boolean'
            ? d.escalateHighPriorityOnly
            : true,
        updatedByName: String(d.updatedByName || 'Admin'),
        updatedAtMs: toMillis(d.updatedAt),
      });
    },
    (error) => {
      logFirestoreListenerError(
        error,
        OperationType.GET,
        `workspaceSettings/${WORKSPACE_ID}`,
        onError
      );
    }
  );
}

export async function saveWorkspaceSettings(
  settings: Omit<WorkspaceSettings, 'workspaceId' | 'updatedAtMs'>
): Promise<void> {
  try {
    await setDoc(doc(db, 'workspaceSettings', WORKSPACE_ID), {
      workspaceId: WORKSPACE_ID,
      warningMinutesBeforeDeadline: Math.min(
        1440,
        Math.max(5, Math.round(settings.warningMinutesBeforeDeadline))
      ),
      escalationHoursOverdue: Math.min(
        168,
        Math.max(1, Math.round(settings.escalationHoursOverdue))
      ),
      enableTatNotifications: settings.enableTatNotifications,
      enableEscalationAlerts: settings.enableEscalationAlerts,
      escalateHighPriorityOnly: settings.escalateHighPriorityOnly,
      updatedByName: settings.updatedByName.trim().slice(0, 100) || 'Admin',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaceSettings/${WORKSPACE_ID}`);
  }
}

export function subscribeSyncLogs(
  isAdmin: boolean,
  onData: (logs: IntegrationSyncLog[]) => void,
  onError?: (message: string) => void
): () => void {
  if (!isAdmin) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'syncLogs'),
    where('workspaceId', '==', WORKSPACE_ID),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: IntegrationSyncLog[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: String(data.workspaceId),
          sourceSystem:
            (data.sourceSystem as IntegrationSyncLog['sourceSystem']) ||
            'hoora_launchpad',
          direction:
            (data.direction as IntegrationSyncLog['direction']) ||
            'inbound_webhook',
          status: (data.status as IntegrationSyncLog['status']) || 'success',
          processedCount: Number(data.processedCount || 0),
          duplicateCount: Number(data.duplicateCount || 0),
          errorMessage: String(data.errorMessage || ''),
          payloadSnapshot: String(data.payloadSnapshot || ''),
          retryCount: Number(data.retryCount || 0),
          actorUid: String(data.actorUid || ''),
          actorName: String(data.actorName || ''),
          createdAtMs: Number(data.createdAtMs || toMillis(data.createdAt)),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'syncLogs', onError);
    }
  );
}

export async function recordSyncLog(input: {
  sourceSystem: IntegrationSyncLog['sourceSystem'];
  direction: IntegrationSyncLog['direction'];
  status: IntegrationSyncLog['status'];
  processedCount: number;
  duplicateCount: number;
  errorMessage: string;
  payloadSnapshot: string;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const id = makeDocId('sync');
  const now = Date.now();
  try {
    await setDoc(doc(db, 'syncLogs', id), {
      workspaceId: WORKSPACE_ID,
      sourceSystem: input.sourceSystem,
      direction: input.direction,
      status: input.status,
      processedCount: Math.max(0, input.processedCount),
      duplicateCount: Math.max(0, input.duplicateCount),
      errorMessage: input.errorMessage.slice(0, 500),
      payloadSnapshot: input.payloadSnapshot.slice(0, 4000),
      retryCount: 0,
      actorUid: input.actorUid,
      actorName: input.actorName.slice(0, 100) || 'Team Member',
      createdAtMs: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Unable to record sync log:', error);
  }
  return id;
}

export async function updateSyncLogRetry(
  log: IntegrationSyncLog,
  patch: {
    status: IntegrationSyncLog['status'];
    processedCount: number;
    duplicateCount: number;
    errorMessage: string;
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'syncLogs', log.id), {
      status: patch.status,
      processedCount: Math.max(0, patch.processedCount),
      duplicateCount: Math.max(0, patch.duplicateCount),
      errorMessage: patch.errorMessage.slice(0, 500),
      retryCount: (log.retryCount || 0) + 1,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `syncLogs/${log.id}`);
  }
}

export async function syncAutomaticTatAlerts(
  tasks: TaskItem[],
  settings: WorkspaceSettings,
  currentMemberId: string,
  isAdmin: boolean,
  isReadOnly: boolean,
  checkedAlertIds: Set<string>,
  adminMemberId = DEFAULT_ADMIN_MEMBER_ID,
  existingNotificationIds?: Set<string>
): Promise<void> {
  if (isReadOnly || !settings.enableTatNotifications || !currentMemberId) return;

  const now = Date.now();
  const pendingWrites: Array<{
    docId: string;
    recipientMemberId: string;
    type: NotificationType;
    task: TaskItem;
    title: string;
    message: string;
  }> = [];

  for (const task of tasks) {
    if (!task.assigneeId) continue;
    const isMyTask = task.assigneeId === currentMemberId;
    if (!isAdmin && !isMyTask) continue;

    if (
      isTaskApproachingDeadline(
        task,
        settings.warningMinutesBeforeDeadline,
        now
      )
    ) {
      const remaining = formatDurationCompact(task.tatDeadlineMs - now);
      const recipients = isAdmin
        ? Array.from(new Set([task.assigneeId, adminMemberId]))
        : [currentMemberId];

      for (const recipientId of recipients) {
        const docId = `notif_warn_${task.id}_${recipientId}`;
        if (existingNotificationIds?.has(docId)) {
          checkedAlertIds.add(docId);
          continue;
        }
        if (!checkedAlertIds.has(docId)) {
          pendingWrites.push({
            docId,
            recipientMemberId: recipientId,
            type: 'deadline_approaching',
            task,
            title: `Deadline approaching: ${task.taskCode}`,
            message: `"${task.title}" is due in ${remaining} (${task.assigneeName}).`,
          });
        }
      }
    }

    if (isTaskOverdue(task, now)) {
      const delay = formatDurationCompact(now - task.tatDeadlineMs);
      const recipients = isAdmin
        ? Array.from(new Set([task.assigneeId, adminMemberId]))
        : [currentMemberId];

      for (const recipientId of recipients) {
        const docId = `notif_overdue_${task.id}_${recipientId}`;
        if (existingNotificationIds?.has(docId)) {
          checkedAlertIds.add(docId);
          continue;
        }
        if (!checkedAlertIds.has(docId)) {
          pendingWrites.push({
            docId,
            recipientMemberId: recipientId,
            type: 'task_overdue',
            task,
            title: `TAT breached: ${task.taskCode}`,
            message: `"${task.title}" (${task.assigneeName}) is ${delay} overdue.`,
          });
        }
      }

      if (isAdmin && isTaskEscalated(task, settings, now)) {
        const docId = `notif_escalate_${task.id}_${adminMemberId}`;
        if (existingNotificationIds?.has(docId)) {
          checkedAlertIds.add(docId);
        } else if (!checkedAlertIds.has(docId)) {
          pendingWrites.push({
            docId,
            recipientMemberId: adminMemberId,
            type: 'priority_escalated',
            task,
            title: `Escalation alert: ${task.taskCode}`,
            message: `${task.priority.toUpperCase()} priority task "${task.title}" (${task.assigneeName}) exceeded escalation threshold (+${delay} overdue).`,
          });
        }
      }
    }
  }

  if (pendingWrites.length === 0) return;

  const slice = pendingWrites.slice(0, 10);
  for (const item of slice) {
    checkedAlertIds.add(item.docId);
    try {
      const ref = doc(db, 'notifications', item.docId);
      const existing = await getDoc(ref);
      if (existing.exists()) continue;

      await setDoc(ref, {
        workspaceId: WORKSPACE_ID,
        recipientMemberId: item.recipientMemberId,
        type: item.type,
        taskId: item.task.id,
        taskCode: item.task.taskCode.slice(0, 32),
        title: item.title.slice(0, 200),
        message: item.message.slice(0, 500),
        actorName: 'TAT Monitor',
        read: false,
        createdAtMs: now,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Ignore transient rule/offline races without interrupting dashboard
    }
  }
}

async function deleteCollectionByWorkspace(
  collectionName: string,
  filterFn?: (data: Record<string, unknown>) => boolean
): Promise<number> {
  const q = query(
    collection(db, collectionName),
    where('workspaceId', '==', WORKSPACE_ID)
  );
  const snap = await getDocs(q);
  const refs = snap.docs
    .filter((d) => (filterFn ? filterFn(d.data() as Record<string, unknown>) : true))
    .map((d) => d.ref);

  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  return refs.length;
}

export async function deleteAuditHistoryLogs(logIds: string[]): Promise<number> {
  const uniqueIds = Array.from(
    new Set(logIds.map((id) => id.trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) return 0;

  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const batch = writeBatch(db);
      uniqueIds.slice(i, i + 400).forEach((id) => {
        batch.delete(doc(db, 'taskAuditLogs', id));
      });
      await batch.commit();
    }
    return uniqueIds.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'taskAuditLogs');
  }
}

export async function clearAllAuditHistory(): Promise<number> {
  try {
    return await deleteCollectionByWorkspace('taskAuditLogs');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'taskAuditLogs');
  }
}

export async function resetWorkspaceFresh(): Promise<{
  deletedLogs: number;
  deletedTasks: number;
  deletedNotifications: number;
  deletedRequests: number;
  deletedSyncLogs: number;
}> {
  try {
    const [
      deletedLogs,
      deletedTasks,
      deletedNotifications,
      deletedRequests,
      deletedSyncLogs,
    ] = await Promise.all([
      deleteCollectionByWorkspace('taskAuditLogs'),
      deleteCollectionByWorkspace('tasks'),
      deleteCollectionByWorkspace('notifications'),
      deleteCollectionByWorkspace('incomingRequests'),
      deleteCollectionByWorkspace('syncLogs'),
      deleteCollectionByWorkspace(
        'invitations',
        (d) => d.status !== 'pending' && d.status !== 'sent'
      ),
    ]);
    return {
      deletedLogs,
      deletedTasks,
      deletedNotifications,
      deletedRequests,
      deletedSyncLogs,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'workspace');
  }
}

export function isUserAdmin(user: User | null, link: UserLink | null): boolean {
  return Boolean(user) && link?.role === 'admin';
}

export function isUserSuperAdmin(user: User | null, link: UserLink | null): boolean {
  if (!user || !isUserAdmin(user, link)) return false;
  return link?.memberId === SUPER_ADMIN_MEMBER_ID || isSuperAdminEmail(user.email);
}

export function isUserManager(user: User | null, link: UserLink | null): boolean {
  if (!user || isUserAdmin(user, link)) return false;
  return link?.role === 'manager';
}

export function isUserReadOnlyViewer(
  user: User | null,
  link: UserLink | null
): boolean {
  if (!user || isUserAdmin(user, link)) return false;
  return isReadOnlyRole(link?.role);
}

export function getEffectiveRole(
  user: User | null,
  link: UserLink | null
): UserRole {
  if (isUserAdmin(user, link)) return 'admin';
  if (isUserManager(user, link)) return 'manager';
  return link?.role || 'resource';
}
