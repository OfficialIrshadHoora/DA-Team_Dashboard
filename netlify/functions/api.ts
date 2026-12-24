import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import { getStore } from '@netlify/blobs';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  checkSubmissionRateLimit,
  createDefaultPublicFormConfig,
  getPublicSafeFormFields,
  PublicFormConfig,
  sanitizeFormConfigInput,
  sanitizePublicRequestPatch,
  validateAndBuildPublicSubmission,
} from '../../shared/publicRequestBackend';
import {
  configureFirebaseAdminDefaults,
  deletePublicRequestFromFirestore,
  formatFirestoreBackendError,
  getRetentionStatusFromFirestore,
  listPublicRequestsFromFirestore,
  patchPublicRequestInFirestore,
  resolveFirestoreFormConfig,
  RETENTION_DAYS,
  saveFirestoreFormConfig,
  submitPublicRequestToFirestore,
} from '../../shared/firebasePublicRequests';

configureFirebaseAdminDefaults({
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
});

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
  'audio/m4a',
  'audio/x-m4a',
]);

const VOICE_TO_ENGLISH_INSTRUCTION =
  'Listen carefully to the audio clip. Regardless of which language the speaker uses (including Hindi, Marathi, Hinglish, regional languages, or any other language), transcribe and translate their speech into clear, natural, properly punctuated English text only. Output ONLY the English text — no quotes, no labels, no commentary, no original-language text. If the audio contains only silence or no intelligible speech, output nothing.';

let cachedGeminiKey = '';
let cachedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getEnv('GEMINI_API_KEY');
  if (!apiKey) return null;
  if (!cachedGeminiClient || cachedGeminiKey !== apiKey) {
    cachedGeminiKey = apiKey;
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedGeminiClient;
}

function normalizeAudioMimeType(raw: unknown): string {
  const clean = String(raw || '').split(';')[0].trim().toLowerCase();
  if (clean === 'audio/m4a' || clean === 'audio/x-m4a') return 'audio/mp4';
  if (clean === 'audio/x-wav') return 'audio/wav';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  return ALLOWED_AUDIO_MIME_TYPES.has(clean) ? clean : '';
}

const MS_FORMS_OFFICIAL_URL = 'https://forms.cloud.microsoft/r/0qZeAgMqej';
const STORE_NAME = 'hoora-webhook-queue';
const STATE_KEY = 'queue-state-v1';
const FORM_CONFIG_KEY = 'public-form-config-v1';
let memoryPublicFormConfig: PublicFormConfig = createDefaultPublicFormConfig();

const FIREBASE_WEB_API_KEY = String(firebaseConfig.apiKey || '').trim();
const FIREBASE_PROJECT_ID = String(firebaseConfig.projectId || '').trim();
const FIRESTORE_DATABASE_ID =
  String(firebaseConfig.firestoreDatabaseId || '').trim() || '(default)';

export interface QueuedWebhookSubmission {
  sourceSystem: 'microsoft_forms' | 'hoora_launchpad';
  externalTicketId: string;
  title: string;
  description: string;
  requesterName: string;
  requesterTeam: string;
  priority: 'low' | 'medium' | 'high';
  taskType: 'daily' | 'regular' | 'bigger';
  tatLabel: string;
  tatDeadlineMs: number;
  submittedAtMs: number;
  externalUrl: string;
  submittedResponseSummary: string;
  rawPayloadSnapshot: string;
  receivedAtMs: number;
}

interface WebhookQueueState {
  pending: QueuedWebhookSubmission[];
  recentProcessedIds: string[];
  lastWebhookAtMs: number;
  lastWebhookStatus: 'idle' | 'success' | 'duplicate' | 'failed';
  lastWebhookError: string;
}

const DEFAULT_QUEUE_STATE: WebhookQueueState = {
  pending: [],
  recentProcessedIds: [],
  lastWebhookAtMs: 0,
  lastWebhookStatus: 'idle',
  lastWebhookError: '',
};

let memoryQueueState: WebhookQueueState = { ...DEFAULT_QUEUE_STATE };

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function getEnv(name: string): string {
  try {
    const netlifyGlobal = (globalThis as { Netlify?: { env?: { get?: (k: string) => string | undefined } } }).Netlify;
    const fromNetlify = netlifyGlobal?.env?.get?.(name);
    if (typeof fromNetlify === 'string') return fromNetlify.trim();
  } catch {
    // Fallback to process.env
  }
  return String(process.env[name] || '').trim();
}

function getAdminEmailAllowlist(): Set<string> {
  const configured = getEnv('ADMIN_EMAILS')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const defaults = ['irshad.hoora@gmail.com', 'md.irshad@hoora.me'];
  return new Set([...defaults, ...configured]);
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

async function verifyFirebaseBearerToken(
  req: Request
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (!token || !FIREBASE_WEB_API_KEY) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_WEB_API_KEY
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
      }>;
    };
    const u = data.users?.[0];
    if (!u?.localId || !u?.email || !u.emailVerified) return null;
    return {
      uid: u.localId,
      email: u.email.toLowerCase(),
      emailVerified: Boolean(u.emailVerified),
      idToken: token,
    };
  } catch {
    return null;
  }
}

async function verifyAdminCaller(
  req: Request
): Promise<VerifiedFirebaseUser | null> {
  const user = await verifyFirebaseBearerToken(req);
  if (!user) return null;
  if (getAdminEmailAllowlist().has(user.email)) return user;
  if (!FIREBASE_PROJECT_ID) return null;

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(
      FIRESTORE_DATABASE_ID
    )}/documents/userLinks/${encodeURIComponent(user.uid)}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${user.idToken}` },
    });
    if (!resp.ok) return null;
    const docData = (await resp.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    if (docData.fields?.role?.stringValue === 'admin') {
      return user;
    }
    return null;
  } catch {
    return null;
  }
}

interface VerifiedWorkspaceMember extends VerifiedFirebaseUser {
  memberId: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
  isReadOnly: boolean;
}

async function verifyWorkspaceMember(
  req: Request
): Promise<VerifiedWorkspaceMember | null> {
  const user = await verifyFirebaseBearerToken(req);
  if (!user) return null;
  const allowlistedAdmin = getAdminEmailAllowlist().has(user.email);

  if (FIREBASE_PROJECT_ID) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_PROJECT_ID
      )}/databases/${encodeURIComponent(
        FIRESTORE_DATABASE_ID
      )}/documents/userLinks/${encodeURIComponent(user.uid)}`;
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${user.idToken}` },
      });
      if (resp.ok) {
        const docData = (await resp.json()) as {
          fields?: {
            role?: { stringValue?: string };
            memberId?: { stringValue?: string };
            displayName?: { stringValue?: string };
          };
        };
        const role = String(docData.fields?.role?.stringValue || 'resource').toLowerCase();
        const isAdmin = allowlistedAdmin || role === 'admin';
        return {
          ...user,
          memberId: String(docData.fields?.memberId?.stringValue || (isAdmin ? 'mem_irshad' : '')),
          displayName: String(docData.fields?.displayName?.stringValue || user.email.split('@')[0]),
          role: isAdmin ? 'admin' : role,
          isAdmin,
          isReadOnly: role === 'manager' || role === 'director',
        };
      }
    } catch {
      // Fall through to allowlist check
    }
  }

  if (allowlistedAdmin) {
    return {
      ...user,
      memberId: 'mem_irshad',
      displayName: 'Irshad',
      role: 'admin',
      isAdmin: true,
      isReadOnly: false,
    };
  }
  return null;
}

async function loadBlobsFormConfig(): Promise<PublicFormConfig> {
  try {
    const store = getStore(STORE_NAME);
    const parsed = (await store.get(FORM_CONFIG_KEY, {
      type: 'json',
    })) as Partial<PublicFormConfig> | null;
    if (parsed && Array.isArray(parsed.fields) && parsed.fields.length > 0) {
      return {
        version: Number(parsed.version || 1),
        updatedAtMs: Number(parsed.updatedAtMs || 0),
        updatedByName: String(parsed.updatedByName || 'Admin'),
        fields: parsed.fields,
        archivedFields: Array.isArray(parsed.archivedFields) ? parsed.archivedFields : [],
      };
    }
  } catch {
    // Fallback to in-memory config
  }
  return memoryPublicFormConfig;
}

async function saveBlobsFormConfig(config: PublicFormConfig): Promise<void> {
  memoryPublicFormConfig = config;
  try {
    const store = getStore(STORE_NAME);
    await store.setJSON(FORM_CONFIG_KEY, config);
  } catch {
    // Ignore outside Blobs runtime
  }
}

async function resolvePublicFormConfig(): Promise<PublicFormConfig> {
  return resolveFirestoreFormConfig();
}

function getClientIpFromRequest(req: Request): string {
  const xff = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  const netlifyIp = (req.headers.get('x-nf-client-connection-ip') || '').trim();
  return netlifyIp || xff || 'unknown';
}

function verifyWebhookSecret(req: Request, expectedSecret: string): boolean {
  if (!expectedSecret) return false;
  const headerSecret = (req.headers.get('x-webhook-secret') || '').trim();
  const authHeader = (req.headers.get('authorization') || '').trim();
  const bearerSecret = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const provided = headerSecret || bearerSecret;
  if (!provided) return false;

  const expectedDigest = crypto.createHash('sha256').update(expectedSecret).digest();
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

async function loadQueueState(): Promise<WebhookQueueState> {
  try {
    const store = getStore(STORE_NAME);
    const parsed = (await store.get(STATE_KEY, {
      type: 'json',
    })) as Partial<WebhookQueueState> | null;
    if (parsed && typeof parsed === 'object') {
      return {
        pending: Array.isArray(parsed.pending) ? parsed.pending.slice(-200) : [],
        recentProcessedIds: Array.isArray(parsed.recentProcessedIds)
          ? parsed.recentProcessedIds.slice(-500)
          : [],
        lastWebhookAtMs: Number(parsed.lastWebhookAtMs || 0),
        lastWebhookStatus:
          (parsed.lastWebhookStatus as WebhookQueueState['lastWebhookStatus']) ||
          'idle',
        lastWebhookError: String(parsed.lastWebhookError || ''),
      };
    }
  } catch {
    // Fallback to in-memory state if Blobs store is unavailable
  }
  return {
    ...memoryQueueState,
    pending: [...memoryQueueState.pending],
    recentProcessedIds: [...memoryQueueState.recentProcessedIds],
  };
}

async function saveQueueState(next: WebhookQueueState): Promise<void> {
  const sanitized: WebhookQueueState = {
    pending: next.pending.slice(-200),
    recentProcessedIds: next.recentProcessedIds.slice(-500),
    lastWebhookAtMs: next.lastWebhookAtMs,
    lastWebhookStatus: next.lastWebhookStatus,
    lastWebhookError: next.lastWebhookError.slice(0, 500),
  };
  memoryQueueState = sanitized;
  try {
    const store = getStore(STORE_NAME);
    await store.setJSON(STATE_KEY, sanitized);
  } catch {
    // Ignore Blobs write fallback outside Netlify Blobs runtime
  }
}

function sanitizeHttpUrl(raw: unknown, fallback = ''): string {
  const str = String(raw || '').trim();
  if (!str) return fallback;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 500);
    }
  } catch {
    // Ignore malformed URLs
  }
  return fallback;
}

function normalizePriorityValue(raw: unknown): 'low' | 'medium' | 'high' {
  const val = String(raw || '').trim().toLowerCase();
  if (
    val === 'high' ||
    val === 'urgent' ||
    val === 'critical' ||
    val === 'blocker' ||
    val === 'p0' ||
    val === 'p1'
  ) {
    return 'high';
  }
  if (val === 'low' || val === 'p3') return 'low';
  return 'medium';
}

function normalizeTaskTypeValue(raw: unknown): 'daily' | 'regular' | 'bigger' {
  const val = String(raw || '').trim().toLowerCase();
  if (
    val === 'daily' ||
    val.includes('recurr') ||
    val.includes('mis') ||
    val.includes('schedul')
  ) {
    return 'daily';
  }
  if (
    val === 'bigger' ||
    val.includes('project') ||
    val.includes('epic') ||
    val.includes('dashboard')
  ) {
    return 'bigger';
  }
  return 'regular';
}

function formatMsFormsSummary(
  body: Record<string, unknown>,
  meta: {
    externalTicketId: string;
    requesterName: string;
    requesterTeam: string;
    priority: string;
    submittedAtMs: number;
  }
): string {
  const lines: string[] = [
    'Source: Analytics & Data Request Form – Hoora (Microsoft Forms)',
    `Reference ID: ${meta.externalTicketId}`,
    `Submitted By: ${meta.requesterName}`,
    `Requesting Team: ${meta.requesterTeam}`,
    `Priority: ${meta.priority}`,
    `Submitted On: ${new Date(meta.submittedAtMs).toISOString()}`,
  ];

  const answers = body.answers;
  if (Array.isArray(answers)) {
    answers.forEach((item, idx) => {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const q = String(rec.question || rec.label || `Question ${idx + 1}`).trim();
        const a = String(rec.answer || rec.value || '').trim();
        if (q && a) lines.push(`${q}: ${a}`);
      }
    });
  } else if (answers && typeof answers === 'object') {
    Object.entries(answers as Record<string, unknown>).forEach(([k, v]) => {
      const val = String(v ?? '').trim();
      if (val) lines.push(`${k}: ${val}`);
    });
  }

  const ignoredKeys = new Set(['answers', 'responses', 'secret']);
  Object.entries(body).forEach(([k, v]) => {
    if (ignoredKeys.has(k) || v === null || v === undefined) return;
    if (typeof v === 'object') return;
    const val = String(v).trim();
    if (!val) return;
    if (!lines.some((l) => l.toLowerCase().startsWith(`${k.toLowerCase()}:`))) {
      lines.push(`${k}: ${val}`);
    }
  });

  return lines.join('\n').slice(0, 4000);
}

function normalizeHeaderKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function pickFormField(
  body: Record<string, unknown>,
  aliases: string[]
): string {
  const normalizedAliases = aliases.map(normalizeHeaderKey);
  const topEntries = Object.entries(body);
  for (const alias of normalizedAliases) {
    for (const [k, v] of topEntries) {
      if (v != null && typeof v !== 'object' && normalizeHeaderKey(k) === alias) {
        const s = String(v).trim();
        if (s) return s;
      }
    }
  }
  const answers = body.answers;
  if (Array.isArray(answers)) {
    for (const alias of normalizedAliases) {
      for (const entry of answers) {
        if (entry && typeof entry === 'object') {
          const rec = entry as Record<string, unknown>;
          const q = normalizeHeaderKey(String(rec.question || rec.label || ''));
          const a = String(rec.answer || rec.value || '').trim();
          if (q && a && (q === alias || q.includes(alias))) return a;
        }
      }
    }
  } else if (answers && typeof answers === 'object') {
    const ansEntries = Object.entries(answers as Record<string, unknown>);
    for (const alias of normalizedAliases) {
      for (const [k, v] of ansEntries) {
        const nk = normalizeHeaderKey(k);
        if (v != null && typeof v !== 'object' && (nk === alias || nk.includes(alias))) {
          const s = String(v).trim();
          if (s) return s;
        }
      }
    }
  }
  return '';
}

function normalizeServerMsFormsPayload(
  rawBody: unknown
): { ok: true; item: QueuedWebhookSubmission } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Payload must be a JSON object.' };
  }
  const body = rawBody as Record<string, unknown>;
  const rawResponseId = pickFormField(body, [
    'responseId',
    'submissionId',
    'ticketId',
    'id',
  ]);

  let title = pickFormField(body, [
    'title',
    'requestTitle',
    'taskTitle',
    'subject',
    'summary',
    'requestName',
    'taskName',
    'request',
    'topic',
    'requirement',
    'purpose',
    'whatDoYouNeed',
  ]);

  if (!title && Array.isArray(body.answers)) {
    for (const entry of body.answers) {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const ans = String(rec.answer || rec.value || '').trim();
        if (ans) {
          title = ans;
          break;
        }
      }
    }
  } else if (!title && body.answers && typeof body.answers === 'object') {
    for (const val of Object.values(body.answers as Record<string, unknown>)) {
      const str = String(val ?? '').trim();
      if (str) {
        title = str;
        break;
      }
    }
  }

  if (!title) {
    const skipKeys = new Set([
      'responseid',
      'submissionid',
      'ticketid',
      'id',
      'submittedat',
      'submitdate',
      'createdat',
      'timestamp',
      'responderemail',
      'requestername',
      'respondername',
      'submittedby',
      'priority',
      'urgency',
      'secret',
      'formurl',
      'responseurl',
      'url',
    ]);
    for (const [k, v] of Object.entries(body)) {
      if (skipKeys.has(k.toLowerCase()) || typeof v === 'object' || v == null) {
        continue;
      }
      const str = String(v).trim();
      if (str) {
        title = str;
        break;
      }
    }
  }

  if (!title) {
    return {
      ok: false,
      error: 'Microsoft Forms payload must include a non-empty title / requestTitle.',
    };
  }

  const submittedRaw = pickFormField(body, [
    'submittedAt',
    'submitDate',
    'submissionTime',
    'createdAt',
    'timestamp',
  ]);
  const parsedSubmitted = submittedRaw ? Date.parse(submittedRaw) : NaN;
  const submittedAtMs =
    !Number.isNaN(parsedSubmitted) && parsedSubmitted > 0
      ? parsedSubmitted
      : Date.now();

  const requesterName = (
    pickFormField(body, [
      'requesterName',
      'responderName',
      'submittedBy',
      'requestedBy',
      'yourName',
      'fullName',
      'employeeName',
      'name',
      'responder',
      'responderEmail',
      'email',
    ]) || 'Microsoft Forms Respondent'
  ).slice(0, 100);

  const fallbackHash = crypto
    .createHash('sha1')
    .update(`${title}|${requesterName}|${submittedRaw}`)
    .digest('hex')
    .slice(0, 10)
    .toUpperCase();
  const cleanId = rawResponseId
    ? rawResponseId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    : fallbackHash;
  const externalTicketId = (
    cleanId.toUpperCase().startsWith('MSF-') ? cleanId : `MSF-${cleanId}`
  ).slice(0, 128);

  const requesterTeam = (
    pickFormField(body, [
      'requestingTeam',
      'requesterTeam',
      'team',
      'department',
      'vertical',
      'function',
      'businessUnit',
    ]) || 'Hoora Team'
  ).slice(0, 100);

  const priority = normalizePriorityValue(
    pickFormField(body, ['priority', 'urgency', 'priorityLevel', 'impact'])
  );
  const taskType = normalizeTaskTypeValue(
    pickFormField(body, [
      'taskType',
      'category',
      'requestType',
      'typeOfRequest',
      'workType',
    ])
  );

  const slaHours = Number(
    pickFormField(body, ['tatHours', 'slaHours', 'hours']) || NaN
  );
  const deadlineRaw = pickFormField(body, [
    'deadline',
    'dueDate',
    'expectedDate',
    'targetDate',
    'requiredBy',
    'tat',
  ]);
  const parsedDeadline = deadlineRaw ? Date.parse(deadlineRaw) : NaN;
  const tatDeadlineMs =
    !Number.isNaN(parsedDeadline) && parsedDeadline > submittedAtMs
      ? parsedDeadline
      : !Number.isNaN(slaHours) && slaHours > 0
        ? submittedAtMs + slaHours * 3600000
        : submittedAtMs + (priority === 'high' ? 4 : 24) * 3600000;
  const tatLabel =
    !Number.isNaN(slaHours) && slaHours > 0
      ? slaHours >= 24
        ? `${Math.round(slaHours / 24)} Day(s)`
        : `${slaHours} Hours`
      : priority === 'high'
        ? '4 Hours'
        : '1 Day';

  const description = pickFormField(body, [
    'description',
    'details',
    'requestDetails',
    'requirementDetails',
    'instructions',
    'scope',
    'problemStatement',
    'context',
    'notes',
    'comments',
  ]).slice(0, 1000);

  const externalUrl = sanitizeHttpUrl(
    pickFormField(body, ['responseUrl', 'formUrl', 'url']),
    MS_FORMS_OFFICIAL_URL
  );

  return {
    ok: true,
    item: {
      sourceSystem: 'microsoft_forms',
      externalTicketId,
      title: title.slice(0, 200),
      description,
      requesterName: requesterName || 'Microsoft Forms Respondent',
      requesterTeam: requesterTeam || 'Hoora Team',
      priority,
      taskType,
      tatLabel: tatLabel.slice(0, 60),
      tatDeadlineMs,
      submittedAtMs,
      externalUrl,
      submittedResponseSummary: formatMsFormsSummary(body, {
        externalTicketId,
        requesterName: requesterName || 'Microsoft Forms Respondent',
        requesterTeam: requesterTeam || 'Hoora Team',
        priority,
        submittedAtMs,
      }),
      rawPayloadSnapshot: JSON.stringify(body).slice(0, 4000),
      receivedAtMs: Date.now(),
    },
  };
}

function normalizeServerLaunchpadPayload(
  rawBody: unknown
): { ok: true; item: QueuedWebhookSubmission } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Payload must be a JSON object.' };
  }
  const body = rawBody as Record<string, unknown>;
  const externalTicketId = String(body.ticketKey || body.ticketId || '')
    .trim()
    .slice(0, 128);
  const title = String(body.title || '').trim();
  if (!externalTicketId) {
    return { ok: false, error: 'Payload must include ticketId or ticketKey.' };
  }
  if (!title) {
    return { ok: false, error: 'Payload must include a non-empty ticket title.' };
  }

  const reporter =
    body.reporter && typeof body.reporter === 'object'
      ? (body.reporter as Record<string, unknown>)
      : {};
  const priority = normalizePriorityValue(body.priority);
  const taskType = normalizeTaskTypeValue(body.category);
  const slaHours = Number(body.slaHours);
  const now = Date.now();
  const tatLabel =
    !Number.isNaN(slaHours) && slaHours > 0
      ? slaHours >= 24
        ? `${Math.round(slaHours / 24)} Day(s)`
        : `${slaHours} Hours`
      : '4 Hours';
  const tatDeadlineMs =
    now + (!Number.isNaN(slaHours) && slaHours > 0 ? slaHours : 4) * 3600000;

  return {
    ok: true,
    item: {
      sourceSystem: 'hoora_launchpad',
      externalTicketId,
      title: title.slice(0, 200),
      description: String(body.description || '').trim().slice(0, 1000),
      requesterName: String(reporter.name || 'Launchpad User')
        .trim()
        .slice(0, 100),
      requesterTeam: String(reporter.team || 'Hoora Product')
        .trim()
        .slice(0, 100),
      priority,
      taskType,
      tatLabel,
      tatDeadlineMs,
      submittedAtMs: now,
      externalUrl: sanitizeHttpUrl(
        body.url,
        `https://launchpad.hoora.online/browse/${encodeURIComponent(externalTicketId)}`
      ),
      submittedResponseSummary: `Source: Hoora Launchpad\nTicket ID: ${externalTicketId}\nReporter: ${String(
        reporter.name || 'Launchpad User'
      )} (${String(reporter.team || 'Hoora Product')})\nPriority: ${priority}`,
      rawPayloadSnapshot: JSON.stringify(body).slice(0, 4000),
      receivedAtMs: now,
    },
  };
}

async function readJsonBody(
  req: Request,
  maxBytes = 65536
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  try {
    const raw = await req.text();
    if (raw.length > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `Payload exceeds ${Math.round(maxBytes / 1024)}kb limit.`,
      };
    }
    if (!raw.trim()) {
      return { ok: true, data: {} };
    }
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON request body.' };
  }
}

export default async function handler(req: Request): Promise<Response> {
  try {
  const url = new URL(req.url);
  const route = url.pathname
    .replace(/^\/\.netlify\/functions\/api/, '')
    .replace(/^\/api/, '') || '/';
  const method = req.method.toUpperCase();

  if (method === 'GET' && route === '/health') {
    return jsonResponse({ ok: true, runtime: 'netlify-function' });
  }

  if (method === 'POST' && route === '/voice/transcribe-english') {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      return jsonResponse({ error: 'Sign in required to use voice input.' }, 401);
    }

    const client = getGeminiClient();
    if (!client) {
      return jsonResponse(
        { error: 'Voice transcription service is not configured on the server.' },
        503
      );
    }

    const bodyRes = await readJsonBody(req, 12 * 1024 * 1024);
    if (!bodyRes.ok) {
      const errMsg = 'error' in bodyRes ? bodyRes.error : 'Invalid audio payload.';
      return jsonResponse({ error: errMsg }, 'status' in bodyRes ? bodyRes.status : 400);
    }

    const body = (bodyRes.data || {}) as { audioBase64?: unknown; mimeType?: unknown };
    const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType = normalizeAudioMimeType(body.mimeType);

    if (!rawAudio || !mimeType) {
      return jsonResponse(
        { error: 'Valid audio recording and MIME type are required.' },
        400
      );
    }
    if (rawAudio.length > 10_500_000) {
      return jsonResponse(
        { error: 'Recording is too large. Please keep voice notes under 2 minutes.' },
        413
      );
    }

    try {
      const interaction = await client.interactions.create({
        model: 'gemini-helium',
        system_instruction: VOICE_TO_ENGLISH_INSTRUCTION,
        generation_config: { thinking_level: 'minimal' },
        input: [
          {
            type: 'audio',
            mime_type: mimeType,
            data: rawAudio,
          },
          {
            type: 'text',
            text: 'Convert this spoken audio into English text only.',
          },
        ],
        store: false,
      });

      const text = (interaction.output_text || '').trim();
      return jsonResponse({ text });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to transcribe audio.';
      const status = /429|RESOURCE_EXHAUSTED/i.test(rawMsg)
        ? 429
        : /403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg)
          ? 502
          : 500;
      return jsonResponse(
        {
          error:
            status === 429
              ? 'Voice transcription quota reached. Please try again shortly.'
              : 'Unable to convert voice to English text right now.',
        },
        status
      );
    }
  }

  if (method === 'POST' && route === '/auth/admin-eligibility') {
    const verifiedUser = await verifyFirebaseBearerToken(req);
    if (!verifiedUser) {
      return jsonResponse({ canBootstrapAdmin: false }, 401);
    }
    const allowlist = getAdminEmailAllowlist();
    return jsonResponse({ canBootstrapAdmin: allowlist.has(verifiedUser.email) });
  }

  if (method === 'POST' && route === '/webhooks/microsoft-forms') {
    const secret = getEnv('MS_FORMS_WEBHOOK_SECRET');
    const state = await loadQueueState();

    if (!secret) {
      state.lastWebhookAtMs = Date.now();
      state.lastWebhookStatus = 'failed';
      state.lastWebhookError =
        'Webhook hit received, but MS_FORMS_WEBHOOK_SECRET is not configured on Netlify.';
      await saveQueueState(state);
      return jsonResponse(
        {
          ok: false,
          error:
            'MS_FORMS_WEBHOOK_SECRET is not configured on the server. Set it in Netlify Environment Variables.',
        },
        503
      );
    }

    if (!verifyWebhookSecret(req, secret)) {
      state.lastWebhookAtMs = Date.now();
      state.lastWebhookStatus = 'failed';
      state.lastWebhookError =
        'Webhook hit rejected (401): invalid or missing x-webhook-secret header.';
      await saveQueueState(state);
      return jsonResponse({ ok: false, error: 'Invalid or missing webhook secret.' }, 401);
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      const errMsg = 'error' in bodyRes ? bodyRes.error : 'Invalid JSON payload.';
      state.lastWebhookAtMs = Date.now();
      state.lastWebhookStatus = 'failed';
      state.lastWebhookError = errMsg;
      await saveQueueState(state);
      return jsonResponse({ ok: false, error: errMsg }, 'status' in bodyRes ? bodyRes.status : 400);
    }

    const parsed = normalizeServerMsFormsPayload(bodyRes.data);
    if (!parsed.ok) {
      const errMsg = 'error' in parsed ? parsed.error : 'Invalid Microsoft Forms payload.';
      state.lastWebhookAtMs = Date.now();
      state.lastWebhookStatus = 'failed';
      state.lastWebhookError = errMsg;
      await saveQueueState(state);
      return jsonResponse({ ok: false, error: errMsg }, 400);
    }

    const key = parsed.item.externalTicketId.toLowerCase();
    const alreadyPending = state.pending.some(
      (p) => p.externalTicketId.toLowerCase() === key
    );
    const alreadyProcessed = state.recentProcessedIds.some(
      (id) => id.toLowerCase() === key
    );

    if (alreadyPending || alreadyProcessed) {
      state.lastWebhookAtMs = Date.now();
      state.lastWebhookStatus = 'duplicate';
      state.lastWebhookError = `Deduplicated ${parsed.item.externalTicketId}`;
      await saveQueueState(state);
      return jsonResponse({
        ok: true,
        queued: false,
        deduplicated: true,
        externalTicketId: parsed.item.externalTicketId,
      });
    }

    state.pending.push(parsed.item);
    state.lastWebhookAtMs = Date.now();
    state.lastWebhookStatus = 'success';
    state.lastWebhookError = '';
    await saveQueueState(state);

    return jsonResponse(
      {
        ok: true,
        queued: true,
        deduplicated: false,
        externalTicketId: parsed.item.externalTicketId,
      },
      202
    );
  }

  if (method === 'POST' && route === '/webhooks/hoora-launchpad') {
    const secret = getEnv('LAUNCHPAD_WEBHOOK_SECRET');
    const state = await loadQueueState();

    if (!secret) {
      return jsonResponse(
        {
          ok: false,
          error:
            'LAUNCHPAD_WEBHOOK_SECRET is not configured on the server. Set it in Netlify Environment Variables.',
        },
        503
      );
    }

    if (!verifyWebhookSecret(req, secret)) {
      return jsonResponse({ ok: false, error: 'Invalid or missing webhook secret.' }, 401);
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      const errMsg = 'error' in bodyRes ? bodyRes.error : 'Invalid JSON payload.';
      return jsonResponse({ ok: false, error: errMsg }, 'status' in bodyRes ? bodyRes.status : 400);
    }

    const parsed = normalizeServerLaunchpadPayload(bodyRes.data);
    if (!parsed.ok) {
      const errMsg = 'error' in parsed ? parsed.error : 'Invalid Launchpad payload.';
      state.lastWebhookAtMs = Date.now();
      state.lastWebhookStatus = 'failed';
      state.lastWebhookError = errMsg;
      await saveQueueState(state);
      return jsonResponse({ ok: false, error: errMsg }, 400);
    }

    const key = parsed.item.externalTicketId.toLowerCase();
    const alreadyPending = state.pending.some(
      (p) => p.externalTicketId.toLowerCase() === key
    );
    const alreadyProcessed = state.recentProcessedIds.some(
      (id) => id.toLowerCase() === key
    );

    if (alreadyPending || alreadyProcessed) {
      state.lastWebhookAtMs = Date.now();
      state.lastWebhookStatus = 'duplicate';
      state.lastWebhookError = `Deduplicated ${parsed.item.externalTicketId}`;
      await saveQueueState(state);
      return jsonResponse({
        ok: true,
        queued: false,
        deduplicated: true,
        externalTicketId: parsed.item.externalTicketId,
      });
    }

    state.pending.push(parsed.item);
    state.lastWebhookAtMs = Date.now();
    state.lastWebhookStatus = 'success';
    state.lastWebhookError = '';
    await saveQueueState(state);

    return jsonResponse(
      {
        ok: true,
        queued: true,
        deduplicated: false,
        externalTicketId: parsed.item.externalTicketId,
      },
      202
    );
  }

  if (method === 'GET' && route === '/integrations/status') {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      return jsonResponse({ error: 'Admin authorization required.' }, 403);
    }
    const state = await loadQueueState();
    return jsonResponse({
      msFormsWebhookConfigured: Boolean(getEnv('MS_FORMS_WEBHOOK_SECRET')),
      launchpadWebhookConfigured: Boolean(getEnv('LAUNCHPAD_WEBHOOK_SECRET')),
      pendingCount: state.pending.length,
      lastWebhookAtMs: state.lastWebhookAtMs,
      lastWebhookStatus: state.lastWebhookStatus,
      lastWebhookError: state.lastWebhookError,
    });
  }

  if (method === 'GET' && route === '/webhooks/pending') {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      return jsonResponse({ error: 'Admin authorization required.' }, 403);
    }
    const state = await loadQueueState();
    return jsonResponse({ items: state.pending });
  }

  if (method === 'GET' && route === '/webhooks/stream') {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      return jsonResponse({ error: 'Admin authorization required.' }, 403);
    }
    return jsonResponse({ sseSupported: false }, 501);
  }

  if (method === 'POST' && route === '/webhooks/ack') {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      return jsonResponse({ error: 'Admin authorization required.' }, 403);
    }
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      const errMsg = 'error' in bodyRes ? bodyRes.error : 'Invalid JSON payload.';
      return jsonResponse({ ok: false, error: errMsg }, 'status' in bodyRes ? bodyRes.status : 400);
    }
    const body = (bodyRes.data || {}) as { acknowledgedIds?: unknown[] };
    const ids = Array.isArray(body.acknowledgedIds) ? body.acknowledgedIds : [];
    const ackSet = new Set(
      ids.map((id) => String(id || '').trim().toLowerCase()).filter(Boolean)
    );

    const state = await loadQueueState();
    if (ackSet.size > 0) {
      state.pending = state.pending.filter(
        (item) => !ackSet.has(item.externalTicketId.toLowerCase())
      );
      ackSet.forEach((id) => {
        if (!state.recentProcessedIds.some((r) => r.toLowerCase() === id)) {
          state.recentProcessedIds.push(id);
        }
      });
      await saveQueueState(state);
    }
    return jsonResponse({ ok: true, pendingCount: state.pending.length });
  }

  // =========================================================================
  // Custom Public Request Form + Google Sheets Storage Routes
  // =========================================================================

  if (method === 'GET' && route === '/public-request/form') {
    try {
      const config = await resolveFirestoreFormConfig();
      return jsonResponse({
        version: config.version,
        fields: getPublicSafeFormFields(config),
      });
    } catch {
      const fallback = createDefaultPublicFormConfig();
      return jsonResponse({
        version: fallback.version,
        fields: getPublicSafeFormFields(fallback),
      });
    }
  }

  if (method === 'POST' && route === '/public-request/submit') {
    const rate = checkSubmissionRateLimit(getClientIpFromRequest(req));
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: `Too many requests submitted recently. Please wait ${rate.retryAfterSeconds} seconds and try again.`,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Retry-After': String(rate.retryAfterSeconds),
          },
        }
      );
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      return jsonResponse(
        { ok: false, error: 'error' in bodyRes ? bodyRes.error : 'Invalid JSON payload.' },
        'status' in bodyRes ? bodyRes.status : 400
      );
    }

    const config = await resolveFirestoreFormConfig();
    const validated = validateAndBuildPublicSubmission(bodyRes.data, config);
    if (!validated.ok) {
      return jsonResponse(
        {
          ok: false,
          error: 'error' in validated ? validated.error : 'Invalid submission.',
          fieldErrors: 'fieldErrors' in validated ? validated.fieldErrors : undefined,
        },
        400
      );
    }
    if (validated.spam) {
      return jsonResponse({ ok: true, requestId: 'REQ-IGNORED' }, 200);
    }

    try {
      const saved = await submitPublicRequestToFirestore(validated.payload);
      return jsonResponse(
        {
          ok: true,
          requestId: saved.requestId,
          deduplicated: saved.deduplicated,
          submittedAtMs: saved.submittedAtMs,
          title: validated.payload.title,
        },
        saved.deduplicated ? 200 : 201
      );
    } catch (err) {
      console.error(
        '[POST /api/public-request/submit]',
        err instanceof Error ? err.message : String(err || 'unknown error')
      );
      const formatted = formatFirestoreBackendError(err);
      return jsonResponse(
        {
          ok: false,
          configured: !formatted.iamRequired,
          error: formatted.error,
        },
        formatted.status
      );
    }
  }

  if (method === 'GET' && route === '/public-requests/config') {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      return jsonResponse({ error: 'Admin authorization required.' }, 403);
    }
    const config = await resolveFirestoreFormConfig();
    let configured = true;
    let lastError: string | undefined;
    let retention: Awaited<ReturnType<typeof getRetentionStatusFromFirestore>> | undefined;
    try {
      retention = await getRetentionStatusFromFirestore();
    } catch (err) {
      console.error(
        '[GET /api/public-requests/config]',
        err instanceof Error ? err.message : String(err || 'unknown error')
      );
      const formatted = formatFirestoreBackendError(err);
      configured = !formatted.iamRequired;
      lastError = formatted.error;
    }
    return jsonResponse({
      config,
      connection: {
        configured,
        source: configured ? 'firebase' : 'unconfigured',
        retentionDays: RETENTION_DAYS,
        lastError,
        retention,
      },
    });
  }

  if (method === 'PUT' && route === '/public-requests/config') {
    const member = await verifyWorkspaceMember(req);
    if (!member || !member.isAdmin) {
      return jsonResponse({ error: 'Admin authorization required.' }, 403);
    }
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      return jsonResponse(
        { error: 'error' in bodyRes ? bodyRes.error : 'Invalid JSON payload.' },
        'status' in bodyRes ? bodyRes.status : 400
      );
    }
    const existing = await resolveFirestoreFormConfig();
    const sanitized = sanitizeFormConfigInput(bodyRes.data, existing, member.displayName);
    if (!sanitized.ok) {
      return jsonResponse(
        { error: 'error' in sanitized ? sanitized.error : 'Invalid form configuration.' },
        400
      );
    }

    try {
      await saveFirestoreFormConfig(sanitized.config);
      await saveBlobsFormConfig(sanitized.config);
      return jsonResponse({
        ok: true,
        config: sanitized.config,
        syncedToSheets: true,
        sheetSyncWarning: '',
      });
    } catch (err) {
      console.error(
        '[PUT /api/public-requests/config]',
        err instanceof Error ? err.message : String(err || 'unknown error')
      );
      const formatted = formatFirestoreBackendError(err);
      return jsonResponse({ ok: false, error: formatted.error }, formatted.status);
    }
  }

  if (method === 'POST' && route === '/public-requests/test-connection') {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      return jsonResponse({ error: 'Admin authorization required.' }, 403);
    }
    try {
      const retention = await getRetentionStatusFromFirestore();
      return jsonResponse({
        ok: true,
        serverTimeMs: Date.now(),
        retention,
      });
    } catch (err) {
      console.error(
        '[POST /api/public-requests/test-connection]',
        err instanceof Error ? err.message : String(err || 'unknown error')
      );
      const formatted = formatFirestoreBackendError(err);
      return jsonResponse(
        {
          ok: false,
          configured: !formatted.iamRequired,
          error: formatted.error,
        },
        formatted.status
      );
    }
  }

  if (method === 'GET' && route === '/public-requests') {
    const member = await verifyWorkspaceMember(req);
    if (!member) {
      return jsonResponse({ error: 'Authenticated workspace access required.' }, 401);
    }
    try {
      const requests = await listPublicRequestsFromFirestore();
      return jsonResponse({
        ok: true,
        configured: true,
        requests,
        fetchedAtMs: Date.now(),
      });
    } catch (err) {
      console.error(
        '[GET /api/public-requests]',
        err instanceof Error ? err.message : String(err || 'unknown error')
      );
      const formatted = formatFirestoreBackendError(err);
      return jsonResponse(
        {
          ok: false,
          configured: !formatted.iamRequired,
          error: formatted.error,
        },
        formatted.status
      );
    }
  }

  const patchMatch = route.match(/^\/public-requests\/([a-zA-Z0-9_-]{4,80})$/);
  if (method === 'PATCH' && patchMatch) {
    const member = await verifyWorkspaceMember(req);
    if (!member) {
      return jsonResponse({ error: 'Authenticated workspace access required.' }, 401);
    }
    if (member.isReadOnly) {
      return jsonResponse({ error: 'Read-only accounts cannot modify public requests.' }, 403);
    }
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      return jsonResponse(
        { error: 'error' in bodyRes ? bodyRes.error : 'Invalid JSON payload.' },
        'status' in bodyRes ? bodyRes.status : 400
      );
    }

    const requestId = patchMatch[1];
    const checked = sanitizePublicRequestPatch(bodyRes.data, {
      uid: member.uid,
      memberId: member.memberId,
      name: member.displayName,
      role: member.role,
      isAdmin: member.isAdmin,
    });
    if (!checked.ok) {
      return jsonResponse(
        { error: 'error' in checked ? checked.error : 'Invalid update.' },
        'status' in checked ? checked.status : 400
      );
    }

    try {
      const result = await patchPublicRequestInFirestore(
        requestId,
        checked.expectedLastUpdatedMs,
        checked.patch
      );

      if (!result.ok) {
        return jsonResponse(
          {
            ok: false,
            conflict: 'conflict' in result ? result.conflict : false,
            error: 'error' in result ? result.error : 'Unable to update request in Firebase.',
          },
          'status' in result ? result.status : 502
        );
      }

      return jsonResponse({
        ok: true,
        requestId: result.requestId,
        lastUpdatedMs: result.lastUpdatedMs,
        appliedPatch: checked.patch,
      });
    } catch (err) {
      console.error(
        '[PATCH /api/public-requests/:id]',
        err instanceof Error ? err.message : String(err || 'unknown error')
      );
      const formatted = formatFirestoreBackendError(err);
      return jsonResponse({ ok: false, error: formatted.error }, formatted.status);
    }
  }

  if (method === 'DELETE' && patchMatch) {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      return jsonResponse(
        { error: 'Super Admin authorization required to delete public requests.' },
        403
      );
    }
    const requestId = patchMatch[1];
    try {
      const result = await deletePublicRequestFromFirestore(requestId);
      if (!result.ok) {
        return jsonResponse(
          {
            ok: false,
            error: 'error' in result ? result.error : 'Unable to delete request.',
          },
          'status' in result ? result.status : 404
        );
      }
      return jsonResponse(result);
    } catch (err) {
      console.error(
        '[DELETE /api/public-requests/:id]',
        err instanceof Error ? err.message : String(err || 'unknown error')
      );
      const formatted = formatFirestoreBackendError(err);
      return jsonResponse({ ok: false, error: formatted.error }, formatted.status);
    }
  }

  return jsonResponse({ error: 'Not found' }, 404);
  } catch (err) {
    console.error(
      '[netlify-api-unhandled]',
      err instanceof Error ? err.message : String(err || 'unknown error')
    );
    return jsonResponse(
      { ok: false, error: 'Internal server error processing API request.' },
      500
    );
  }
}
