import * as XLSX from 'xlsx';
import {
  IncomingAnalyticsRequest,
  TaskItem,
  TaskPriority,
  TaskStatus,
  TaskType,
} from '../types';

export const MS_FORMS_OFFICIAL_URL = 'https://forms.cloud.microsoft/r/0qZeAgMqej';
export const MS_FORMS_EMBED_URL =
  'https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=bMKQ6YkUA0i38twc9MrAvzAPvVZS7PRMjnA1wNJiVQRUNzlMSDROVU8xS0xZQ1dJT0lBRkw5TTZOSy4u&embed=true';

/**
 * Hoora Launchpad Webhook Payload Schema (Integration-Ready Contract)
 * Compatible with Jira-like webhook events from launchpad.hoora.online.
 */
export interface LaunchpadWebhookPayload {
  event: 'ticket.created' | 'ticket.updated';
  ticketId: string;
  ticketKey?: string;
  title: string;
  description?: string;
  reporter?: {
    name: string;
    team?: string;
  };
  priority?: string;
  category?: string;
  slaHours?: number;
  url?: string;
  createdAt?: string;
}

export interface MicrosoftFormsWebhookPayload {
  responseId?: string;
  submissionId?: string;
  id?: string;
  title?: string;
  requestTitle?: string;
  subject?: string;
  summary?: string;
  description?: string;
  details?: string;
  requestDetails?: string;
  requesterName?: string;
  responderName?: string;
  submittedBy?: string;
  responderEmail?: string;
  requestingTeam?: string;
  requesterTeam?: string;
  team?: string;
  department?: string;
  priority?: string;
  urgency?: string;
  taskType?: string;
  category?: string;
  requestType?: string;
  submittedAt?: string;
  submitDate?: string;
  tatHours?: number;
  slaHours?: number;
  deadline?: string;
  responseUrl?: string;
  answers?: Array<{ question?: string; answer?: string }> | Record<string, unknown>;
  [key: string]: unknown;
}

export interface NormalizedIncomingTicket {
  externalTicketId: string;
  sourceSystem: 'hoora_launchpad';
  title: string;
  description: string;
  requesterName: string;
  requesterTeam: string;
  priority: TaskPriority;
  ticketUrl: string;
  suggestedTaskType: TaskType;
  suggestedTatLabel: string;
}

export interface NormalizedMicrosoftFormTask {
  externalTicketId: string;
  externalSource: 'microsoft_forms';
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
}

export function normalizePriority(raw?: string): TaskPriority {
  const val = (raw || '').trim().toLowerCase();
  if (
    val === 'high' ||
    val === 'urgent' ||
    val === 'blocker' ||
    val === 'critical' ||
    val === 'p0' ||
    val === 'p1'
  ) {
    return 'high';
  }
  if (val === 'low' || val === 'p3') return 'low';
  return 'medium';
}

export function normalizeTaskType(raw?: string): TaskType {
  const val = (raw || '').trim().toLowerCase();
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

function sanitizeSafeHttpUrl(raw: unknown, fallback: string): string {
  const val = String(raw || '').trim();
  if (!val) return fallback;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 500);
    }
  } catch {
    // Ignore invalid URL
  }
  return fallback;
}

export function normalizeLaunchpadWebhookPayload(
  rawJson: string,
  existingRequests: IncomingAnalyticsRequest[],
  existingTasks: TaskItem[]
): {
  ok: true;
  ticket: NormalizedIncomingTicket;
  duplicateReason: string | null;
} | {
  ok: false;
  error: string;
} {
  let parsed: Partial<LaunchpadWebhookPayload>;
  try {
    parsed = JSON.parse(rawJson) as Partial<LaunchpadWebhookPayload>;
  } catch {
    return { ok: false, error: 'Invalid JSON payload format.' };
  }

  const externalTicketId = String(parsed.ticketKey || parsed.ticketId || '').trim();
  const title = String(parsed.title || '').trim();

  if (!externalTicketId) {
    return { ok: false, error: 'Payload must include ticketId or ticketKey.' };
  }
  if (!title) {
    return { ok: false, error: 'Payload must include a non-empty ticket title.' };
  }

  const alreadyQueued = existingRequests.some(
    (r) => r.externalTicketId.toLowerCase() === externalTicketId.toLowerCase()
  );
  const alreadyTasked = existingTasks.some(
    (t) =>
      t.externalTicketId.toLowerCase() === externalTicketId.toLowerCase() ||
      t.taskCode.toLowerCase() === externalTicketId.toLowerCase()
  );

  const slaHours = Number(parsed.slaHours);
  const suggestedTatLabel =
    !Number.isNaN(slaHours) && slaHours > 0
      ? slaHours >= 24
        ? `${Math.round(slaHours / 24)} Day(s)`
        : `${slaHours} Hours`
      : '4 Hours';

  return {
    ok: true,
    ticket: {
      externalTicketId,
      sourceSystem: 'hoora_launchpad',
      title: title.slice(0, 200),
      description: String(parsed.description || '').trim().slice(0, 1000),
      requesterName: String(parsed.reporter?.name || 'Launchpad User')
        .trim()
        .slice(0, 100),
      requesterTeam: String(parsed.reporter?.team || 'Hoora Product')
        .trim()
        .slice(0, 100),
      priority: normalizePriority(parsed.priority),
      ticketUrl: sanitizeSafeHttpUrl(
        parsed.url,
        `https://launchpad.hoora.online/browse/${encodeURIComponent(externalTicketId)}`
      ),
      suggestedTaskType: normalizeTaskType(parsed.category),
      suggestedTatLabel,
    },
    duplicateReason: alreadyTasked
      ? `Already exists as an active/recorded task (${externalTicketId}).`
      : alreadyQueued
        ? `Already queued in Incoming Requests (${externalTicketId}).`
        : null,
  };
}

function normalizeHeaderKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return String(value).trim();
}

function pickFormField(
  body: Record<string, unknown>,
  aliases: string[]
): string {
  const normalizedAliases = aliases.map(normalizeHeaderKey);
  const topEntries = Object.entries(body);
  for (const alias of normalizedAliases) {
    for (const [k, v] of topEntries) {
      if (v != null && (typeof v !== 'object' || v instanceof Date)) {
        const nk = normalizeHeaderKey(k);
        if (nk === alias || (alias.length >= 4 && nk.includes(alias))) {
          const s = formatCellValue(v);
          if (s) return s;
        }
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
          const a = formatCellValue(rec.answer ?? rec.value);
          if (q && a && (q === alias || q.includes(alias))) return a;
        }
      }
    }
  } else if (answers && typeof answers === 'object') {
    const ansEntries = Object.entries(answers as Record<string, unknown>);
    for (const alias of normalizedAliases) {
      for (const [k, v] of ansEntries) {
        const nk = normalizeHeaderKey(k);
        if (
          v != null &&
          (typeof v !== 'object' || v instanceof Date) &&
          (nk === alias || nk.includes(alias))
        ) {
          const s = formatCellValue(v);
          if (s) return s;
        }
      }
    }
  }
  return '';
}

function parseTimestampValue(raw: unknown): number | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.getTime();
  }
  if (typeof raw === 'number' && raw > 25569 && raw < 100000) {
    // Excel serial date
    return Math.round((raw - 25569) * 86400 * 1000);
  }
  const str = String(raw || '').trim();
  if (!str) return null;
  const asNum = Number(str);
  if (!Number.isNaN(asNum) && asNum > 25569 && asNum < 100000) {
    return Math.round((asNum - 25569) * 86400 * 1000);
  }
  const parsed = Date.parse(str);
  return !Number.isNaN(parsed) && parsed > 0 ? parsed : null;
}

function shortStableHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  const a = (h1 >>> 0).toString(16).padStart(8, '0').toUpperCase();
  const b = (h2 >>> 0).toString(16).padStart(4, '0').toUpperCase().slice(0, 4);
  return `${a}${b}`;
}

function buildFormattedFormSummary(
  parsed: Record<string, unknown>,
  meta: {
    externalTicketId: string;
    requesterName: string;
    requesterTeam: string;
    priority: TaskPriority;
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

  const answers = parsed.answers;
  if (Array.isArray(answers)) {
    answers.forEach((entry, idx) => {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const q = String(rec.question || rec.label || `Question ${idx + 1}`).trim();
        const a = formatCellValue(rec.answer ?? rec.value);
        if (q && a) lines.push(`${q}: ${a}`);
      }
    });
  } else if (answers && typeof answers === 'object') {
    Object.entries(answers as Record<string, unknown>).forEach(([k, v]) => {
      const val = formatCellValue(v);
      if (val) lines.push(`${k}: ${val}`);
    });
  }

  Object.entries(parsed).forEach(([k, v]) => {
    if (k === 'answers' || k === 'responses' || k === 'secret' || v == null) return;
    if (typeof v === 'object' && !(v instanceof Date)) return;
    const val = formatCellValue(v);
    if (!val) return;
    if (!lines.some((l) => l.toLowerCase().startsWith(`${k.toLowerCase()}:`))) {
      lines.push(`${k}: ${val}`);
    }
  });

  return lines.join('\n').slice(0, 4000);
}

export function normalizeMicrosoftFormsPayload(
  rawJsonOrObj: string | Record<string, unknown>,
  existingTasks: TaskItem[]
): {
  ok: true;
  task: NormalizedMicrosoftFormTask;
  duplicateReason: string | null;
} | {
  ok: false;
  error: string;
} {
  let parsed: Record<string, unknown>;
  if (typeof rawJsonOrObj === 'string') {
    try {
      const obj = JSON.parse(rawJsonOrObj) as unknown;
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        return { ok: false, error: 'Payload must be a JSON object.' };
      }
      parsed = obj as Record<string, unknown>;
    } catch {
      return { ok: false, error: 'Invalid JSON payload format.' };
    }
  } else {
    parsed = rawJsonOrObj;
  }

  const rawId = pickFormField(parsed, [
    'responseId',
    'submissionId',
    'ticketId',
    'id',
  ]);

  let title = pickFormField(parsed, [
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
    'deliverable',
    'reportName',
  ]);

  if (!title && Array.isArray(parsed.answers)) {
    for (const entry of parsed.answers) {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const ans = formatCellValue(rec.answer ?? rec.value);
        if (ans) {
          title = ans;
          break;
        }
      }
    }
  } else if (!title && parsed.answers && typeof parsed.answers === 'object') {
    for (const val of Object.values(parsed.answers as Record<string, unknown>)) {
      const str = formatCellValue(val);
      if (str) {
        title = str;
        break;
      }
    }
  }

  if (!title) {
    const skipKeys = new Set([
      'id',
      'responseid',
      'submissionid',
      'ticketid',
      'starttime',
      'completiontime',
      'submittedat',
      'submitdate',
      'submissiontime',
      'createdat',
      'timestamp',
      'email',
      'responderemail',
      'name',
      'requestername',
      'respondername',
      'submittedby',
      'priority',
      'urgency',
      'secret',
      'formurl',
      'responseurl',
      'url',
      'lastmodifiedtime',
    ]);
    for (const [k, v] of Object.entries(parsed)) {
      if (skipKeys.has(normalizeHeaderKey(k))) continue;
      if (v == null || (typeof v === 'object' && !(v instanceof Date))) continue;
      const str = formatCellValue(v);
      if (str) {
        title = str;
        break;
      }
    }
  }

  if (!title) {
    return {
      ok: false,
      error: 'Submission must include a non-empty request title or question answer.',
    };
  }

  const submittedRaw = pickFormField(parsed, [
    'completionTime',
    'submittedAt',
    'submitDate',
    'submissionTime',
    'startTime',
    'createdAt',
    'timestamp',
  ]);
  const parsedSubmitted = submittedRaw ? parseTimestampValue(submittedRaw) : null;
  const submittedAtMs = parsedSubmitted ?? Date.now();

  const rawEmail = pickFormField(parsed, ['responderEmail', 'email']);
  const requesterName = (
    pickFormField(parsed, [
      'requesterName',
      'responderName',
      'submittedBy',
      'requestedBy',
      'yourName',
      'fullName',
      'employeeName',
      'name',
      'responder',
    ]) ||
    (rawEmail && rawEmail.toLowerCase() !== 'anonymous' ? rawEmail : '') ||
    'Microsoft Forms Respondent'
  ).slice(0, 100);

  const cleanSlug = rawId
    ? rawId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    : shortStableHash(`${title}|${requesterName}|${submittedRaw}`);
  const externalTicketId = (
    cleanSlug.toUpperCase().startsWith('MSF-') ? cleanSlug : `MSF-${cleanSlug}`
  ).slice(0, 128);

  const alreadyTasked = existingTasks.some(
    (t) =>
      t.externalTicketId.toLowerCase() === externalTicketId.toLowerCase() ||
      t.taskCode.toLowerCase() === externalTicketId.toLowerCase()
  );

  const requesterTeam = (
    pickFormField(parsed, [
      'requestingTeam',
      'requesterTeam',
      'team',
      'department',
      'vertical',
      'function',
      'businessUnit',
    ]) || 'Hoora Team'
  ).slice(0, 100);

  const priority = normalizePriority(
    pickFormField(parsed, ['priority', 'urgency', 'priorityLevel', 'impact'])
  );
  const taskType = normalizeTaskType(
    pickFormField(parsed, [
      'taskType',
      'category',
      'requestType',
      'typeOfRequest',
      'workType',
    ])
  );

  const slaHours = Number(
    pickFormField(parsed, ['tatHours', 'slaHours', 'hours']) || NaN
  );
  const deadlineRaw = pickFormField(parsed, [
    'deadline',
    'dueDate',
    'expectedDate',
    'targetDate',
    'requiredBy',
    'tat',
  ]);
  const parsedDeadline = deadlineRaw ? parseTimestampValue(deadlineRaw) : null;
  const tatDeadlineMs =
    parsedDeadline && parsedDeadline > submittedAtMs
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

  const description = pickFormField(parsed, [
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

  const externalUrl = sanitizeSafeHttpUrl(
    pickFormField(parsed, ['responseUrl', 'formUrl', 'url']),
    MS_FORMS_OFFICIAL_URL
  );

  return {
    ok: true,
    task: {
      externalTicketId,
      externalSource: 'microsoft_forms',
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
      submittedResponseSummary: buildFormattedFormSummary(parsed, {
        externalTicketId,
        requesterName: requesterName || 'Microsoft Forms Respondent',
        requesterTeam: requesterTeam || 'Hoora Team',
        priority,
        submittedAtMs,
      }),
    },
    duplicateReason: alreadyTasked
      ? `Already exists in All Tasks (${externalTicketId}).`
      : null,
  };
}

export function parseMicrosoftFormsSpreadsheet(
  buffer: ArrayBuffer
): Array<Record<string, unknown>> {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });
  return rawRows.filter((row) =>
    Object.values(row).some((val) => formatCellValue(val) !== '')
  );
}

export function getSuggestedNextStatusOptions(current: TaskStatus): TaskStatus[] {
  if (current === 'pending_approval' || current === 'rejected') return [current];
  return ['approved', 'in_progress', 'pending', 'completed', 'cancelled'];
}
