import {
  PublicFormConfig,
  PublicFormField,
  PublicFormFieldType,
  PublicRequestRecord,
  TaskItem,
  TaskStatus,
} from '../types';

export const PUBLIC_REQUEST_ROUTE = '/public-request';
export const PUBLIC_REQUEST_SOURCE_LABEL = 'Public Request Form';

export const FIELD_TYPE_META: Record<
  PublicFormFieldType,
  { label: string; supportsOptions: boolean; description: string }
> = {
  short_text: {
    label: 'Short Text',
    supportsOptions: false,
    description: 'Single-line text input',
  },
  long_text: {
    label: 'Long Text',
    supportsOptions: false,
    description: 'Multi-line textarea',
  },
  email: {
    label: 'Email',
    supportsOptions: false,
    description: 'Accepts personal & work email addresses',
  },
  url: {
    label: 'URL',
    supportsOptions: false,
    description: 'Web link (http:// or https://)',
  },
  dropdown: {
    label: 'Dropdown',
    supportsOptions: true,
    description: 'Select one option from a menu',
  },
  multiple_choice: {
    label: 'Multiple Choice',
    supportsOptions: true,
    description: 'Choose one radio option',
  },
  date: {
    label: 'Date',
    supportsOptions: false,
    description: 'Calendar date picker',
  },
};

export const FIELD_TYPE_ORDER: PublicFormFieldType[] = [
  'short_text',
  'long_text',
  'email',
  'url',
  'dropdown',
  'multiple_choice',
  'date',
];

export const DEFAULT_TEAM_OPTIONS = [
  'Hoora - Operations',
  'Hoora - Marketing',
  'Hoora - Sales',
  'Hoora - Finance',
  'Hoora - Leadership',
  'Hoora - Tech',
  'Hoora - Product',
  'Other',
];

export const DEFAULT_CATEGORY_OPTIONS = [
  'Dashboard / Reporting',
  'Data Access / Extraction',
  'Data Analysis / Calculations',
  'Data Tracking',
  'Collection / Database Changes',
  'New Data Collection / Pipeline',
  'Other',
];

export const DEFAULT_USE_CASE_OPTIONS = [
  'Daily Operations Monitoring',
  'Revenue / Financial Tracking',
  'Conversion Funnel Monitoring',
  'Customer & User Behavior Analysis',
  'Marketing Performance Tracking',
  'Supply & Partner Performance',
  'Customer Experience & Feedback',
  'Executive & Leadership Reporting',
  'Investor Relations',
  'Product & Technology Analytics',
  'Data Management & Quality',
  'Other',
];

/**
 * Default 8 fields for the Hoora - DA Team Public Request Form.
 * Stable internal IDs never change even if Admin renames labels.
 */
export const DEFAULT_PUBLIC_FORM_FIELDS: PublicFormField[] = [
  {
    id: 'fld_name',
    label: 'Name',
    type: 'short_text',
    required: true,
    placeholder: 'Your full name',
    order: 0,
    isDefault: true,
    sheetColumnHeader: 'Name',
  },
  {
    id: 'fld_email',
    label: 'Email',
    type: 'email',
    required: true,
    placeholder: 'you@example.com',
    order: 1,
    isDefault: true,
    sheetColumnHeader: 'Email',
  },
  {
    id: 'fld_title',
    label: 'Request Title',
    type: 'short_text',
    required: true,
    placeholder: 'Short summary of your request',
    order: 2,
    isDefault: true,
    sheetColumnHeader: 'Request Title',
  },
  {
    id: 'fld_team',
    label: 'Requesting Team',
    type: 'dropdown',
    required: true,
    options: [...DEFAULT_TEAM_OPTIONS],
    placeholder: 'Select your team',
    order: 3,
    isDefault: true,
    sheetColumnHeader: 'Requesting Team',
  },
  {
    id: 'fld_category',
    label: 'Request Category',
    type: 'dropdown',
    required: true,
    options: [...DEFAULT_CATEGORY_OPTIONS],
    placeholder: 'Select request category',
    order: 4,
    isDefault: true,
    sheetColumnHeader: 'Request Category',
  },
  {
    id: 'fld_use_case',
    label: 'What is the primary use case?',
    type: 'dropdown',
    required: true,
    options: [...DEFAULT_USE_CASE_OPTIONS],
    placeholder: 'Select primary use case',
    order: 5,
    isDefault: true,
    sheetColumnHeader: 'What is the primary use case?',
  },
  {
    id: 'fld_link',
    label: 'Related Link (If Applicable)',
    type: 'url',
    required: false,
    placeholder: 'https://...',
    order: 6,
    isDefault: true,
    sheetColumnHeader: 'Related Link (If Applicable)',
  },
  {
    id: 'fld_description',
    label: 'Requirement Description',
    type: 'long_text',
    required: true,
    placeholder: 'Describe metrics, filters, date range, expected output, or context',
    order: 7,
    isDefault: true,
    sheetColumnHeader: 'Requirement Description',
  },
];

export function createDefaultPublicFormConfig(): PublicFormConfig {
  return {
    version: 1,
    updatedAtMs: 0,
    updatedByName: 'System Default',
    fields: DEFAULT_PUBLIC_FORM_FIELDS.map((f) => ({
      ...f,
      options: f.options ? [...f.options] : undefined,
    })),
    archivedFields: [],
  };
}

export function isValidEmailAddress(email: string): boolean {
  const clean = email.trim();
  return clean.length >= 5 && clean.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

export function getSafeHttpUrl(raw?: string | null): string | null {
  const val = String(raw || '').trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function validatePublicFormValues(
  fields: PublicFormField[],
  values: Record<string, string>
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = String(values[field.id] || '').trim();
    if (field.required && !raw) {
      errors[field.id] = `${field.label} is required.`;
      continue;
    }
    if (!raw) continue;

    if (field.type === 'email' && !isValidEmailAddress(raw)) {
      errors[field.id] = 'Please enter a valid email address.';
    } else if (field.type === 'url' && !getSafeHttpUrl(raw)) {
      errors[field.id] = 'Please enter a valid URL starting with http:// or https://.';
    } else if (
      (field.type === 'dropdown' || field.type === 'multiple_choice') &&
      Array.isArray(field.options) &&
      field.options.length > 0 &&
      !field.options.includes(raw)
    ) {
      errors[field.id] = `Please select a valid option for ${field.label}.`;
    } else if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      errors[field.id] = 'Please select a valid date.';
    } else if (raw.length > (field.type === 'long_text' ? 4000 : 400)) {
      errors[field.id] = `${field.label} exceeds the maximum allowed length.`;
    }
  }
  return errors;
}

export function isGoogleSheetsPublicTask(task: TaskItem | null | undefined): boolean {
  return Boolean(task && task.isPublicSheetRecord && task.externalSource === 'public_request_form');
}

export function publicRequestToTaskItem(record: PublicRequestRecord): TaskItem {
  const summaryLines: string[] = [
    `Request ID: ${record.requestId}`,
    `Source: ${PUBLIC_REQUEST_SOURCE_LABEL}`,
    ...(record.name ? [`Submitted By: ${record.name}`] : []),
    ...(record.email ? [`Email: ${record.email}`] : []),
    `Requesting Team: ${record.requestingTeam}`,
    `Request Category: ${record.requestCategory}`,
    `What is the primary use case?: ${record.primaryUseCase}`,
  ];
  if (record.relatedLink) {
    summaryLines.push(`Related Link (If Applicable): ${record.relatedLink}`);
  }
  summaryLines.push(`Requirement Description: ${record.description}`);

  const coreIds = new Set([
    'fld_name',
    'fld_email',
    'fld_title',
    'fld_team',
    'fld_category',
    'fld_use_case',
    'fld_link',
    'fld_description',
  ]);
  for (const [k, v] of Object.entries(record.values || {})) {
    if (coreIds.has(k) || !v) continue;
    const label = record.fieldLabels?.[k] || k;
    summaryLines.push(`${label}: ${v}`);
  }

  const normalizedStatus: TaskStatus = record.assignedToId
    ? record.status === 'new_unassigned'
      ? 'allotted'
      : record.status
    : record.status === 'completed' || record.status === 'cancelled' || record.status === 'rejected'
      ? record.status
      : 'new_unassigned';

  const submittedAtMs = record.submittedAtMs || Date.now();
  const fallbackDeadline =
    submittedAtMs + (record.priority === 'high' ? 4 : 24) * 3600000;

  return {
    id: `pubreq_${record.requestId}`,
    workspaceId: 'hoora-tech',
    taskCode: record.requestId,
    title: record.title || 'Untitled Request',
    description: record.description || '',
    taskType: 'regular',
    source: 'direct_team',
    priority: record.priority || 'medium',
    status: normalizedStatus,
    approvalStatus: record.assignedToId ? 'approved' : 'not_required',
    assigneeId: record.assignedToId || '',
    assigneeName: record.assignedToName || '',
    intendedAssigneeId: record.assignedToId || '',
    intendedAssigneeName: record.assignedToName || '',
    allottedByName: record.name || 'Public Requester',
    createdByUid: 'public_request_form',
    requestedByUid: 'public_request_form',
    requestedByMemberId: '',
    requestedByName: record.name || 'Public Requester',
    requestedByRole: 'resource',
    submittedAtMs,
    reviewedByUid: '',
    reviewedByName: '',
    reviewedAtMs: record.assignmentDateMs || 0,
    rejectionReason: '',
    tatLabel: record.tatLabel || (record.priority === 'high' ? '4 Hours' : '1 Day'),
    tatDeadlineMs: record.tatDeadlineMs || fallbackDeadline,
    updateNote: record.updateNote || '',
    delayReason: record.delayReason || '',
    improvementNote: record.improvementNote || '',
    completedAtMs: record.completedAtMs || 0,
    externalSource: 'public_request_form',
    externalTicketId: record.requestId,
    externalUrl: record.relatedLink || '',
    requesterName: record.name || '',
    requesterEmail: record.email || '',
    requesterTeam: record.requestingTeam || '',
    requestCategory: record.requestCategory || '',
    submittedResponseSummary: summaryLines.join('\n'),
    isPublicSheetRecord: true,
    publicRequestData: record,
    createdAtMs: submittedAtMs,
    updatedAtMs: record.lastUpdatedMs || submittedAtMs,
  };
}

export function buildShareUrls(publicUrl: string, title = 'Hoora - DA Team Request Form') {
  const encodedUrl = encodeURIComponent(publicUrl);
  const encodedText = encodeURIComponent(`Submit your request to the Hoora DA Team here: ${publicUrl}`);
  const encodedSubject = encodeURIComponent(title);
  const encodedBody = encodeURIComponent(
    `Hi,\n\nPlease submit your data/analytics request using the Hoora - DA Team Public Request Form:\n${publicUrl}\n\nThank you.`
  );
  return {
    whatsapp: `https://wa.me/?text=${encodedText}`,
    email: `mailto:?subject=${encodedSubject}&body=${encodedBody}`,
    encodedUrl,
  };
}

export function makeStableFieldId(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `fld_${slug || 'custom'}_${suffix}`;
}
