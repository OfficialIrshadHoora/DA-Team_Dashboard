import {
  IncomingAnalyticsRequest,
  TaskItem,
  TaskPriority,
  TaskSource,
  TaskStatus,
  TaskType,
  TeamMember,
} from '../types';
import { getOperationalMembers } from '../utils/taskHelpers';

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

export function normalizePriority(raw?: string): TaskPriority {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'high' || val === 'urgent' || val === 'blocker' || val === 'critical' || val === 'p0' || val === 'p1') {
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
      requesterName: String(parsed.reporter?.name || 'Launchpad User').trim().slice(0, 100),
      requesterTeam: String(parsed.reporter?.team || 'Hoora Product').trim().slice(0, 100),
      priority: normalizePriority(parsed.priority),
      ticketUrl: String(
        parsed.url || `https://launchpad.hoora.online/browse/${externalTicketId}`
      )
        .trim()
        .slice(0, 500),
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

/**
 * Standardized Google Sheets Export Schema (CSV)
 * Designed for idempotent round-trip export & import without duplicate entries.
 */
export const GOOGLE_SHEETS_HEADERS = [
  'Task Code',
  'Title',
  'Description',
  'Task Type',
  'Source',
  'Priority',
  'Status',
  'Approval Status',
  'Assignee',
  'Intended Assignee',
  'Assigned / Requested By',
  'TAT Label',
  'TAT Deadline ISO',
  'Update Note',
  'Delay Reason',
  'Improvement Note',
  'External Source',
  'External Ticket ID',
  'External URL',
];

export function exportTasksToGoogleSheetsCsv(tasks: TaskItem[]): string {
  const escape = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const rows = tasks.map((t) => [
    t.taskCode,
    t.title,
    t.description,
    t.taskType,
    t.source,
    t.priority,
    t.status,
    t.approvalStatus,
    t.assigneeName,
    t.intendedAssigneeName,
    t.requestedByName || t.allottedByName,
    t.tatLabel,
    t.tatDeadlineMs ? new Date(t.tatDeadlineMs).toISOString() : '',
    t.updateNote,
    t.delayReason,
    t.improvementNote,
    t.externalSource,
    t.externalTicketId,
    t.externalUrl,
  ]);

  return [GOOGLE_SHEETS_HEADERS, ...rows]
    .map((line) => line.map(escape).join(','))
    .join('\n');
}

export interface SheetImportCandidate {
  rowNumber: number;
  taskCode: string;
  externalTicketId: string;
  title: string;
  description: string;
  taskType: TaskType;
  source: TaskSource;
  priority: TaskPriority;
  assigneeId: string;
  assigneeName: string;
  tatLabel: string;
  tatDeadlineMs: number;
  updateNote: string;
  externalUrl: string;
  duplicateOf?: string;
}

function splitDelimitedLine(line: string, delimiter: ',' | '\t'): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((cell) => cell.trim());
  }
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseAndReconcileSheetImport(
  rawText: string,
  existingTasks: TaskItem[],
  members: TeamMember[],
  fallbackMember: TeamMember
): {
  candidates: SheetImportCandidate[];
  duplicates: SheetImportCandidate[];
  warnings: string[];
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return {
      candidates: [],
      duplicates: [],
      warnings: ['Paste or upload a CSV/TSV with a header row and at least one data row.'],
    };
  }

  const delimiter: ',' | '\t' = lines[0].includes('\t') ? '\t' : ',';
  const headers = splitDelimitedLine(lines[0], delimiter).map((h) =>
    h.toLowerCase().replace(/[^a-z0-9]+/g, '')
  );

  const colIndex = (aliases: string[]): number =>
    headers.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));

  const idxCode = colIndex(['taskcode', 'code']);
  const idxExtId = colIndex(['externalticketid', 'ticketid', 'externalid']);
  const idxTitle = colIndex(['title', 'tasktitle', 'task']);
  const idxDesc = colIndex(['description', 'details']);
  const idxType = colIndex(['tasktype', 'type', 'category']);
  const idxSource = colIndex(['source']);
  const idxPriority = colIndex(['priority']);
  const idxAssignee = colIndex(['assignee', 'resource']);
  const idxTatLabel = colIndex(['tatlabel', 'tat']);
  const idxDeadline = colIndex(['tatdeadline', 'deadline']);
  const idxNote = colIndex(['updatenote', 'note']);
  const idxUrl = colIndex(['externalurl', 'url', 'link']);

  if (idxTitle === -1) {
    return {
      candidates: [],
      duplicates: [],
      warnings: ['Could not find a "Title" column in the header row.'],
    };
  }

  const existingExtIds = new Set(
    existingTasks
      .map((t) => t.externalTicketId.trim().toLowerCase())
      .filter(Boolean)
  );
  const existingCodes = new Set(
    existingTasks.map((t) => t.taskCode.trim().toLowerCase()).filter(Boolean)
  );
  const seenInBatchExt = new Set<string>();
  const seenInBatchCodes = new Set<string>();

  const candidates: SheetImportCandidate[] = [];
  const duplicates: SheetImportCandidate[] = [];
  const warnings: string[] = [];

  const operationalMembers = getOperationalMembers(members);
  const safeFallback =
    operationalMembers.find((m) => m.id === fallbackMember.id) ||
    operationalMembers[0] ||
    null;

  for (let r = 1; r < lines.length; r += 1) {
    const cells = splitDelimitedLine(lines[r], delimiter);
    const title = (cells[idxTitle] || '').trim();
    if (!title) {
      warnings.push(`Row ${r + 1}: skipped because Title is empty.`);
      continue;
    }

    if (!safeFallback) {
      warnings.push(
        `Row ${r + 1}: skipped because no operational Resource exists in the team roster.`
      );
      continue;
    }

    const rawCode = idxCode >= 0 ? (cells[idxCode] || '').trim() : '';
    const rawExtId = idxExtId >= 0 ? (cells[idxExtId] || '').trim() : '';
    const assigneeRaw = idxAssignee >= 0 ? (cells[idxAssignee] || '').trim() : '';
    const matchedOperational = assigneeRaw
      ? operationalMembers.find(
          (m) => m.name.toLowerCase() === assigneeRaw.toLowerCase()
        )
      : undefined;

    if (assigneeRaw && !matchedOperational) {
      const nonOperationalMatch = members.find(
        (m) => m.name.toLowerCase() === assigneeRaw.toLowerCase()
      );
      if (nonOperationalMatch) {
        warnings.push(
          `Row ${r + 1}: "${assigneeRaw}" holds a non-operational role (${nonOperationalMatch.role}) and was reassigned to ${safeFallback.name}.`
        );
      }
    }

    const matchedMember = matchedOperational || safeFallback;

    const rawDeadline = idxDeadline >= 0 ? (cells[idxDeadline] || '').trim() : '';
    const parsedDeadline = rawDeadline ? Date.parse(rawDeadline) : NaN;
    const tatDeadlineMs =
      !Number.isNaN(parsedDeadline) && parsedDeadline > 0
        ? parsedDeadline
        : Date.now() + 4 * 3600000;

    const rawSource = idxSource >= 0 ? (cells[idxSource] || '').trim().toLowerCase() : '';
    const source: TaskSource =
      rawSource === 'allotted'
        ? 'allotted'
        : rawSource === 'direct_team' || rawSource.includes('direct')
          ? 'direct_team'
          : 'self_initiative';

    const candidate: SheetImportCandidate = {
      rowNumber: r + 1,
      taskCode: rawCode || `GS-${100 + r}`,
      externalTicketId: rawExtId || rawCode || `sheet-row-${r + 1}`,
      title: title.slice(0, 200),
      description: idxDesc >= 0 ? (cells[idxDesc] || '').trim().slice(0, 1000) : '',
      taskType: normalizeTaskType(idxType >= 0 ? cells[idxType] : undefined),
      source,
      priority: normalizePriority(idxPriority >= 0 ? cells[idxPriority] : undefined),
      assigneeId: matchedMember.id,
      assigneeName: matchedMember.name,
      tatLabel:
        (idxTatLabel >= 0 ? (cells[idxTatLabel] || '').trim() : '') || '4 Hours',
      tatDeadlineMs,
      updateNote: idxNote >= 0 ? (cells[idxNote] || '').trim().slice(0, 500) : '',
      externalUrl: idxUrl >= 0 ? (cells[idxUrl] || '').trim().slice(0, 500) : '',
    };

    const extKey = candidate.externalTicketId.toLowerCase();
    const codeKey = rawCode.toLowerCase();

    if (extKey && (existingExtIds.has(extKey) || seenInBatchExt.has(extKey))) {
      duplicates.push({
        ...candidate,
        duplicateOf: `Duplicate External Ticket ID (${candidate.externalTicketId})`,
      });
      continue;
    }

    if (codeKey && (existingCodes.has(codeKey) || seenInBatchCodes.has(codeKey))) {
      duplicates.push({
        ...candidate,
        duplicateOf: `Duplicate Task Code (${candidate.taskCode})`,
      });
      continue;
    }

    if (extKey) seenInBatchExt.add(extKey);
    if (codeKey) seenInBatchCodes.add(codeKey);
    candidates.push(candidate);
  }

  return { candidates, duplicates, warnings };
}

export function getSuggestedNextStatusOptions(current: TaskStatus): TaskStatus[] {
  if (current === 'pending_approval' || current === 'rejected') return [current];
  return ['approved', 'in_progress', 'pending', 'completed', 'cancelled'];
}
