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

  Object.entries(parsed).forEach(([k, v]) => {
    if (k === 'answers' || k === 'responses' || k === 'secret' || v == null) return;
    if (typeof v === 'object') return;
    const val = String(v).trim();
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

  const rawId = String(
    parsed.responseId ||
      parsed.submissionId ||
      parsed.ticketId ||
      parsed.id ||
      ''
  ).trim();
  const title = String(
    parsed.title ||
      parsed.requestTitle ||
      parsed.subject ||
      parsed.summary ||
      parsed['Request Title'] ||
      parsed['Task Title'] ||
      ''
  ).trim();

  if (!rawId) {
    return {
      ok: false,
      error: 'Microsoft Forms payload must include responseId (or submissionId).',
    };
  }
  if (!title) {
    return {
      ok: false,
      error: 'Microsoft Forms payload must include a non-empty request title.',
    };
  }

  const cleanSlug = rawId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  const externalTicketId = (
    cleanSlug.toUpperCase().startsWith('MSF-') ? cleanSlug : `MSF-${cleanSlug}`
  ).slice(0, 128);

  const alreadyTasked = existingTasks.some(
    (t) =>
      t.externalTicketId.toLowerCase() === externalTicketId.toLowerCase() ||
      t.taskCode.toLowerCase() === externalTicketId.toLowerCase()
  );

  const submittedRaw =
    parsed.submittedAt || parsed.submitDate || parsed.createdAt || parsed.timestamp;
  const parsedSubmitted = submittedRaw ? Date.parse(String(submittedRaw)) : NaN;
  const submittedAtMs =
    !Number.isNaN(parsedSubmitted) && parsedSubmitted > 0
      ? parsedSubmitted
      : Date.now();

  const requesterName = String(
    parsed.requesterName ||
      parsed.responderName ||
      parsed.submittedBy ||
      parsed.name ||
      parsed.responder ||
      parsed.responderEmail ||
      parsed['Submitted By'] ||
      'Microsoft Forms Respondent'
  )
    .trim()
    .slice(0, 100);

  const requesterTeam = String(
    parsed.requestingTeam ||
      parsed.requesterTeam ||
      parsed.team ||
      parsed.department ||
      parsed['Requesting Team'] ||
      'Hoora Team'
  )
    .trim()
    .slice(0, 100);

  const priority = normalizePriority(
    String(parsed.priority || parsed.urgency || parsed['Priority'] || '')
  );
  const taskType = normalizeTaskType(
    String(parsed.taskType || parsed.category || parsed.requestType || parsed['Request Type'] || '')
  );

  const slaHours = Number(parsed.tatHours || parsed.slaHours);
  const parsedDeadline = parsed.deadline ? Date.parse(String(parsed.deadline)) : NaN;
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

  const description = String(
    parsed.description ||
      parsed.details ||
      parsed.requestDetails ||
      parsed['Description'] ||
      ''
  )
    .trim()
    .slice(0, 1000);

  const externalUrl = sanitizeSafeHttpUrl(
    parsed.responseUrl || parsed.formUrl || parsed.url,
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

export function getSuggestedNextStatusOptions(current: TaskStatus): TaskStatus[] {
  if (current === 'pending_approval' || current === 'rejected') return [current];
  return ['approved', 'in_progress', 'pending', 'completed', 'cancelled'];
}
