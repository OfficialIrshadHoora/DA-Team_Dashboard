import crypto from 'crypto';

export type PublicFormFieldType =
  | 'short_text'
  | 'long_text'
  | 'email'
  | 'url'
  | 'dropdown'
  | 'multiple_choice'
  | 'date';

export interface PublicFormField {
  id: string;
  label: string;
  type: PublicFormFieldType;
  required: boolean;
  options?: string[];
  placeholder?: string;
  order: number;
  isDefault?: boolean;
  sheetColumnHeader?: string;
}

export interface ArchivedPublicFormField extends PublicFormField {
  removedAtMs: number;
}

export interface PublicFormConfig {
  version: number;
  updatedAtMs: number;
  updatedByName: string;
  fields: PublicFormField[];
  archivedFields: ArchivedPublicFormField[];
}

export interface AppsScriptEnvConfig {
  webAppUrl: string;
  webhookSecret: string;
  spreadsheetId: string;
  worksheetName: string;
}

export const ALLOWED_FIELD_TYPES = new Set<PublicFormFieldType>([
  'short_text',
  'long_text',
  'email',
  'url',
  'dropdown',
  'multiple_choice',
  'date',
]);

export const ALLOWED_PUBLIC_REQUEST_STATUSES = new Set([
  'new_unassigned',
  'allotted',
  'approved',
  'in_progress',
  'pending',
  'completed',
  'cancelled',
  'rejected',
]);

export const ALLOWED_PRIORITIES = new Set(['low', 'medium', 'high']);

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

export function getPublicSafeFormFields(config: PublicFormConfig) {
  return [...config.fields]
    .sort((a, b) => a.order - b.order)
    .map((f) => ({
      id: f.id,
      label: f.label,
      type: f.type,
      required: Boolean(f.required),
      options: f.options ? [...f.options] : undefined,
      placeholder: f.placeholder || '',
      order: f.order,
    }));
}

function isSafeFieldId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{3,80}$/.test(id);
}

export function isValidEmailAnyDomain(raw: string): boolean {
  const clean = raw.trim();
  return (
    clean.length >= 5 &&
    clean.length <= 200 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)
  );
}

export function sanitizeHttpUrlStrict(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 1000);
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeFormConfigInput(
  rawBody: unknown,
  existingConfig: PublicFormConfig,
  updatedByName: string
): { ok: true; config: PublicFormConfig } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Configuration payload must be a JSON object.' };
  }
  const body = rawBody as { fields?: unknown; restoreDefaults?: boolean };
  if (body.restoreDefaults) {
    const archivedMap = new Map<string, ArchivedPublicFormField>();
    existingConfig.archivedFields.forEach((f) => archivedMap.set(f.id, f));
    const defaultIds = new Set(DEFAULT_PUBLIC_FORM_FIELDS.map((f) => f.id));
    existingConfig.fields.forEach((f) => {
      if (!defaultIds.has(f.id) && !archivedMap.has(f.id)) {
        archivedMap.set(f.id, { ...f, removedAtMs: Date.now() });
      }
    });
    return {
      ok: true,
      config: {
        version: (existingConfig.version || 1) + 1,
        updatedAtMs: Date.now(),
        updatedByName: updatedByName.slice(0, 100),
        fields: DEFAULT_PUBLIC_FORM_FIELDS.map((f) => ({
          ...f,
          options: f.options ? [...f.options] : undefined,
        })),
        archivedFields: Array.from(archivedMap.values()),
      },
    };
  }

  if (!Array.isArray(body.fields) || body.fields.length === 0) {
    return { ok: false, error: 'Form must contain at least one field.' };
  }
  if (body.fields.length > 40) {
    return { ok: false, error: 'Maximum of 40 form fields is allowed.' };
  }

  const existingById = new Map<string, PublicFormField>();
  existingConfig.fields.forEach((f) => existingById.set(f.id, f));
  existingConfig.archivedFields.forEach((f) => {
    if (!existingById.has(f.id)) existingById.set(f.id, f);
  });

  const seenIds = new Set<string>();
  const sanitizedFields: PublicFormField[] = [];

  for (let i = 0; i < body.fields.length; i += 1) {
    const entry = body.fields[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, error: `Field #${i + 1} is invalid.` };
    }
    const rec = entry as Record<string, unknown>;
    const rawId = String(rec.id || '').trim();
    const id = isSafeFieldId(rawId)
      ? rawId
      : `fld_${crypto.randomBytes(4).toString('hex')}`;
    if (seenIds.has(id)) {
      return { ok: false, error: `Duplicate field identifier: ${id}` };
    }
    seenIds.add(id);

    const label = String(rec.label || '').trim().slice(0, 120);
    if (!label) {
      return { ok: false, error: `Field #${i + 1} must have a non-empty label.` };
    }

    const type = String(rec.type || '').trim() as PublicFormFieldType;
    if (!ALLOWED_FIELD_TYPES.has(type)) {
      return { ok: false, error: `Unsupported field type for "${label}".` };
    }

    let options: string[] | undefined;
    if (type === 'dropdown' || type === 'multiple_choice') {
      const rawOpts = Array.isArray(rec.options) ? rec.options : [];
      const uniqueOpts: string[] = [];
      const seenOpt = new Set<string>();
      for (const opt of rawOpts) {
        const clean = String(opt || '').trim().slice(0, 100);
        if (!clean) continue;
        const lower = clean.toLowerCase();
        if (seenOpt.has(lower)) continue;
        seenOpt.add(lower);
        uniqueOpts.push(clean);
      }
      if (uniqueOpts.length === 0) {
        return {
          ok: false,
          error: `"${label}" requires at least one option.`,
        };
      }
      if (uniqueOpts.length > 60) {
        return {
          ok: false,
          error: `"${label}" exceeds the maximum of 60 options.`,
        };
      }
      options = uniqueOpts;
    }

    const prior = existingById.get(id);
    const defaultMatch = DEFAULT_PUBLIC_FORM_FIELDS.find((d) => d.id === id);

    sanitizedFields.push({
      id,
      label,
      type,
      required: Boolean(rec.required),
      ...(options ? { options } : {}),
      placeholder: String(rec.placeholder || '').trim().slice(0, 160),
      order: i,
      isDefault: prior?.isDefault ?? defaultMatch?.isDefault ?? false,
      sheetColumnHeader:
        prior?.sheetColumnHeader ||
        defaultMatch?.sheetColumnHeader ||
        `${label} [${id}]`,
    });
  }

  // Historical data protection: archive any previously published field that was removed
  const archivedMap = new Map<string, ArchivedPublicFormField>();
  existingConfig.archivedFields.forEach((f) => {
    if (!seenIds.has(f.id)) {
      archivedMap.set(f.id, f);
    }
  });
  existingConfig.fields.forEach((f) => {
    if (!seenIds.has(f.id) && !archivedMap.has(f.id)) {
      archivedMap.set(f.id, { ...f, removedAtMs: Date.now() });
    }
  });

  return {
    ok: true,
    config: {
      version: (existingConfig.version || 1) + 1,
      updatedAtMs: Date.now(),
      updatedByName: updatedByName.slice(0, 100),
      fields: sanitizedFields,
      archivedFields: Array.from(archivedMap.values()),
    },
  };
}

// Per-IP sliding window rate limiter (bounded size to prevent memory bloat)
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 10;
const ipHits = new Map<string, number[]>();

export function checkSubmissionRateLimit(clientIp: string): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const key = (clientIp || 'unknown').slice(0, 100);
  const now = Date.now();

  if (ipHits.size > 2000) {
    for (const [k, stamps] of ipHits.entries()) {
      const fresh = stamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) ipHits.delete(k);
      else ipHits.set(k, fresh);
    }
  }

  const hits = (ipHits.get(key) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  if (hits.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = hits[0] || now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000)
    );
    ipHits.set(key, hits);
    return { allowed: false, retryAfterSeconds };
  }
  hits.push(now);
  ipHits.set(key, hits);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function generateRequestId(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `REQ-${y}${m}${day}-${rand}`;
}

export function validateAndBuildPublicSubmission(
  rawBody: unknown,
  config: PublicFormConfig
):
  | { ok: true; spam: true }
  | {
      ok: true;
      spam: false;
      payload: {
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
      };
    }
  | { ok: false; error: string; fieldErrors?: Record<string, string> } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Submission body must be a JSON object.' };
  }
  const body = rawBody as Record<string, unknown>;

  // Honeypot anti-spam trap (hidden from real users)
  const hpVal = String(body.website_url_confirm || body._hp || '').trim();
  if (hpVal.length > 0) {
    return { ok: true, spam: true };
  }

  const rawValues =
    body.values && typeof body.values === 'object' && !Array.isArray(body.values)
      ? (body.values as Record<string, unknown>)
      : {};

  const fieldErrors: Record<string, string> = {};
  const cleanValues: Record<string, string> = {};
  const fieldLabels: Record<string, string> = {};

  for (const field of config.fields) {
    fieldLabels[field.id] = field.label;
    const rawVal = String(rawValues[field.id] ?? '').trim();

    if (field.required && !rawVal) {
      fieldErrors[field.id] = `${field.label} is required.`;
      continue;
    }
    if (!rawVal) {
      cleanValues[field.id] = '';
      continue;
    }

    const maxLen = field.type === 'long_text' ? 4000 : field.type === 'url' ? 1000 : 400;
    if (rawVal.length > maxLen) {
      fieldErrors[field.id] = `${field.label} exceeds maximum length (${maxLen} chars).`;
      continue;
    }

    if (field.type === 'email') {
      if (!isValidEmailAnyDomain(rawVal)) {
        fieldErrors[field.id] = 'Please enter a valid email address.';
        continue;
      }
      cleanValues[field.id] = rawVal.toLowerCase();
    } else if (field.type === 'url') {
      const safeUrl = sanitizeHttpUrlStrict(rawVal);
      if (!safeUrl) {
        fieldErrors[field.id] = 'URL must start with http:// or https://.';
        continue;
      }
      cleanValues[field.id] = safeUrl;
    } else if (field.type === 'dropdown' || field.type === 'multiple_choice') {
      if (field.options && field.options.length > 0 && !field.options.includes(rawVal)) {
        fieldErrors[field.id] = `Please select a valid option for ${field.label}.`;
        continue;
      }
      cleanValues[field.id] = rawVal;
    } else if (field.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawVal)) {
        fieldErrors[field.id] = 'Please select a valid date (YYYY-MM-DD).';
        continue;
      }
      cleanValues[field.id] = rawVal;
    } else {
      cleanValues[field.id] = rawVal;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    const firstMsg = Object.values(fieldErrors)[0];
    return { ok: false, error: firstMsg, fieldErrors };
  }

  const rawIdem = String(body.idempotencyKey || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
  const submittedAtMs = Date.now();
  const requestId = generateRequestId(submittedAtMs);

  return {
    ok: true,
    spam: false,
    payload: {
      requestId,
      idempotencyKey: rawIdem || requestId,
      submittedAtMs,
      values: cleanValues,
      fieldLabels,
      name: cleanValues.fld_name || '',
      email: cleanValues.fld_email || '',
      title: cleanValues.fld_title || cleanValues.fld_use_case?.slice(0, 120) || 'Public Request',
      requestingTeam: cleanValues.fld_team || '',
      requestCategory: cleanValues.fld_category || '',
      primaryUseCase: cleanValues.fld_use_case || '',
      relatedLink: cleanValues.fld_link || '',
      description: cleanValues.fld_description || '',
    },
  };
}

export function readAppsScriptEnvConfig(
  getEnvFn: (key: string) => string
): AppsScriptEnvConfig {
  return {
    webAppUrl: getEnvFn('GOOGLE_SHEETS_WEBAPP_URL'),
    webhookSecret: getEnvFn('GOOGLE_SHEETS_WEBHOOK_SECRET'),
    spreadsheetId: getEnvFn('GOOGLE_SPREADSHEET_ID'),
    worksheetName: getEnvFn('GOOGLE_WORKSHEET_NAME') || 'Sheet1',
  };
}

export function isValidAppsScriptUrl(urlStr: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      parsed.pathname.startsWith('/macros/s/')
    );
  } catch {
    return false;
  }
}

export type AppsScriptResult<T = Record<string, unknown>> =
  | { ok: true; data: T }
  | {
      ok: false;
      configured: boolean;
      status: number;
      conflict?: boolean;
      error: string;
    };

export async function callAppsScript<T = Record<string, unknown>>(
  action:
    | 'ping'
    | 'getFormConfig'
    | 'saveFormConfig'
    | 'submitRequest'
    | 'listRequests'
    | 'updateRequest',
  payload: Record<string, unknown>,
  env: AppsScriptEnvConfig,
  maxAttempts = 2
): Promise<AppsScriptResult<T>> {
  if (!env.webAppUrl || !env.webhookSecret) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'Google Sheets storage is not configured on the server yet. Set GOOGLE_SHEETS_WEBAPP_URL and GOOGLE_SHEETS_WEBHOOK_SECRET to enable live Google Sheets sync.',
    };
  }
  if (!isValidAppsScriptUrl(env.webAppUrl)) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'GOOGLE_SHEETS_WEBAPP_URL must be a valid https://script.google.com/macros/s/.../exec Web App URL.',
    };
  }

  let lastError = 'Unable to reach Google Sheets backend.';
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const postResp = await fetch(env.webAppUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          ...payload,
          action,
          secret: env.webhookSecret,
        }),
        redirect: 'manual',
        signal: controller.signal,
      });

      let resp = postResp;
      if (
        postResp.status === 301 ||
        postResp.status === 302 ||
        postResp.status === 303
      ) {
        const location = postResp.headers.get('location') || '';
        if (location) {
          let parsedLoc: URL | null = null;
          try {
            parsedLoc = new URL(location);
          } catch {
            parsedLoc = null;
          }
          if (parsedLoc && parsedLoc.hostname === 'accounts.google.com') {
            clearTimeout(timer);
            return {
              ok: false,
              configured: true,
              status: 502,
              error:
                'Google Apps Script redirected to Google Sign-In. Redeploy your Web App with "Execute as: Me" and "Who has access: Anyone" (and use the new /exec URL). If using a company Google Workspace account, confirm external "Anyone" access is allowed by your admin.',
            };
          }
          if (
            !parsedLoc ||
            parsedLoc.protocol !== 'https:' ||
            (parsedLoc.hostname !== 'script.googleusercontent.com' &&
              parsedLoc.hostname !== 'script.google.com')
          ) {
            clearTimeout(timer);
            return {
              ok: false,
              configured: true,
              status: 502,
              error:
                'Google Apps Script returned an unexpected redirect destination. Check GOOGLE_SHEETS_WEBAPP_URL.',
            };
          }
          resp = await fetch(parsedLoc.toString(), {
            method: 'GET',
            redirect: 'follow',
            signal: controller.signal,
          });
        }
      }

      clearTimeout(timer);

      const text = await resp.text();
      if (!resp.ok) {
        lastError = `Google Sheets service returned HTTP ${resp.status}.`;
        if (resp.status >= 500 && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        return { ok: false, configured: true, status: 502, error: lastError };
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        const lower = text.toLowerCase();
        if (
          lower.includes('accounts.google.com') ||
          lower.includes('servicelogin') ||
          lower.includes('sign in - google accounts')
        ) {
          return {
            ok: false,
            configured: true,
            status: 502,
            error:
              'Google Apps Script asked for Google Sign-In instead of returning data. Redeploy as Web App with "Execute as: Me" and "Who has access: Anyone", and verify GOOGLE_SHEETS_WEBAPP_URL uses that deployment\'s /exec URL.',
          };
        }
        if (lower.includes('script function not found: dopost')) {
          return {
            ok: false,
            configured: true,
            status: 502,
            error:
              'Google Apps Script could not find doPost. Make sure you pasted the full Code.gs script, saved it, and created a New deployment (Web app).',
          };
        }
        if (
          lower.includes('sorry, unable to open the file') ||
          lower.includes('page not found')
        ) {
          return {
            ok: false,
            configured: true,
            status: 502,
            error:
              'Google could not find that Web App deployment. Copy the active /exec URL from Deploy → Manage deployments and update GOOGLE_SHEETS_WEBAPP_URL.',
          };
        }
        const titleMatch = text.match(/<title[^>]*>([^<]{1,80})<\/title>/i);
        const pageHint = titleMatch
          ? ` (page title: "${titleMatch[1].replace(/\s+/g, ' ').trim()}")`
          : '';
        return {
          ok: false,
          configured: true,
          status: 502,
          error: `Google Apps Script returned an invalid response${pageHint}. Confirm the Web App is deployed with "Execute as: Me" and "Who has access: Anyone", and that you pasted the latest Code.gs.`,
        };
      }

      if (parsed.ok === false) {
        return {
          ok: false,
          configured: true,
          status: parsed.conflict ? 409 : 502,
          conflict: Boolean(parsed.conflict),
          error: String(parsed.error || 'Google Sheets operation failed.'),
        };
      }

      return { ok: true, data: parsed as T };
    } catch (err) {
      clearTimeout(timer);
      lastError =
        err instanceof Error && err.name === 'AbortError'
          ? 'Google Sheets request timed out. Please retry.'
          : 'Network error while communicating with Google Sheets.';
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
    }
  }

  return { ok: false, configured: true, status: 502, error: lastError };
}

export function sanitizePublicRequestPatch(
  rawBody: unknown,
  actor: {
    uid: string;
    memberId: string;
    name: string;
    role: string;
    isAdmin: boolean;
  }
):
  | {
      ok: true;
      expectedLastUpdatedMs: number;
      patch: Record<string, unknown>;
    }
  | { ok: false; status: number; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, status: 400, error: 'Update body must be a JSON object.' };
  }
  const body = rawBody as Record<string, unknown>;
  const expectedLastUpdatedMs = Number(body.expectedLastUpdatedMs || 0);
  const patch: Record<string, unknown> = {};

  if (body.status !== undefined) {
    const status = String(body.status).trim();
    if (!ALLOWED_PUBLIC_REQUEST_STATUSES.has(status)) {
      return { ok: false, status: 400, error: 'Invalid status value.' };
    }
    patch.status = status;
    if (status === 'completed') {
      patch.completedAtMs = Number(body.completedAtMs || Date.now());
    } else if (body.completedAtMs === 0) {
      patch.completedAtMs = 0;
    }
  }

  if (body.priority !== undefined) {
    if (!actor.isAdmin) {
      return { ok: false, status: 403, error: 'Only Admin can change request priority.' };
    }
    const prio = String(body.priority).trim().toLowerCase();
    if (!ALLOWED_PRIORITIES.has(prio)) {
      return { ok: false, status: 400, error: 'Priority must be low, medium, or high.' };
    }
    patch.priority = prio;
  }

  if (body.assignedToId !== undefined || body.assignedToName !== undefined) {
    const nextAssigneeId = String(body.assignedToId || '').trim().slice(0, 100);
    const nextAssigneeName = String(body.assignedToName || '').trim().slice(0, 100);
    if (!actor.isAdmin && nextAssigneeId !== actor.memberId) {
      return {
        ok: false,
        status: 403,
        error: 'Only Admin can assign requests to other team members.',
      };
    }
    patch.assignedToId = nextAssigneeId;
    patch.assignedToName = nextAssigneeName;
    patch.assignmentDateMs = nextAssigneeId ? Number(body.assignmentDateMs || Date.now()) : 0;
  }

  if (body.internalInstructions !== undefined) {
    if (!actor.isAdmin) {
      return { ok: false, status: 403, error: 'Only Admin can edit internal instructions.' };
    }
    patch.internalInstructions = String(body.internalInstructions || '').trim().slice(0, 3000);
  }

  if (body.updateNote !== undefined) {
    patch.updateNote = String(body.updateNote || '').trim().slice(0, 1000);
  }
  if (body.delayReason !== undefined) {
    patch.delayReason = String(body.delayReason || '').trim().slice(0, 300);
  }
  if (body.improvementNote !== undefined) {
    patch.improvementNote = String(body.improvementNote || '').trim().slice(0, 1000);
  }
  if (body.tatLabel !== undefined) {
    patch.tatLabel = String(body.tatLabel || '').trim().slice(0, 60);
  }
  if (body.tatDeadlineMs !== undefined) {
    const dl = Number(body.tatDeadlineMs);
    if (Number.isFinite(dl) && dl > 0) patch.tatDeadlineMs = dl;
  }

  if (body.newCommentText !== undefined) {
    const commentText = String(body.newCommentText || '').trim().slice(0, 1500);
    if (commentText) {
      patch.newComment = {
        id: `cmt_${crypto.randomBytes(4).toString('hex')}`,
        authorName: actor.name.slice(0, 100),
        authorMemberId: actor.memberId.slice(0, 100),
        authorRole: actor.role,
        text: commentText,
        createdAtMs: Date.now(),
      };
    }
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, status: 400, error: 'No valid fields provided to update.' };
  }

  return { ok: true, expectedLastUpdatedMs, patch };
}
