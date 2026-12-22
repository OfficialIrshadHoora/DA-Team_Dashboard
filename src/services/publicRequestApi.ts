import {
  PublicFormConfig,
  PublicFormField,
  PublicRequestConnectionStatus,
  PublicRequestRecord,
} from '../types';

export interface PublicFormFetchResponse {
  version: number;
  fields: PublicFormField[];
}

export interface PublicSubmitResponse {
  ok: boolean;
  requestId?: string;
  deduplicated?: boolean;
  submittedAtMs?: number;
  title?: string;
  configured?: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
}

export interface AdminFormConfigResponse {
  config: PublicFormConfig;
  connection: PublicRequestConnectionStatus;
}

export interface PublicRequestsListResponse {
  ok: boolean;
  configured: boolean;
  spreadsheetId?: string;
  worksheetName?: string;
  requests: PublicRequestRecord[];
  fetchedAtMs?: number;
  error?: string;
}

export async function fetchPublishedPublicForm(): Promise<PublicFormFetchResponse> {
  const resp = await fetch('/api/public-request/form', {
    cache: 'no-store',
  });
  const data = (await resp.json().catch(() => ({}))) as Partial<PublicFormFetchResponse> & {
    error?: string;
  };
  if (!resp.ok || !Array.isArray(data.fields)) {
    throw new Error(data.error || 'Unable to load the request form right now.');
  }
  return {
    version: Number(data.version || 1),
    fields: data.fields,
  };
}

export async function submitPublicRequest(payload: {
  values: Record<string, string>;
  idempotencyKey: string;
  website_url_confirm?: string;
}): Promise<PublicSubmitResponse> {
  const resp = await fetch('/api/public-request/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as PublicSubmitResponse;
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      configured: data.configured,
      error: data.error || 'Unable to submit your request right now. Please try again.',
      fieldErrors: data.fieldErrors,
    };
  }
  return data;
}

export async function fetchAdminPublicFormConfig(
  idToken: string
): Promise<AdminFormConfigResponse> {
  const resp = await fetch('/api/public-requests/config', {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: 'no-store',
  });
  const data = (await resp.json().catch(() => ({}))) as Partial<AdminFormConfigResponse> & {
    error?: string;
  };
  if (!resp.ok || !data.config || !data.connection) {
    throw new Error(data.error || 'Unable to load form configuration.');
  }
  return { config: data.config, connection: data.connection };
}

export async function saveAdminPublicFormConfig(
  idToken: string,
  payload: { fields?: PublicFormField[]; restoreDefaults?: boolean }
): Promise<{
  ok: boolean;
  config: PublicFormConfig;
  syncedToSheets: boolean;
  sheetSyncWarning?: string;
}> {
  const resp = await fetch('/api/public-requests/config', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    config?: PublicFormConfig;
    syncedToSheets?: boolean;
    sheetSyncWarning?: string;
    error?: string;
  };
  if (!resp.ok || !data.ok || !data.config) {
    throw new Error(data.error || 'Unable to publish form changes.');
  }
  return {
    ok: true,
    config: data.config,
    syncedToSheets: Boolean(data.syncedToSheets),
    sheetSyncWarning: data.sheetSyncWarning,
  };
}

export async function checkPublicFirebaseConnection(idToken: string): Promise<{
  ok: boolean;
  serverTimeMs?: number;
  retention?: PublicRequestConnectionStatus['retention'];
  error?: string;
  configured?: boolean;
}> {
  const resp = await fetch('/api/public-requests/test-connection', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    serverTimeMs?: number;
    retention?: PublicRequestConnectionStatus['retention'];
    error?: string;
    configured?: boolean;
  };
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      configured: data.configured,
      error: data.error || 'Unable to reach Firebase Firestore.',
    };
  }
  return {
    ok: true,
    serverTimeMs: data.serverTimeMs,
    retention: data.retention,
  };
}

export const testPublicSheetsConnection = checkPublicFirebaseConnection;

export async function deletePublicRequest(
  idToken: string,
  requestId: string
): Promise<{
  ok: true;
  requestId: string;
  deletedComments: number;
  deletedIdempotencyKeys: number;
  deletedNotifications: number;
  deletedAuditLogs: number;
}> {
  const resp = await fetch(`/api/public-requests/${encodeURIComponent(requestId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    requestId?: string;
    deletedComments?: number;
    deletedIdempotencyKeys?: number;
    deletedNotifications?: number;
    deletedAuditLogs?: number;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Unable to delete public request from Firebase.');
  }
  return {
    ok: true,
    requestId: data.requestId || requestId,
    deletedComments: Number(data.deletedComments || 0),
    deletedIdempotencyKeys: Number(data.deletedIdempotencyKeys || 0),
    deletedNotifications: Number(data.deletedNotifications || 0),
    deletedAuditLogs: Number(data.deletedAuditLogs || 0),
  };
}

export async function fetchPublicRequestsList(
  idToken: string
): Promise<PublicRequestsListResponse> {
  let resp: Response | null = null;
  let lastFetchErr: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      resp = await fetch('/api/public-requests', {
        headers: { Authorization: `Bearer ${idToken}` },
        cache: 'no-store',
      });
      if (resp.status >= 502 && resp.status <= 504 && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      break;
    } catch (err) {
      lastFetchErr = err;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
    }
  }

  if (!resp) {
    throw new Error(
      lastFetchErr instanceof Error && lastFetchErr.message
        ? `Unable to reach the server for public requests (${lastFetchErr.message}).`
        : 'Unable to reach the server for public requests.'
    );
  }

  const contentType = resp.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const err = new Error(
      `Public requests API returned an unexpected response (HTTP ${resp.status}). Please redeploy or refresh the app.`
    ) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }

  const data = (await resp.json().catch(() => ({}))) as Partial<PublicRequestsListResponse> & {
    error?: string;
  };
  if (!resp.ok || data.ok === false) {
    const err = new Error(
      data.error || `Unable to load public requests from Firebase (HTTP ${resp.status}).`
    ) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  return {
    ok: true,
    configured: Boolean(data.configured),
    spreadsheetId: data.spreadsheetId,
    worksheetName: data.worksheetName,
    requests: Array.isArray(data.requests) ? data.requests : [],
    fetchedAtMs: data.fetchedAtMs,
  };
}

export async function patchPublicRequest(
  idToken: string,
  requestId: string,
  payload: {
    status?: string;
    priority?: string;
    assignedToId?: string;
    assignedToName?: string;
    assignmentDateMs?: number;
    internalInstructions?: string;
    updateNote?: string;
    delayReason?: string;
    improvementNote?: string;
    completedAtMs?: number;
    tatLabel?: string;
    tatDeadlineMs?: number;
    newCommentText?: string;
    expectedLastUpdatedMs?: number;
  }
): Promise<{
  ok: boolean;
  requestId: string;
  lastUpdatedMs: number;
  conflict?: boolean;
}> {
  const resp = await fetch(`/api/public-requests/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    requestId?: string;
    lastUpdatedMs?: number;
    conflict?: boolean;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    const err = new Error(data.error || 'Unable to save update to Firebase.') as Error & {
      conflict?: boolean;
    };
    err.conflict = Boolean(data.conflict);
    throw err;
  }
  return {
    ok: true,
    requestId: data.requestId || requestId,
    lastUpdatedMs: data.lastUpdatedMs || Date.now(),
  };
}
