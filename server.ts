import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  checkSubmissionRateLimit,
  createDefaultPublicFormConfig,
  getPublicSafeFormFields,
  PublicFormConfig,
  sanitizeFormConfigInput,
  sanitizePublicRequestPatch,
  validateAndBuildPublicSubmission,
} from './shared/publicRequestBackend';
import {
  deletePublicRequestFromFirestore,
  formatFirestoreBackendError,
  getRetentionStatusFromFirestore,
  listPublicRequestsFromFirestore,
  patchPublicRequestInFirestore,
  resolveFirestoreFormConfig,
  RETENTION_DAYS,
  runPublicRequestRetentionCleanup,
  saveFirestoreFormConfig,
  submitPublicRequestToFirestore,
} from './shared/firebasePublicRequests';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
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

function normalizeAudioMimeType(raw: unknown): string {
  const clean = String(raw || '').split(';')[0].trim().toLowerCase();
  if (clean === 'audio/m4a' || clean === 'audio/x-m4a') return 'audio/mp4';
  if (clean === 'audio/x-wav') return 'audio/wav';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  return ALLOWED_AUDIO_MIME_TYPES.has(clean) ? clean : '';
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const WEBHOOK_QUEUE_PATH = path.resolve(__dirname, '.webhook-queue.json');
const PUBLIC_FORM_CONFIG_PATH = path.resolve(__dirname, '.public-form-config.json');
const MS_FORMS_OFFICIAL_URL = 'https://forms.cloud.microsoft/r/0qZeAgMqej';

interface FirebaseConfigShape {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseConfigShape {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    return JSON.parse(raw) as FirebaseConfigShape;
  } catch {
    return {};
  }
}

const FIREBASE_CONFIG = loadFirebaseConfig();
const FIREBASE_WEB_API_KEY = FIREBASE_CONFIG.apiKey?.trim() || '';
const FIREBASE_PROJECT_ID = FIREBASE_CONFIG.projectId?.trim() || '';
const FIRESTORE_DATABASE_ID =
  FIREBASE_CONFIG.firestoreDatabaseId?.trim() || '(default)';

function getAdminEmailAllowlist(): Set<string> {
  const configured = (process.env.ADMIN_EMAILS || '')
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
  const authHeader = req.headers.authorization || '';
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

function loadLocalPublicFormConfig(): PublicFormConfig {
  try {
    if (fs.existsSync(PUBLIC_FORM_CONFIG_PATH)) {
      const parsed = JSON.parse(
        fs.readFileSync(PUBLIC_FORM_CONFIG_PATH, 'utf8')
      ) as Partial<PublicFormConfig>;
      if (parsed && Array.isArray(parsed.fields) && parsed.fields.length > 0) {
        return {
          version: Number(parsed.version || 1),
          updatedAtMs: Number(parsed.updatedAtMs || 0),
          updatedByName: String(parsed.updatedByName || 'Admin'),
          fields: parsed.fields,
          archivedFields: Array.isArray(parsed.archivedFields)
            ? parsed.archivedFields
            : [],
        };
      }
    }
  } catch {
    // Fallback to default 8-field form config
  }
  return createDefaultPublicFormConfig();
}

function saveLocalPublicFormConfig(config: PublicFormConfig): void {
  try {
    fs.writeFileSync(
      PUBLIC_FORM_CONFIG_PATH,
      JSON.stringify(config, null, 2),
      'utf8'
    );
  } catch (err) {
    console.warn('Unable to persist public form config cache:', err);
  }
}

async function resolvePublicFormConfig(): Promise<PublicFormConfig> {
  return resolveFirestoreFormConfig();
}

function getClientIp(req: Request): string {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.socket.remoteAddress || 'unknown';
}

function verifyWebhookSecret(req: Request, expectedSecret: string): boolean {
  if (!expectedSecret) return false;
  const headerSecret = String(req.headers['x-webhook-secret'] || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerSecret = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const provided = headerSecret || bearerSecret;
  if (!provided) return false;

  const expectedDigest = crypto.createHash('sha256').update(expectedSecret).digest();
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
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

function loadWebhookQueueState(): WebhookQueueState {
  try {
    if (fs.existsSync(WEBHOOK_QUEUE_PATH)) {
      const parsed = JSON.parse(
        fs.readFileSync(WEBHOOK_QUEUE_PATH, 'utf8')
      ) as Partial<WebhookQueueState>;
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
    // Fall back to clean state
  }
  return {
    pending: [],
    recentProcessedIds: [],
    lastWebhookAtMs: 0,
    lastWebhookStatus: 'idle',
    lastWebhookError: '',
  };
}

let queueState: WebhookQueueState = loadWebhookQueueState();

function persistWebhookQueueState(): void {
  try {
    fs.writeFileSync(
      WEBHOOK_QUEUE_PATH,
      JSON.stringify(
        {
          ...queueState,
          pending: queueState.pending.slice(-200),
          recentProcessedIds: queueState.recentProcessedIds.slice(-500),
        },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.warn('Unable to persist webhook queue state:', err);
  }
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
    `Source: Analytics & Data Request Form – Hoora (Microsoft Forms)`,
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
      submittedResponseSummary: `Source: Hoora Launchpad\nTicket ID: ${externalTicketId}\nReporter: ${String(reporter.name || 'Launchpad User')} (${String(reporter.team || 'Hoora Product')})\nPriority: ${priority}`,
      rawPayloadSnapshot: JSON.stringify(body).slice(0, 4000),
      receivedAtMs: now,
    },
  };
}

const sseClients = new Set<Response>();

function broadcastSseEvent(eventName: string, data: unknown): void {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  sseClients.forEach((client) => {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  });
}

function enqueueWebhookItem(item: QueuedWebhookSubmission): {
  deduplicated: boolean;
} {
  const key = item.externalTicketId.toLowerCase();
  const alreadyPending = queueState.pending.some(
    (p) => p.externalTicketId.toLowerCase() === key
  );
  const alreadyProcessed = queueState.recentProcessedIds.some(
    (id) => id.toLowerCase() === key
  );
  if (alreadyPending || alreadyProcessed) {
    queueState.lastWebhookAtMs = Date.now();
    queueState.lastWebhookStatus = 'duplicate';
    queueState.lastWebhookError = `Deduplicated ${item.externalTicketId}`;
    persistWebhookQueueState();
    return { deduplicated: true };
  }

  queueState.pending.push(item);
  queueState.lastWebhookAtMs = Date.now();
  queueState.lastWebhookStatus = 'success';
  queueState.lastWebhookError = '';
  persistWebhookQueueState();
  broadcastSseEvent('webhook_submission', item);
  return { deduplicated: false };
}

async function startServer() {
  const app = express();

  app.post(
    '/api/voice/transcribe-english',
    express.json({ limit: '12mb' }),
    async (req: Request, res: Response) => {
      const user = await verifyFirebaseBearerToken(req);
      if (!user) {
        res.status(401).json({ error: 'Sign in required to use voice input.' });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'Voice transcription service is not configured on the server.',
        });
        return;
      }

      const rawAudio = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const mimeType = normalizeAudioMimeType(req.body?.mimeType);
      if (!rawAudio || !mimeType) {
        res.status(400).json({ error: 'Valid audio recording and MIME type are required.' });
        return;
      }
      if (rawAudio.length > 10_500_000) {
        res.status(413).json({ error: 'Recording is too large. Please keep voice notes under 2 minutes.' });
        return;
      }

      try {
        const interaction = await ai.interactions.create({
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
        res.json({ text });
      } catch (err) {
        console.error('Voice transcription failed:', err);
        const rawMsg = err instanceof Error ? err.message : 'Unable to transcribe audio.';
        const status =
          /429|RESOURCE_EXHAUSTED/i.test(rawMsg)
            ? 429
            : /403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg)
              ? 502
              : 500;
        res.status(status).json({
          error:
            status === 429
              ? 'Voice transcription quota reached. Please try again shortly.'
              : 'Unable to convert voice to English text right now.',
        });
      }
    }
  );

  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/auth/admin-eligibility', async (req: Request, res: Response) => {
    const verifiedUser = await verifyFirebaseBearerToken(req);
    if (!verifiedUser) {
      res.status(401).json({ canBootstrapAdmin: false });
      return;
    }
    const allowlist = getAdminEmailAllowlist();
    res.json({ canBootstrapAdmin: allowlist.has(verifiedUser.email) });
  });

  app.post('/api/webhooks/microsoft-forms', (req: Request, res: Response) => {
    const secret = (process.env.MS_FORMS_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = 'failed';
      queueState.lastWebhookError =
        'Webhook hit received, but MS_FORMS_WEBHOOK_SECRET is not configured on the server.';
      persistWebhookQueueState();
      res.status(503).json({
        ok: false,
        error:
          'MS_FORMS_WEBHOOK_SECRET is not configured on the server. Set it in environment secrets before connecting Power Automate.',
      });
      return;
    }
    if (!verifyWebhookSecret(req, secret)) {
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = 'failed';
      queueState.lastWebhookError =
        'Webhook hit rejected (401): invalid or missing x-webhook-secret header.';
      persistWebhookQueueState();
      res.status(401).json({ ok: false, error: 'Invalid or missing webhook secret.' });
      return;
    }

    const parsed = normalizeServerMsFormsPayload(req.body);
    if (!parsed.ok) {
      const errMsg = 'error' in parsed ? parsed.error : 'Invalid Microsoft Forms payload.';
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = 'failed';
      queueState.lastWebhookError = errMsg;
      persistWebhookQueueState();
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    const result = enqueueWebhookItem(parsed.item);
    res.status(result.deduplicated ? 200 : 202).json({
      ok: true,
      queued: !result.deduplicated,
      deduplicated: result.deduplicated,
      externalTicketId: parsed.item.externalTicketId,
    });
  });

  app.post('/api/webhooks/hoora-launchpad', (req: Request, res: Response) => {
    const secret = (process.env.LAUNCHPAD_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      res.status(503).json({
        ok: false,
        error:
          'LAUNCHPAD_WEBHOOK_SECRET is not configured on the server. Set it in environment secrets before connecting Hoora Launchpad.',
      });
      return;
    }
    if (!verifyWebhookSecret(req, secret)) {
      res.status(401).json({ ok: false, error: 'Invalid or missing webhook secret.' });
      return;
    }

    const parsed = normalizeServerLaunchpadPayload(req.body);
    if (!parsed.ok) {
      const errMsg = 'error' in parsed ? parsed.error : 'Invalid Launchpad payload.';
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = 'failed';
      queueState.lastWebhookError = errMsg;
      persistWebhookQueueState();
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    const result = enqueueWebhookItem(parsed.item);
    res.status(result.deduplicated ? 200 : 202).json({
      ok: true,
      queued: !result.deduplicated,
      deduplicated: result.deduplicated,
      externalTicketId: parsed.item.externalTicketId,
    });
  });

  app.get('/api/integrations/status', async (req: Request, res: Response) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json({
      msFormsWebhookConfigured: Boolean(
        (process.env.MS_FORMS_WEBHOOK_SECRET || '').trim()
      ),
      launchpadWebhookConfigured: Boolean(
        (process.env.LAUNCHPAD_WEBHOOK_SECRET || '').trim()
      ),
      pendingCount: queueState.pending.length,
      lastWebhookAtMs: queueState.lastWebhookAtMs,
      lastWebhookStatus: queueState.lastWebhookStatus,
      lastWebhookError: queueState.lastWebhookError,
    });
  });

  app.get('/api/webhooks/pending', async (req: Request, res: Response) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json({ items: queueState.pending });
  });

  app.get('/api/webhooks/stream', async (req: Request, res: Response) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write('retry: 5000\n\n');

    sseClients.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': heartbeat\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.post('/api/webhooks/ack', async (req: Request, res: Response) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }

    const ids: unknown[] = Array.isArray(req.body?.acknowledgedIds)
      ? req.body.acknowledgedIds
      : [];
    const ackSet = new Set(
      ids
        .map((id) => String(id || '').trim().toLowerCase())
        .filter(Boolean)
    );
    if (ackSet.size > 0) {
      queueState.pending = queueState.pending.filter(
        (item) => !ackSet.has(item.externalTicketId.toLowerCase())
      );
      ackSet.forEach((id) => {
        if (!queueState.recentProcessedIds.some((r) => r.toLowerCase() === id)) {
          queueState.recentProcessedIds.push(id);
        }
      });
      queueState.recentProcessedIds = queueState.recentProcessedIds.slice(-500);
      persistWebhookQueueState();
    }
    res.json({ ok: true, pendingCount: queueState.pending.length });
  });

  // =========================================================================
  // Custom Public Request Form + Firebase Firestore Storage Routes
  // Automated 12-month (365-day) retention cleanup runs server-side only.
  // Deletion endpoint is strictly restricted to Super Admin.
  // =========================================================================

  // Public unauthenticated: returns ONLY sanitized published fields
  app.get('/api/public-request/form', async (_req: Request, res: Response) => {
    try {
      const config = await resolveFirestoreFormConfig();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        version: config.version,
        fields: getPublicSafeFormFields(config),
      });
    } catch {
      const fallback = createDefaultPublicFormConfig();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        version: fallback.version,
        fields: getPublicSafeFormFields(fallback),
      });
    }
  });

  // Public unauthenticated: validates, rate-limits, checks honeypot, saves to Firebase Firestore
  app.post('/api/public-request/submit', async (req: Request, res: Response) => {
    const clientIp = getClientIp(req);
    const rate = checkSubmissionRateLimit(clientIp);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        error: `Too many requests submitted recently. Please wait ${rate.retryAfterSeconds} seconds and try again.`,
      });
      return;
    }

    const config = await resolveFirestoreFormConfig();
    const validated = validateAndBuildPublicSubmission(req.body, config);
    if (!validated.ok) {
      res.status(400).json({
        ok: false,
        error: 'error' in validated ? validated.error : 'Invalid submission.',
        fieldErrors: 'fieldErrors' in validated ? validated.fieldErrors : undefined,
      });
      return;
    }
    if (validated.spam) {
      res.status(200).json({ ok: true, requestId: 'REQ-IGNORED' });
      return;
    }

    try {
      const saved = await submitPublicRequestToFirestore(validated.payload);
      res.status(saved.deduplicated ? 200 : 201).json({
        ok: true,
        requestId: saved.requestId,
        deduplicated: saved.deduplicated,
        submittedAtMs: saved.submittedAtMs,
        title: validated.payload.title,
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        configured: !formatted.iamRequired,
        error: formatted.error,
      });
    }
  });

  // Admin only: get full form builder config + Firebase storage & 12-month retention status
  app.get('/api/public-requests/config', async (req: Request, res: Response) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    const config = await resolveFirestoreFormConfig();
    let configured = true;
    let lastError: string | undefined;
    let retention: Awaited<ReturnType<typeof getRetentionStatusFromFirestore>> | undefined;
    try {
      retention = await getRetentionStatusFromFirestore();
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      configured = !formatted.iamRequired;
      lastError = formatted.error;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      config,
      connection: {
        configured,
        source: configured ? 'firebase' : 'unconfigured',
        retentionDays: RETENTION_DAYS,
        lastError,
        retention,
      },
    });
  });

  // Admin only: validate and publish updated form builder config directly to Firebase
  app.put('/api/public-requests/config', async (req: Request, res: Response) => {
    const member = await verifyWorkspaceMember(req);
    if (!member || !member.isAdmin) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    const existing = await resolveFirestoreFormConfig();
    const sanitized = sanitizeFormConfigInput(req.body, existing, member.displayName);
    if (!sanitized.ok) {
      res.status(400).json({ error: 'error' in sanitized ? sanitized.error : 'Invalid config.' });
      return;
    }

    try {
      await saveFirestoreFormConfig(sanitized.config);
      res.json({
        ok: true,
        config: sanitized.config,
        syncedToSheets: true,
        sheetSyncWarning: '',
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        error: formatted.error,
      });
    }
  });

  // Admin only: verify live Firebase Admin SDK health & retention status
  app.post('/api/public-requests/test-connection', async (req: Request, res: Response) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }
    try {
      const retention = await getRetentionStatusFromFirestore();
      res.json({
        ok: true,
        serverTimeMs: Date.now(),
        retention,
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        configured: !formatted.iamRequired,
        error: formatted.error,
      });
    }
  });

  // Authenticated workspace members only: fetch latest 12 months of public requests from Firebase
  app.get('/api/public-requests', async (req: Request, res: Response) => {
    const member = await verifyWorkspaceMember(req);
    if (!member) {
      res.status(401).json({ error: 'Authenticated workspace access required.' });
      return;
    }
    try {
      const requests = await listPublicRequestsFromFirestore();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        configured: true,
        requests,
        fetchedAtMs: Date.now(),
      });
    } catch (err) {
      console.error('[GET /api/public-requests] Failed to load from Firestore:', err);
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        configured: !formatted.iamRequired,
        error: formatted.error,
      });
    }
  });

  // Authenticated operational members only: update internal tracking fields & comments in Firebase
  app.patch('/api/public-requests/:requestId', async (req: Request, res: Response) => {
    const member = await verifyWorkspaceMember(req);
    if (!member) {
      res.status(401).json({ error: 'Authenticated workspace access required.' });
      return;
    }
    if (member.isReadOnly) {
      res.status(403).json({ error: 'Read-only accounts cannot modify public requests.' });
      return;
    }
    const requestId = String(req.params.requestId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(requestId)) {
      res.status(400).json({ error: 'Invalid Request ID.' });
      return;
    }

    const checked = sanitizePublicRequestPatch(req.body, {
      uid: member.uid,
      memberId: member.memberId,
      name: member.displayName,
      role: member.role,
      isAdmin: member.isAdmin,
    });
    if (!checked.ok) {
      res.status('status' in checked ? checked.status : 400).json({
        error: 'error' in checked ? checked.error : 'Invalid update.',
      });
      return;
    }

    try {
      const result = await patchPublicRequestInFirestore(
        requestId,
        checked.expectedLastUpdatedMs,
        checked.patch
      );

      if (!result.ok) {
        res.status('status' in result ? result.status : 502).json({
          ok: false,
          conflict: 'conflict' in result ? result.conflict : false,
          error: 'error' in result ? result.error : 'Unable to update request in Firebase.',
        });
        return;
      }

      res.json({
        ok: true,
        requestId: result.requestId,
        lastUpdatedMs: result.lastUpdatedMs,
        appliedPatch: checked.patch,
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        error: formatted.error,
      });
    }
  });

  // Super Admin only: permanently delete a public request and all linked records from Firebase
  app.delete('/api/public-requests/:requestId', async (req: Request, res: Response) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: 'Super Admin authorization required to delete public requests.' });
      return;
    }
    const requestId = String(req.params.requestId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(requestId)) {
      res.status(400).json({ error: 'Invalid Request ID.' });
      return;
    }
    try {
      const result = await deletePublicRequestFromFirestore(requestId);
      if (!result.ok) {
        res.status('status' in result ? result.status : 404).json({
          ok: false,
          error: 'error' in result ? result.error : 'Unable to delete request.',
        });
        return;
      }
      res.json(result);
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        error: formatted.error,
      });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // In Vite 8 middleware mode, @vite/client still attempts a WS connection to :24678
    // even when hmr/ws are false. Skip the auto-connect while keeping all client exports intact.
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in preview */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  let retentionCleanupRunning = false;
  const runScheduledRetentionSweep = async () => {
    if (retentionCleanupRunning) return;
    retentionCleanupRunning = true;
    try {
      const summary = await runPublicRequestRetentionCleanup('server_schedule');
      if (
        summary.deletedRequests > 0 ||
        summary.deletedComments > 0 ||
        summary.deletedIdempotencyKeys > 0 ||
        summary.deletedNotifications > 0 ||
        summary.deletedAuditLogs > 0 ||
        summary.deletedRetentionLogs > 0
      ) {
        console.log(
          `[RetentionCleanup] Removed ${summary.deletedRequests} expired request(s), ${summary.deletedComments} comment(s), ${summary.deletedIdempotencyKeys} idempotency key(s), ${summary.deletedNotifications} notification(s), ${summary.deletedAuditLogs} audit log(s).`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[RetentionCleanup] Skipped scheduled sweep:', msg);
    } finally {
      retentionCleanupRunning = false;
    }
  };

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hoora DA Task Tracker server listening on http://0.0.0.0:${PORT}`);
    const initialTimer = setTimeout(() => {
      void runScheduledRetentionSweep();
    }, 45_000);
    initialTimer.unref();
    const dailyTimer = setInterval(() => {
      void runScheduledRetentionSweep();
    }, 24 * 60 * 60 * 1000);
    dailyTimer.unref();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
