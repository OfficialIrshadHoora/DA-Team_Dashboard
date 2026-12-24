import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import {
  FieldValue,
  type Firestore,
  getFirestore,
  initializeFirestore,
  Timestamp,
} from 'firebase-admin/firestore';
import type {
  PublicFormConfig,
  PublicRequestComment,
  PublicRequestRecord,
  TaskPriority,
  TaskStatus,
  UserRole,
} from '../src/types';
import { DEFAULT_PUBLIC_FORM_FIELDS } from '../src/utils/publicFormDefaults';

export const WORKSPACE_ID = 'hoora-tech';
export const RETENTION_DAYS = 365;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

const COLLECTION_CONFIG = 'publicFormConfig';
const CONFIG_DOC_ID = 'published';
const COLLECTION_REQUESTS = 'publicRequests';
const SUBCOLLECTION_COMMENTS = 'comments';
const COLLECTION_IDEMPOTENCY = 'publicRequestIdempotency';
const COLLECTION_RETENTION_LOGS = 'retentionAuditLogs';
const COLLECTION_NOTIFICATIONS = 'notifications';
const COLLECTION_AUDIT_LOGS = 'taskAuditLogs';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let runtimeDefaults: FirebaseAppletConfig = {};
let cachedConfig: FirebaseAppletConfig | null = null;
let cachedDb: Firestore | null = null;
let cachedDbKey = '';

function getServerEnv(name: string): string {
  try {
    const netlifyGlobal = (
      globalThis as { Netlify?: { env?: { get?: (k: string) => string | undefined } } }
    ).Netlify;
    const fromNetlify = netlifyGlobal?.env?.get?.(name);
    if (typeof fromNetlify === 'string' && fromNetlify.trim()) {
      return fromNetlify.trim();
    }
  } catch {
    // Fallback to process.env
  }
  return String(process.env[name] || '').trim();
}

export function configureFirebaseAdminDefaults(defaults: FirebaseAppletConfig): void {
  runtimeDefaults = {
    projectId: (defaults.projectId || runtimeDefaults.projectId || '').trim(),
    firestoreDatabaseId: (
      defaults.firestoreDatabaseId ||
      runtimeDefaults.firestoreDatabaseId ||
      ''
    ).trim(),
  };
  cachedConfig = null;
}

function normalizePrivateKey(raw: string): string {
  let key = raw.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n').trim();
}

function loadServiceAccountFromEnv(): (ServiceAccount & { projectId?: string }) | null {
  const rawJson = getServerEnv('FIREBASE_SERVICE_ACCOUNT_JSON');
  if (rawJson) {
    try {
      const jsonText = rawJson.trim().startsWith('{')
        ? rawJson.trim()
        : Buffer.from(rawJson.trim(), 'base64').toString('utf8');
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
      const privateKey = normalizePrivateKey(
        String(parsed.private_key || parsed.privateKey || '')
      );
      const projectId = String(parsed.project_id || parsed.projectId || '').trim();
      if (clientEmail && privateKey.includes('BEGIN PRIVATE KEY')) {
        return {
          projectId: projectId || undefined,
          clientEmail,
          privateKey,
        };
      }
    } catch {
      // Malformed service account JSON — handled as missing credentials below
    }
  }

  const clientEmail = getServerEnv('FIREBASE_CLIENT_EMAIL');
  const rawPrivateKey = getServerEnv('FIREBASE_PRIVATE_KEY');
  if (clientEmail && rawPrivateKey) {
    const privateKey = normalizePrivateKey(rawPrivateKey);
    if (privateKey.includes('BEGIN PRIVATE KEY')) {
      return {
        projectId: getServerEnv('FIREBASE_PROJECT_ID') || undefined,
        clientEmail,
        privateKey,
      };
    }
  }

  return null;
}

function isServerlessNonGcpRuntime(): boolean {
  return Boolean(
    getServerEnv('NETLIFY') ||
      getServerEnv('AWS_LAMBDA_FUNCTION_NAME') ||
      getServerEnv('AWS_EXECUTION_ENV') ||
      getServerEnv('VERCEL')
  );
}

export function hasServerFirestoreCredentials(): boolean {
  if (loadServiceAccountFromEnv()) return true;
  if (getServerEnv('GOOGLE_APPLICATION_CREDENTIALS')) return true;
  if (isServerlessNonGcpRuntime()) return false;
  return true;
}

export class MissingFirestoreCredentialsError extends Error {
  constructor(message?: string) {
    super(
      message ||
        'Server Firebase credentials are not configured. On Netlify, add FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON) for a service account with roles/datastore.user, or host the backend on Google Cloud Run.'
    );
    this.name = 'MissingFirestoreCredentialsError';
  }
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;

  const envProjectId =
    getServerEnv('FIREBASE_PROJECT_ID') ||
    getServerEnv('GCLOUD_PROJECT') ||
    getServerEnv('GOOGLE_CLOUD_PROJECT');
  const envDatabaseId = getServerEnv('FIRESTORE_DATABASE_ID');

  let fileConfig: FirebaseAppletConfig = {};
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        fileConfig = JSON.parse(fs.readFileSync(candidate, 'utf8')) as FirebaseAppletConfig;
        break;
      }
    } catch {
      // Fall through to defaults/env vars
    }
  }

  cachedConfig = {
    projectId: (fileConfig.projectId || runtimeDefaults.projectId || envProjectId || '').trim(),
    firestoreDatabaseId: (
      fileConfig.firestoreDatabaseId ||
      runtimeDefaults.firestoreDatabaseId ||
      envDatabaseId ||
      ''
    ).trim(),
  };
  return cachedConfig;
}

export function getAdminFirestore(): Firestore {
  if (!hasServerFirestoreCredentials()) {
    throw new MissingFirestoreCredentialsError();
  }

  const serviceAccount = loadServiceAccountFromEnv();
  const cfg = loadFirebaseAppletConfig();
  const projectId = (cfg.projectId || serviceAccount?.projectId || '').trim();
  const dbId = (cfg.firestoreDatabaseId || '').trim();
  const key = `${projectId}::${dbId || '(default)'}`;

  if (cachedDb && cachedDbKey === key) {
    return cachedDb;
  }

  const app = getApps().length
    ? getApp()
    : initializeApp({
        ...(serviceAccount ? { credential: cert(serviceAccount) } : {}),
        ...(projectId ? { projectId } : {}),
      });

  let db: Firestore;
  try {
    db =
      dbId && dbId !== '(default)'
        ? initializeFirestore(app, { preferRest: true }, dbId)
        : initializeFirestore(app, { preferRest: true });
  } catch {
    db = dbId && dbId !== '(default)' ? getFirestore(app, dbId) : getFirestore(app);
  }

  cachedDb = db;
  cachedDbKey = key;
  return db;
}

function hashIdempotencyKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim()).digest('hex').slice(0, 64);
}

function makeDefaultConfig(): PublicFormConfig {
  return {
    version: 1,
    updatedAtMs: Date.now(),
    updatedByName: 'System Default',
    fields: DEFAULT_PUBLIC_FORM_FIELDS.map((f) => ({
      ...f,
      options: f.options ? [...f.options] : undefined,
    })),
    archivedFields: [],
  };
}

function isPermissionError(err: unknown): boolean {
  if (err instanceof MissingFirestoreCredentialsError) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('7 PERMISSION_DENIED') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('Unable to detect a Project Id')
  );
}

export function formatFirestoreBackendError(err: unknown): {
  status: number;
  error: string;
  iamRequired: boolean;
} {
  if (err instanceof MissingFirestoreCredentialsError) {
    return {
      status: 503,
      iamRequired: true,
      error: err.message,
    };
  }
  if (isPermissionError(err)) {
    return {
      status: 503,
      iamRequired: true,
      error:
        'Backend Firebase access requires granting Cloud Datastore User (roles/datastore.user) to the server service account on your Firebase project.',
    };
  }
  return {
    status: 502,
    iamRequired: false,
    error: err instanceof Error ? err.message : 'Unable to reach Firebase Firestore.',
  };
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export async function getFirestoreFormConfig(): Promise<PublicFormConfig | null> {
  const db = getAdminFirestore();
  const snap = await db.collection(COLLECTION_CONFIG).doc(CONFIG_DOC_ID).get();
  if (!snap.exists) return null;
  const data = snap.data() as Partial<PublicFormConfig> | undefined;
  if (!data || !Array.isArray(data.fields) || data.fields.length === 0) return null;
  return {
    version: Number(data.version || 1),
    updatedAtMs: Number(data.updatedAtMs || Date.now()),
    updatedByName: String(data.updatedByName || 'Admin'),
    fields: data.fields.map((f, idx) => ({
      id: String(f.id),
      label: String(f.label),
      type: f.type,
      required: Boolean(f.required),
      options: Array.isArray(f.options) ? f.options.map((o) => String(o)) : undefined,
      placeholder: f.placeholder ? String(f.placeholder) : undefined,
      order: typeof f.order === 'number' ? f.order : idx,
      isDefault: Boolean(f.isDefault),
      sheetColumnHeader: f.sheetColumnHeader ? String(f.sheetColumnHeader) : undefined,
    })),
    archivedFields: Array.isArray(data.archivedFields) ? data.archivedFields : [],
  };
}

export async function resolveFirestoreFormConfig(): Promise<PublicFormConfig> {
  if (!hasServerFirestoreCredentials()) {
    return makeDefaultConfig();
  }
  try {
    const existing = await getFirestoreFormConfig();
    if (existing) return existing;
  } catch (err) {
    console.error(
      '[resolveFirestoreFormConfig] Falling back to default form config:',
      err instanceof Error ? err.message : String(err || 'unknown error')
    );
  }
  return makeDefaultConfig();
}

/**
 * Safely seeds the default 8-field form configuration ONLY when
 * publicFormConfig/published does not already exist in Firestore.
 * Uses atomic create() so an existing published configuration is never overwritten.
 */
export async function ensureDefaultFormConfigIfMissing(): Promise<{
  created: boolean;
  config: PublicFormConfig;
}> {
  const db = getAdminFirestore();
  const docRef = db.collection(COLLECTION_CONFIG).doc(CONFIG_DOC_ID);
  const snap = await docRef.get();
  if (snap.exists) {
    const existing = await getFirestoreFormConfig();
    return { created: false, config: existing || makeDefaultConfig() };
  }
  const defaults = makeDefaultConfig();
  const sanitizedFields = defaults.fields.map((f, idx) =>
    stripUndefined({
      id: f.id,
      label: f.label,
      type: f.type,
      required: f.required,
      options: f.options,
      placeholder: f.placeholder,
      order: idx,
      isDefault: Boolean(f.isDefault),
    })
  );
  try {
    await docRef.create({
      workspaceId: WORKSPACE_ID,
      version: 1,
      updatedAtMs: defaults.updatedAtMs,
      updatedByName: 'System Default',
      fields: sanitizedFields,
      archivedFields: [],
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { created: true, config: defaults };
  } catch (err) {
    const code = (err as { code?: number | string })?.code;
    if (code === 6 || String(code) === 'ALREADY_EXISTS') {
      const existing = await getFirestoreFormConfig();
      return { created: false, config: existing || defaults };
    }
    throw err;
  }
}

export async function saveFirestoreFormConfig(config: PublicFormConfig): Promise<void> {
  const db = getAdminFirestore();
  const sanitizedFields = config.fields.map((f, idx) =>
    stripUndefined({
      id: f.id,
      label: f.label,
      type: f.type,
      required: f.required,
      options: f.options,
      placeholder: f.placeholder,
      order: idx,
      isDefault: Boolean(f.isDefault),
    })
  );
  const sanitizedArchived = (config.archivedFields || []).slice(0, 100).map((f) =>
    stripUndefined({
      id: f.id,
      label: f.label,
      type: f.type,
      required: Boolean(f.required),
      options: f.options,
      placeholder: f.placeholder,
      order: Number(f.order || 0),
      isDefault: Boolean(f.isDefault),
      removedAtMs: Number(f.removedAtMs || Date.now()),
    })
  );
  await db.collection(COLLECTION_CONFIG).doc(CONFIG_DOC_ID).set({
    workspaceId: WORKSPACE_ID,
    version: Number(config.version || 1),
    updatedAtMs: Number(config.updatedAtMs || Date.now()),
    updatedByName: String(config.updatedByName || 'Admin').slice(0, 100),
    fields: sanitizedFields,
    archivedFields: sanitizedArchived,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

export interface PublicSubmissionPayload {
  requestId: string;
  idempotencyKey: string;
  submittedAtMs: number;
  values: Record<string, string>;
  fieldLabels: Record<string, string>;
  name: string;
  email: string;
  title: string;
  requestingTeam: string;
  requestCategory: string;
  primaryUseCase: string;
  relatedLink: string;
  description: string;
}

export async function submitPublicRequestToFirestore(
  payload: PublicSubmissionPayload
): Promise<{
  ok: true;
  deduplicated: boolean;
  requestId: string;
  submittedAtMs: number;
}> {
  const db = getAdminFirestore();
  const requestId = payload.requestId;
  const submittedAtMs = Number(payload.submittedAtMs || Date.now());
  const submittedAt = Timestamp.fromMillis(submittedAtMs);
  // Retention is strictly calculated from the original submission timestamp (never updatedAt).
  const retentionDeleteAt = Timestamp.fromMillis(submittedAtMs + RETENTION_MS);

  const reqRef = db.collection(COLLECTION_REQUESTS).doc(requestId);
  const idemHash = payload.idempotencyKey
    ? hashIdempotencyKey(payload.idempotencyKey)
    : '';
  const idemRef = idemHash
    ? db.collection(COLLECTION_IDEMPOTENCY).doc(idemHash)
    : null;

  return db.runTransaction(async (tx) => {
    if (idemRef) {
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists) {
        const existingData = idemSnap.data() || {};
        return {
          ok: true,
          deduplicated: true,
          requestId: String(existingData.requestId || requestId),
          submittedAtMs: Number(existingData.submittedAtMs || submittedAtMs),
        };
      }
    }

    const reqSnap = await tx.get(reqRef);
    if (reqSnap.exists) {
      const existingData = reqSnap.data() || {};
      return {
        ok: true,
        deduplicated: true,
        requestId,
        submittedAtMs: Number(existingData.submittedAtMs || submittedAtMs),
      };
    }

    const cleanValues: Record<string, string> = {};
    for (const [k, v] of Object.entries(payload.values || {})) {
      if (/^[a-zA-Z0-9_-]{1,64}$/.test(k)) {
        cleanValues[k] = String(v ?? '').slice(0, 4000);
      }
    }
    const cleanLabels: Record<string, string> = {};
    for (const [k, v] of Object.entries(payload.fieldLabels || {})) {
      if (/^[a-zA-Z0-9_-]{1,64}$/.test(k)) {
        cleanLabels[k] = String(v ?? '').slice(0, 120);
      }
    }

    tx.set(reqRef, {
      workspaceId: WORKSPACE_ID,
      requestId,
      idempotencyKeyHash: idemHash,
      submittedAtMs,
      submittedAt,
      retentionDeleteAt,
      values: cleanValues,
      fieldLabels: cleanLabels,
      name: String(payload.name || '').slice(0, 120),
      email: String(payload.email || '').slice(0, 200),
      title: String(payload.title || '').slice(0, 200),
      requestingTeam: String(payload.requestingTeam || '').slice(0, 120),
      requestCategory: String(payload.requestCategory || '').slice(0, 120),
      primaryUseCase: String(payload.primaryUseCase || '').slice(0, 2000),
      relatedLink: String(payload.relatedLink || '').slice(0, 500),
      description: String(payload.description || '').slice(0, 4000),
      source: 'Public Request Form',
      status: 'new_unassigned' as TaskStatus,
      priority: 'medium' as TaskPriority,
      assignedToId: '',
      assignedToName: '',
      assignmentDateMs: 0,
      lastUpdatedMs: submittedAtMs,
      internalInstructions: '',
      updateNote: '',
      delayReason: '',
      improvementNote: '',
      completedAtMs: 0,
      tatLabel: '1 Day',
      tatDeadlineMs: submittedAtMs + 24 * 3600000,
      commentCount: 0,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (idemRef) {
      tx.set(idemRef, {
        workspaceId: WORKSPACE_ID,
        requestId,
        submittedAtMs,
        retentionDeleteAt,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    return {
      ok: true,
      deduplicated: false,
      requestId,
      submittedAtMs,
    };
  });
}

export async function listPublicRequestsFromFirestore(): Promise<PublicRequestRecord[]> {
  const db = getAdminFirestore();
  const cutoffMs = Date.now() - RETENTION_MS;
  const snap = await db
    .collection(COLLECTION_REQUESTS)
    .where('workspaceId', '==', WORKSPACE_ID)
    .where('submittedAtMs', '>=', cutoffMs)
    .orderBy('submittedAtMs', 'desc')
    .limit(500)
    .get();

  const records: PublicRequestRecord[] = [];
  for (const docSnap of snap.docs) {
    const data = docSnap.data() || {};
    const commentCount = Number(data.commentCount || 0);
    let comments: PublicRequestComment[] = [];

    if (commentCount > 0) {
      const commentSnap = await docSnap.ref
        .collection(SUBCOLLECTION_COMMENTS)
        .orderBy('createdAtMs', 'asc')
        .limit(200)
        .get();
      comments = commentSnap.docs.map((c) => {
        const cd = c.data() || {};
        return {
          id: String(cd.id || c.id),
          authorName: String(cd.authorName || 'Member'),
          authorMemberId: String(cd.authorMemberId || ''),
          authorRole: (cd.authorRole as UserRole) || 'resource',
          text: String(cd.text || ''),
          createdAtMs: Number(cd.createdAtMs || 0),
        };
      });
    }

    const submittedAtMs = Number(data.submittedAtMs || 0);
    records.push({
      requestId: String(data.requestId || docSnap.id),
      submittedAtMs,
      values:
        data.values && typeof data.values === 'object'
          ? (data.values as Record<string, string>)
          : {},
      fieldLabels:
        data.fieldLabels && typeof data.fieldLabels === 'object'
          ? (data.fieldLabels as Record<string, string>)
          : {},
      name: String(data.name || ''),
      email: String(data.email || ''),
      title: String(data.title || ''),
      requestingTeam: String(data.requestingTeam || ''),
      requestCategory: String(data.requestCategory || ''),
      primaryUseCase: String(data.primaryUseCase || ''),
      relatedLink: String(data.relatedLink || ''),
      description: String(data.description || ''),
      source: 'Public Request Form',
      status: (data.status as TaskStatus) || 'new_unassigned',
      priority: (data.priority as TaskPriority) || 'medium',
      assignedToId: String(data.assignedToId || ''),
      assignedToName: String(data.assignedToName || ''),
      assignmentDateMs: Number(data.assignmentDateMs || 0),
      lastUpdatedMs: Number(data.lastUpdatedMs || submittedAtMs),
      internalInstructions: String(data.internalInstructions || ''),
      internalComments: comments,
      updateNote: String(data.updateNote || ''),
      delayReason: String(data.delayReason || ''),
      improvementNote: String(data.improvementNote || ''),
      completedAtMs: Number(data.completedAtMs || 0),
      tatLabel: String(data.tatLabel || '1 Day'),
      tatDeadlineMs: Number(data.tatDeadlineMs || submittedAtMs + 24 * 3600000),
    });
  }

  return records;
}

export async function patchPublicRequestInFirestore(
  requestId: string,
  expectedLastUpdatedMs: number,
  patch: Record<string, unknown>
): Promise<
  | { ok: true; requestId: string; lastUpdatedMs: number }
  | { ok: false; status: number; conflict?: boolean; error: string }
> {
  const db = getAdminFirestore();
  const reqRef = db.collection(COLLECTION_REQUESTS).doc(requestId);
  const nowMs = Date.now();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) {
      return {
        ok: false as const,
        status: 404,
        error: 'Request ID not found in Firebase.',
      };
    }

    const existing = snap.data() || {};
    const currentUpdatedMs = Number(existing.lastUpdatedMs || 0);
    if (expectedLastUpdatedMs > 0 && currentUpdatedMs > expectedLastUpdatedMs) {
      return {
        ok: false as const,
        status: 409,
        conflict: true,
        error: 'A newer update already exists in Firebase. Please refresh and try again.',
      };
    }

    // Never modify submittedAtMs, submittedAt, or retentionDeleteAt — retention is strictly based on original submission time.
    const updates: Record<string, unknown> = {
      lastUpdatedMs: nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    };

    const allowedKeys = [
      'status',
      'priority',
      'assignedToId',
      'assignedToName',
      'assignmentDateMs',
      'internalInstructions',
      'updateNote',
      'delayReason',
      'improvementNote',
      'completedAtMs',
      'tatLabel',
      'tatDeadlineMs',
    ];
    for (const k of allowedKeys) {
      if (patch[k] !== undefined) {
        updates[k] = patch[k];
      }
    }

    const newComment = patch.newComment as
      | {
          id?: string;
          authorUid?: string;
          authorMemberId?: string;
          authorName?: string;
          authorRole?: string;
          text?: string;
          createdAtMs?: number;
        }
      | undefined;

    if (newComment && typeof newComment === 'object' && newComment.text) {
      const commentId =
        newComment.id && /^[a-zA-Z0-9_-]{1,128}$/.test(newComment.id)
          ? newComment.id
          : `cmt_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
      const commentRef = reqRef.collection(SUBCOLLECTION_COMMENTS).doc(commentId);
      const retentionDeleteAt =
        existing.retentionDeleteAt instanceof Timestamp
          ? existing.retentionDeleteAt
          : Timestamp.fromMillis(Number(existing.submittedAtMs || nowMs) + RETENTION_MS);

      tx.set(commentRef, {
        workspaceId: WORKSPACE_ID,
        requestId,
        id: commentId,
        authorMemberId: String(newComment.authorMemberId || '').slice(0, 128),
        authorName: String(newComment.authorName || 'Member').slice(0, 100),
        authorRole: String(newComment.authorRole || 'resource').slice(0, 32),
        text: String(newComment.text).slice(0, 2000),
        createdAtMs: Number(newComment.createdAtMs || nowMs),
        createdAt: FieldValue.serverTimestamp(),
        retentionDeleteAt,
      });
      updates.commentCount = FieldValue.increment(1);
    }

    tx.update(reqRef, updates);
    return { ok: true as const, requestId, lastUpdatedMs: nowMs };
  });
}

export async function deletePublicRequestFromFirestore(
  requestId: string
): Promise<
  | {
      ok: true;
      requestId: string;
      deletedComments: number;
      deletedIdempotencyKeys: number;
      deletedNotifications: number;
      deletedAuditLogs: number;
    }
  | { ok: false; status: number; error: string }
> {
  const db = getAdminFirestore();
  const reqRef = db.collection(COLLECTION_REQUESTS).doc(requestId);
  const reqSnap = await reqRef.get();
  if (!reqSnap.exists) {
    return {
      ok: false,
      status: 404,
      error: 'Request ID not found in Firebase.',
    };
  }

  const data = reqSnap.data() || {};
  const reqId = String(data.requestId || reqSnap.id);

  let deletedComments = 0;
  let deletedIdempotencyKeys = 0;
  let deletedNotifications = 0;
  let deletedAuditLogs = 0;

  const commentsSnap = await reqRef.collection(SUBCOLLECTION_COMMENTS).get();
  if (!commentsSnap.empty) {
    deletedComments = await deleteDocRefsInBatches(
      db,
      commentsSnap.docs.map((d) => d.ref)
    );
  }

  const idemSnap = await db
    .collection(COLLECTION_IDEMPOTENCY)
    .where('requestId', '==', reqId)
    .get();
  if (!idemSnap.empty) {
    deletedIdempotencyKeys = await deleteDocRefsInBatches(
      db,
      idemSnap.docs.map((d) => d.ref)
    );
  }

  const notifSnap = await db
    .collection(COLLECTION_NOTIFICATIONS)
    .where('workspaceId', '==', WORKSPACE_ID)
    .where('taskId', '==', reqId)
    .get();
  if (!notifSnap.empty) {
    deletedNotifications = await deleteDocRefsInBatches(
      db,
      notifSnap.docs.map((d) => d.ref)
    );
  }

  const auditSnap = await db
    .collection(COLLECTION_AUDIT_LOGS)
    .where('workspaceId', '==', WORKSPACE_ID)
    .where('taskId', '==', reqId)
    .get();
  if (!auditSnap.empty) {
    deletedAuditLogs = await deleteDocRefsInBatches(
      db,
      auditSnap.docs.map((d) => d.ref)
    );
  }

  await reqRef.delete();

  return {
    ok: true,
    requestId: reqId,
    deletedComments,
    deletedIdempotencyKeys,
    deletedNotifications,
    deletedAuditLogs,
  };
}

export interface RetentionCleanupSummary {
  runId: string;
  runAtMs: number;
  triggeredBy: 'cloud_function_schedule' | 'server_schedule';
  retentionDays: number;
  cutoffMs: number;
  deletedRequests: number;
  deletedComments: number;
  deletedIdempotencyKeys: number;
  deletedNotifications: number;
  deletedAuditLogs: number;
  deletedRetentionLogs: number;
  status: 'completed' | 'failed';
  durationMs: number;
  errorMessage?: string;
}

async function deleteDocRefsInBatches(
  db: ReturnType<typeof getAdminFirestore>,
  refs: FirebaseFirestore.DocumentReference[]
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = db.batch();
    for (const ref of chunk) batch.delete(ref);
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

/**
 * Automated daily 12-month (365-day) retention cleanup.
 * Deletes ONLY Public Request Form responses (and their linked comments, idempotency keys,
 * notifications, and audit logs) whose original submission timestamp is strictly older than 365 days.
 * Never modifies or deletes records within the latest 12 months, and never touches internal tasks.
 */
export async function runPublicRequestRetentionCleanup(
  triggeredBy: 'cloud_function_schedule' | 'server_schedule'
): Promise<RetentionCleanupSummary> {
  const startedAtMs = Date.now();
  const cutoffMs = startedAtMs - RETENTION_MS;
  const runId = `ret_${startedAtMs}_${crypto.randomBytes(3).toString('hex')}`;
  const db = getAdminFirestore();

  let deletedRequests = 0;
  let deletedComments = 0;
  let deletedIdempotencyKeys = 0;
  let deletedNotifications = 0;
  let deletedAuditLogs = 0;
  let deletedRetentionLogs = 0;

  try {
    // 1. Delete expired publicRequests + all linked records in bounded pages
    while (true) {
      const expiredSnap = await db
        .collection(COLLECTION_REQUESTS)
        .where('workspaceId', '==', WORKSPACE_ID)
        .where('submittedAtMs', '<', cutoffMs)
        .orderBy('submittedAtMs', 'asc')
        .limit(50)
        .get();

      if (expiredSnap.empty) break;

      const refsToDelete: FirebaseFirestore.DocumentReference[] = [];
      let foundEligible = 0;

      for (const reqDoc of expiredSnap.docs) {
        const data = reqDoc.data() || {};
        const subMs = typeof data.submittedAtMs === 'number' ? data.submittedAtMs : NaN;
        const subTsMs =
          data.submittedAt instanceof Timestamp ? data.submittedAt.toMillis() : subMs;

        // Hard safety guard: require valid original submission timestamp strictly older than 365 days.
        if (!Number.isFinite(subMs) || subMs >= cutoffMs || subTsMs >= cutoffMs) {
          continue;
        }
        foundEligible += 1;
        const reqId = String(data.requestId || reqDoc.id);

        // Linked comments subcollection
        const commentsSnap = await reqDoc.ref.collection(SUBCOLLECTION_COMMENTS).get();
        if (!commentsSnap.empty) {
          deletedComments += await deleteDocRefsInBatches(
            db,
            commentsSnap.docs.map((d) => d.ref)
          );
        }

        // Linked idempotency markers
        const idemSnap = await db
          .collection(COLLECTION_IDEMPOTENCY)
          .where('requestId', '==', reqId)
          .get();
        if (!idemSnap.empty) {
          deletedIdempotencyKeys += await deleteDocRefsInBatches(
            db,
            idemSnap.docs.map((d) => d.ref)
          );
        }

        // Linked notifications tied strictly to this expired public request ID
        const notifSnap = await db
          .collection(COLLECTION_NOTIFICATIONS)
          .where('workspaceId', '==', WORKSPACE_ID)
          .where('taskId', '==', reqId)
          .get();
        if (!notifSnap.empty) {
          deletedNotifications += await deleteDocRefsInBatches(
            db,
            notifSnap.docs.map((d) => d.ref)
          );
        }

        // Linked audit log records tied strictly to this expired public request ID
        const auditSnap = await db
          .collection(COLLECTION_AUDIT_LOGS)
          .where('workspaceId', '==', WORKSPACE_ID)
          .where('taskId', '==', reqId)
          .get();
        if (!auditSnap.empty) {
          deletedAuditLogs += await deleteDocRefsInBatches(
            db,
            auditSnap.docs.map((d) => d.ref)
          );
        }

        refsToDelete.push(reqDoc.ref);
      }

      if (refsToDelete.length > 0) {
        deletedRequests += await deleteDocRefsInBatches(db, refsToDelete);
      }
      if (foundEligible === 0 || expiredSnap.size < 50) break;
    }

    // 2. Sweep any orphaned expired idempotency records (> 365 days old)
    const staleIdemSnap = await db
      .collection(COLLECTION_IDEMPOTENCY)
      .where('workspaceId', '==', WORKSPACE_ID)
      .where('submittedAtMs', '<', cutoffMs)
      .limit(200)
      .get();
    if (!staleIdemSnap.empty) {
      deletedIdempotencyKeys += await deleteDocRefsInBatches(
        db,
        staleIdemSnap.docs.map((d) => d.ref)
      );
    }

    // 3. Sweep old retention cleanup logs (> 365 days old)
    const staleLogsSnap = await db
      .collection(COLLECTION_RETENTION_LOGS)
      .where('workspaceId', '==', WORKSPACE_ID)
      .where('runAtMs', '<', cutoffMs)
      .limit(200)
      .get();
    if (!staleLogsSnap.empty) {
      deletedRetentionLogs += await deleteDocRefsInBatches(
        db,
        staleLogsSnap.docs.map((d) => d.ref)
      );
    }

    const summary: RetentionCleanupSummary = {
      runId,
      runAtMs: startedAtMs,
      triggeredBy,
      retentionDays: RETENTION_DAYS,
      cutoffMs,
      deletedRequests,
      deletedComments,
      deletedIdempotencyKeys,
      deletedNotifications,
      deletedAuditLogs,
      deletedRetentionLogs,
      status: 'completed',
      durationMs: Date.now() - startedAtMs,
    };

    await db.collection(COLLECTION_RETENTION_LOGS).doc(runId).set({
      workspaceId: WORKSPACE_ID,
      ...summary,
      runAt: FieldValue.serverTimestamp(),
      retentionDeleteAt: Timestamp.fromMillis(startedAtMs + RETENTION_MS),
    });
    return summary;
  } catch (err) {
    const summary: RetentionCleanupSummary = {
      runId,
      runAtMs: startedAtMs,
      triggeredBy,
      retentionDays: RETENTION_DAYS,
      cutoffMs,
      deletedRequests,
      deletedComments,
      deletedIdempotencyKeys,
      deletedNotifications,
      deletedAuditLogs,
      deletedRetentionLogs,
      status: 'failed',
      durationMs: Date.now() - startedAtMs,
      errorMessage: err instanceof Error ? err.message : 'Retention cleanup failed.',
    };
    try {
      await db.collection(COLLECTION_RETENTION_LOGS).doc(runId).set({
        workspaceId: WORKSPACE_ID,
        ...summary,
        runAt: FieldValue.serverTimestamp(),
        retentionDeleteAt: Timestamp.fromMillis(startedAtMs + RETENTION_MS),
      });
    } catch {
      // Avoid cascading error if IAM isn't ready yet
    }
    throw err;
  }
}

export interface RetentionStatusResponse {
  retentionDays: number;
  cutoffMs: number;
  activeCount: number;
  oldestSubmittedAtMs: number | null;
  lastRun: RetentionCleanupSummary | null;
}

export async function getRetentionStatusFromFirestore(): Promise<RetentionStatusResponse> {
  const db = getAdminFirestore();
  const cutoffMs = Date.now() - RETENTION_MS;

  const [countSnap, oldestSnap, lastRunSnap] = await Promise.all([
    db
      .collection(COLLECTION_REQUESTS)
      .where('workspaceId', '==', WORKSPACE_ID)
      .where('submittedAtMs', '>=', cutoffMs)
      .count()
      .get(),
    db
      .collection(COLLECTION_REQUESTS)
      .where('workspaceId', '==', WORKSPACE_ID)
      .orderBy('submittedAtMs', 'asc')
      .limit(1)
      .get(),
    db
      .collection(COLLECTION_RETENTION_LOGS)
      .where('workspaceId', '==', WORKSPACE_ID)
      .orderBy('runAtMs', 'desc')
      .limit(1)
      .get(),
  ]);

  const oldestDoc = oldestSnap.docs[0]?.data();
  const lastRunDoc = lastRunSnap.docs[0]?.data();

  return {
    retentionDays: RETENTION_DAYS,
    cutoffMs,
    activeCount: Number(countSnap.data().count || 0),
    oldestSubmittedAtMs:
      oldestDoc && typeof oldestDoc.submittedAtMs === 'number'
        ? oldestDoc.submittedAtMs
        : null,
    lastRun: lastRunDoc
      ? {
          runId: String(lastRunDoc.runId || lastRunSnap.docs[0].id),
          runAtMs: Number(lastRunDoc.runAtMs || 0),
          triggeredBy:
            lastRunDoc.triggeredBy === 'cloud_function_schedule'
              ? 'cloud_function_schedule'
              : 'server_schedule',
          retentionDays: Number(lastRunDoc.retentionDays || RETENTION_DAYS),
          cutoffMs: Number(lastRunDoc.cutoffMs || cutoffMs),
          deletedRequests: Number(lastRunDoc.deletedRequests || 0),
          deletedComments: Number(lastRunDoc.deletedComments || 0),
          deletedIdempotencyKeys: Number(lastRunDoc.deletedIdempotencyKeys || 0),
          deletedNotifications: Number(lastRunDoc.deletedNotifications || 0),
          deletedAuditLogs: Number(lastRunDoc.deletedAuditLogs || 0),
          deletedRetentionLogs: Number(lastRunDoc.deletedRetentionLogs || 0),
          status: lastRunDoc.status === 'failed' ? 'failed' : 'completed',
          durationMs: Number(lastRunDoc.durationMs || 0),
          errorMessage: lastRunDoc.errorMessage
            ? String(lastRunDoc.errorMessage)
            : undefined,
        }
      : null,
  };
}
