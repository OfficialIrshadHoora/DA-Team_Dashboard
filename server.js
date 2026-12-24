// server.ts
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import crypto3 from "crypto";
import express from "express";
import fs2 from "fs";
import path2 from "path";
import { fileURLToPath } from "url";

// shared/publicRequestBackend.ts
import crypto from "crypto";
var ALLOWED_FIELD_TYPES = /* @__PURE__ */ new Set([
  "short_text",
  "long_text",
  "email",
  "url",
  "dropdown",
  "multiple_choice",
  "date"
]);
var ALLOWED_PUBLIC_REQUEST_STATUSES = /* @__PURE__ */ new Set([
  "new_unassigned",
  "allotted",
  "approved",
  "in_progress",
  "pending",
  "completed",
  "cancelled",
  "rejected"
]);
var ALLOWED_PRIORITIES = /* @__PURE__ */ new Set(["low", "medium", "high"]);
var DEFAULT_TEAM_OPTIONS = [
  "Hoora - Operations",
  "Hoora - Marketing",
  "Hoora - Sales",
  "Hoora - Finance",
  "Hoora - Leadership",
  "Hoora - Tech",
  "Hoora - Product",
  "Other"
];
var DEFAULT_CATEGORY_OPTIONS = [
  "Dashboard / Reporting",
  "Data Access / Extraction",
  "Data Analysis / Calculations",
  "Data Tracking",
  "Collection / Database Changes",
  "New Data Collection / Pipeline",
  "Other"
];
var DEFAULT_USE_CASE_OPTIONS = [
  "Daily Operations Monitoring",
  "Revenue / Financial Tracking",
  "Conversion Funnel Monitoring",
  "Customer & User Behavior Analysis",
  "Marketing Performance Tracking",
  "Supply & Partner Performance",
  "Customer Experience & Feedback",
  "Executive & Leadership Reporting",
  "Investor Relations",
  "Product & Technology Analytics",
  "Data Management & Quality",
  "Other"
];
var DEFAULT_PUBLIC_FORM_FIELDS = [
  {
    id: "fld_name",
    label: "Name",
    type: "short_text",
    required: true,
    placeholder: "Your full name",
    order: 0,
    isDefault: true,
    sheetColumnHeader: "Name"
  },
  {
    id: "fld_email",
    label: "Email",
    type: "email",
    required: true,
    placeholder: "you@example.com",
    order: 1,
    isDefault: true,
    sheetColumnHeader: "Email"
  },
  {
    id: "fld_title",
    label: "Request Title",
    type: "short_text",
    required: true,
    placeholder: "Short summary of your request",
    order: 2,
    isDefault: true,
    sheetColumnHeader: "Request Title"
  },
  {
    id: "fld_team",
    label: "Requesting Team",
    type: "dropdown",
    required: true,
    options: [...DEFAULT_TEAM_OPTIONS],
    placeholder: "Select your team",
    order: 3,
    isDefault: true,
    sheetColumnHeader: "Requesting Team"
  },
  {
    id: "fld_category",
    label: "Request Category",
    type: "dropdown",
    required: true,
    options: [...DEFAULT_CATEGORY_OPTIONS],
    placeholder: "Select request category",
    order: 4,
    isDefault: true,
    sheetColumnHeader: "Request Category"
  },
  {
    id: "fld_use_case",
    label: "What is the primary use case?",
    type: "dropdown",
    required: true,
    options: [...DEFAULT_USE_CASE_OPTIONS],
    placeholder: "Select primary use case",
    order: 5,
    isDefault: true,
    sheetColumnHeader: "What is the primary use case?"
  },
  {
    id: "fld_link",
    label: "Related Link (If Applicable)",
    type: "url",
    required: false,
    placeholder: "https://...",
    order: 6,
    isDefault: true,
    sheetColumnHeader: "Related Link (If Applicable)"
  },
  {
    id: "fld_description",
    label: "Requirement Description",
    type: "long_text",
    required: true,
    placeholder: "Describe metrics, filters, date range, expected output, or context",
    order: 7,
    isDefault: true,
    sheetColumnHeader: "Requirement Description"
  }
];
function createDefaultPublicFormConfig() {
  return {
    version: 1,
    updatedAtMs: 0,
    updatedByName: "System Default",
    fields: DEFAULT_PUBLIC_FORM_FIELDS.map((f) => ({
      ...f,
      options: f.options ? [...f.options] : void 0
    })),
    archivedFields: []
  };
}
function getPublicSafeFormFields(config) {
  return [...config.fields].sort((a, b) => a.order - b.order).map((f) => ({
    id: f.id,
    label: f.label,
    type: f.type,
    required: Boolean(f.required),
    options: f.options ? [...f.options] : void 0,
    placeholder: f.placeholder || "",
    order: f.order
  }));
}
function isSafeFieldId(id) {
  return /^[a-zA-Z0-9_-]{3,80}$/.test(id);
}
function isValidEmailAnyDomain(raw) {
  const clean = raw.trim();
  return clean.length >= 5 && clean.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}
function sanitizeHttpUrlStrict(raw) {
  const clean = raw.trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString().slice(0, 1e3);
    }
  } catch {
    return "";
  }
  return "";
}
function sanitizeFormConfigInput(rawBody, existingConfig, updatedByName) {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, error: "Configuration payload must be a JSON object." };
  }
  const body = rawBody;
  if (body.restoreDefaults) {
    const archivedMap2 = /* @__PURE__ */ new Map();
    existingConfig.archivedFields.forEach((f) => archivedMap2.set(f.id, f));
    const defaultIds = new Set(DEFAULT_PUBLIC_FORM_FIELDS.map((f) => f.id));
    existingConfig.fields.forEach((f) => {
      if (!defaultIds.has(f.id) && !archivedMap2.has(f.id)) {
        archivedMap2.set(f.id, { ...f, removedAtMs: Date.now() });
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
          options: f.options ? [...f.options] : void 0
        })),
        archivedFields: Array.from(archivedMap2.values())
      }
    };
  }
  if (!Array.isArray(body.fields) || body.fields.length === 0) {
    return { ok: false, error: "Form must contain at least one field." };
  }
  if (body.fields.length > 40) {
    return { ok: false, error: "Maximum of 40 form fields is allowed." };
  }
  const existingById = /* @__PURE__ */ new Map();
  existingConfig.fields.forEach((f) => existingById.set(f.id, f));
  existingConfig.archivedFields.forEach((f) => {
    if (!existingById.has(f.id)) existingById.set(f.id, f);
  });
  const seenIds = /* @__PURE__ */ new Set();
  const sanitizedFields = [];
  for (let i = 0; i < body.fields.length; i += 1) {
    const entry = body.fields[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, error: `Field #${i + 1} is invalid.` };
    }
    const rec = entry;
    const rawId = String(rec.id || "").trim();
    const id = isSafeFieldId(rawId) ? rawId : `fld_${crypto.randomBytes(4).toString("hex")}`;
    if (seenIds.has(id)) {
      return { ok: false, error: `Duplicate field identifier: ${id}` };
    }
    seenIds.add(id);
    const label = String(rec.label || "").trim().slice(0, 120);
    if (!label) {
      return { ok: false, error: `Field #${i + 1} must have a non-empty label.` };
    }
    const type = String(rec.type || "").trim();
    if (!ALLOWED_FIELD_TYPES.has(type)) {
      return { ok: false, error: `Unsupported field type for "${label}".` };
    }
    let options;
    if (type === "dropdown" || type === "multiple_choice") {
      const rawOpts = Array.isArray(rec.options) ? rec.options : [];
      const uniqueOpts = [];
      const seenOpt = /* @__PURE__ */ new Set();
      for (const opt of rawOpts) {
        const clean = String(opt || "").trim().slice(0, 100);
        if (!clean) continue;
        const lower = clean.toLowerCase();
        if (seenOpt.has(lower)) continue;
        seenOpt.add(lower);
        uniqueOpts.push(clean);
      }
      if (uniqueOpts.length === 0) {
        return {
          ok: false,
          error: `"${label}" requires at least one option.`
        };
      }
      if (uniqueOpts.length > 60) {
        return {
          ok: false,
          error: `"${label}" exceeds the maximum of 60 options.`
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
      ...options ? { options } : {},
      placeholder: String(rec.placeholder || "").trim().slice(0, 160),
      order: i,
      isDefault: prior?.isDefault ?? defaultMatch?.isDefault ?? false,
      sheetColumnHeader: prior?.sheetColumnHeader || defaultMatch?.sheetColumnHeader || `${label} [${id}]`
    });
  }
  const archivedMap = /* @__PURE__ */ new Map();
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
      archivedFields: Array.from(archivedMap.values())
    }
  };
}
var RATE_LIMIT_WINDOW_MS = 10 * 60 * 1e3;
var RATE_LIMIT_MAX_REQUESTS = 10;
var ipHits = /* @__PURE__ */ new Map();
function checkSubmissionRateLimit(clientIp) {
  const key = (clientIp || "unknown").slice(0, 100);
  const now = Date.now();
  if (ipHits.size > 2e3) {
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
      Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1e3)
    );
    ipHits.set(key, hits);
    return { allowed: false, retryAfterSeconds };
  }
  hits.push(now);
  ipHits.set(key, hits);
  return { allowed: true, retryAfterSeconds: 0 };
}
function generateRequestId(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `REQ-${y}${m}${day}-${rand}`;
}
function validateAndBuildPublicSubmission(rawBody, config) {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, error: "Submission body must be a JSON object." };
  }
  const body = rawBody;
  const hpVal = String(body.website_url_confirm || body._hp || "").trim();
  if (hpVal.length > 0) {
    return { ok: true, spam: true };
  }
  const rawValues = body.values && typeof body.values === "object" && !Array.isArray(body.values) ? body.values : {};
  const fieldErrors = {};
  const cleanValues = {};
  const fieldLabels = {};
  for (const field of config.fields) {
    fieldLabels[field.id] = field.label;
    const rawVal = String(rawValues[field.id] ?? "").trim();
    if (field.required && !rawVal) {
      fieldErrors[field.id] = `${field.label} is required.`;
      continue;
    }
    if (!rawVal) {
      cleanValues[field.id] = "";
      continue;
    }
    const maxLen = field.type === "long_text" ? 4e3 : field.type === "url" ? 1e3 : 400;
    if (rawVal.length > maxLen) {
      fieldErrors[field.id] = `${field.label} exceeds maximum length (${maxLen} chars).`;
      continue;
    }
    if (field.type === "email") {
      if (!isValidEmailAnyDomain(rawVal)) {
        fieldErrors[field.id] = "Please enter a valid email address.";
        continue;
      }
      cleanValues[field.id] = rawVal.toLowerCase();
    } else if (field.type === "url") {
      const safeUrl = sanitizeHttpUrlStrict(rawVal);
      if (!safeUrl) {
        fieldErrors[field.id] = "URL must start with http:// or https://.";
        continue;
      }
      cleanValues[field.id] = safeUrl;
    } else if (field.type === "dropdown" || field.type === "multiple_choice") {
      if (field.options && field.options.length > 0 && !field.options.includes(rawVal)) {
        fieldErrors[field.id] = `Please select a valid option for ${field.label}.`;
        continue;
      }
      cleanValues[field.id] = rawVal;
    } else if (field.type === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawVal)) {
        fieldErrors[field.id] = "Please select a valid date (YYYY-MM-DD).";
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
  const rawIdem = String(body.idempotencyKey || "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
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
      name: cleanValues.fld_name || "",
      email: cleanValues.fld_email || "",
      title: cleanValues.fld_title || cleanValues.fld_use_case?.slice(0, 120) || "Public Request",
      requestingTeam: cleanValues.fld_team || "",
      requestCategory: cleanValues.fld_category || "",
      primaryUseCase: cleanValues.fld_use_case || "",
      relatedLink: cleanValues.fld_link || "",
      description: cleanValues.fld_description || ""
    }
  };
}
function sanitizePublicRequestPatch(rawBody, actor) {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, status: 400, error: "Update body must be a JSON object." };
  }
  const body = rawBody;
  const expectedLastUpdatedMs = Number(body.expectedLastUpdatedMs || 0);
  const patch = {};
  if (body.status !== void 0) {
    const status = String(body.status).trim();
    if (!ALLOWED_PUBLIC_REQUEST_STATUSES.has(status)) {
      return { ok: false, status: 400, error: "Invalid status value." };
    }
    patch.status = status;
    if (status === "completed") {
      patch.completedAtMs = Number(body.completedAtMs || Date.now());
    } else if (body.completedAtMs === 0) {
      patch.completedAtMs = 0;
    }
  }
  if (body.priority !== void 0) {
    if (!actor.isAdmin) {
      return { ok: false, status: 403, error: "Only Admin can change request priority." };
    }
    const prio = String(body.priority).trim().toLowerCase();
    if (!ALLOWED_PRIORITIES.has(prio)) {
      return { ok: false, status: 400, error: "Priority must be low, medium, or high." };
    }
    patch.priority = prio;
  }
  if (body.assignedToId !== void 0 || body.assignedToName !== void 0) {
    const nextAssigneeId = String(body.assignedToId || "").trim().slice(0, 100);
    const nextAssigneeName = String(body.assignedToName || "").trim().slice(0, 100);
    if (!actor.isAdmin && nextAssigneeId !== actor.memberId) {
      return {
        ok: false,
        status: 403,
        error: "Only Admin can assign requests to other team members."
      };
    }
    patch.assignedToId = nextAssigneeId;
    patch.assignedToName = nextAssigneeName;
    patch.assignmentDateMs = nextAssigneeId ? Number(body.assignmentDateMs || Date.now()) : 0;
  }
  if (body.internalInstructions !== void 0) {
    if (!actor.isAdmin) {
      return { ok: false, status: 403, error: "Only Admin can edit internal instructions." };
    }
    patch.internalInstructions = String(body.internalInstructions || "").trim().slice(0, 3e3);
  }
  if (body.updateNote !== void 0) {
    patch.updateNote = String(body.updateNote || "").trim().slice(0, 1e3);
  }
  if (body.delayReason !== void 0) {
    patch.delayReason = String(body.delayReason || "").trim().slice(0, 300);
  }
  if (body.improvementNote !== void 0) {
    patch.improvementNote = String(body.improvementNote || "").trim().slice(0, 1e3);
  }
  if (body.tatLabel !== void 0) {
    patch.tatLabel = String(body.tatLabel || "").trim().slice(0, 60);
  }
  if (body.tatDeadlineMs !== void 0) {
    const dl = Number(body.tatDeadlineMs);
    if (Number.isFinite(dl) && dl > 0) patch.tatDeadlineMs = dl;
  }
  if (body.newCommentText !== void 0) {
    const commentText = String(body.newCommentText || "").trim().slice(0, 1500);
    if (commentText) {
      patch.newComment = {
        id: `cmt_${crypto.randomBytes(4).toString("hex")}`,
        authorName: actor.name.slice(0, 100),
        authorMemberId: actor.memberId.slice(0, 100),
        authorRole: actor.role,
        text: commentText,
        createdAtMs: Date.now()
      };
    }
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, status: 400, error: "No valid fields provided to update." };
  }
  return { ok: true, expectedLastUpdatedMs, patch };
}

// shared/firebasePublicRequests.ts
import crypto2 from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import {
  FieldValue,
  getFirestore,
  initializeFirestore,
  Timestamp
} from "firebase-admin/firestore";

// src/utils/publicFormDefaults.ts
var DEFAULT_TEAM_OPTIONS2 = [
  "Hoora - Operations",
  "Hoora - Marketing",
  "Hoora - Sales",
  "Hoora - Finance",
  "Hoora - Leadership",
  "Hoora - Tech",
  "Hoora - Product",
  "Other"
];
var DEFAULT_CATEGORY_OPTIONS2 = [
  "Dashboard / Reporting",
  "Data Access / Extraction",
  "Data Analysis / Calculations",
  "Data Tracking",
  "Collection / Database Changes",
  "New Data Collection / Pipeline",
  "Other"
];
var DEFAULT_USE_CASE_OPTIONS2 = [
  "Daily Operations Monitoring",
  "Revenue / Financial Tracking",
  "Conversion Funnel Monitoring",
  "Customer & User Behavior Analysis",
  "Marketing Performance Tracking",
  "Supply & Partner Performance",
  "Customer Experience & Feedback",
  "Executive & Leadership Reporting",
  "Investor Relations",
  "Product & Technology Analytics",
  "Data Management & Quality",
  "Other"
];
var DEFAULT_PUBLIC_FORM_FIELDS2 = [
  {
    id: "fld_name",
    label: "Name",
    type: "short_text",
    required: true,
    placeholder: "Your full name",
    order: 0,
    isDefault: true,
    sheetColumnHeader: "Name"
  },
  {
    id: "fld_email",
    label: "Email",
    type: "email",
    required: true,
    placeholder: "you@example.com",
    order: 1,
    isDefault: true,
    sheetColumnHeader: "Email"
  },
  {
    id: "fld_title",
    label: "Request Title",
    type: "short_text",
    required: true,
    placeholder: "Short summary of your request",
    order: 2,
    isDefault: true,
    sheetColumnHeader: "Request Title"
  },
  {
    id: "fld_team",
    label: "Requesting Team",
    type: "dropdown",
    required: true,
    options: [...DEFAULT_TEAM_OPTIONS2],
    placeholder: "Select your team",
    order: 3,
    isDefault: true,
    sheetColumnHeader: "Requesting Team"
  },
  {
    id: "fld_category",
    label: "Request Category",
    type: "dropdown",
    required: true,
    options: [...DEFAULT_CATEGORY_OPTIONS2],
    placeholder: "Select request category",
    order: 4,
    isDefault: true,
    sheetColumnHeader: "Request Category"
  },
  {
    id: "fld_use_case",
    label: "What is the primary use case?",
    type: "dropdown",
    required: true,
    options: [...DEFAULT_USE_CASE_OPTIONS2],
    placeholder: "Select primary use case",
    order: 5,
    isDefault: true,
    sheetColumnHeader: "What is the primary use case?"
  },
  {
    id: "fld_link",
    label: "Related Link (If Applicable)",
    type: "url",
    required: false,
    placeholder: "https://...",
    order: 6,
    isDefault: true,
    sheetColumnHeader: "Related Link (If Applicable)"
  },
  {
    id: "fld_description",
    label: "Requirement Description",
    type: "long_text",
    required: true,
    placeholder: "Describe metrics, filters, date range, expected output, or context",
    order: 7,
    isDefault: true,
    sheetColumnHeader: "Requirement Description"
  }
];

// shared/firebasePublicRequests.ts
var WORKSPACE_ID = "hoora-tech";
var RETENTION_DAYS = 365;
var RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1e3;
var COLLECTION_CONFIG = "publicFormConfig";
var CONFIG_DOC_ID = "published";
var COLLECTION_REQUESTS = "publicRequests";
var SUBCOLLECTION_COMMENTS = "comments";
var COLLECTION_IDEMPOTENCY = "publicRequestIdempotency";
var COLLECTION_RETENTION_LOGS = "retentionAuditLogs";
var COLLECTION_NOTIFICATIONS = "notifications";
var COLLECTION_AUDIT_LOGS = "taskAuditLogs";
var runtimeDefaults = {};
var cachedConfig = null;
var cachedDb = null;
var cachedDbKey = "";
function getServerEnv(name) {
  try {
    const netlifyGlobal = globalThis.Netlify;
    const fromNetlify = netlifyGlobal?.env?.get?.(name);
    if (typeof fromNetlify === "string" && fromNetlify.trim()) {
      return fromNetlify.trim();
    }
  } catch {
  }
  return String(process.env[name] || "").trim();
}
function normalizePrivateKey(raw) {
  let key = raw.trim();
  if (key.startsWith('"') && key.endsWith('"') || key.startsWith("'") && key.endsWith("'")) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, "\n").trim();
}
function loadServiceAccountFromEnv() {
  const rawJson = getServerEnv("FIREBASE_SERVICE_ACCOUNT_JSON");
  if (rawJson) {
    try {
      const jsonText = rawJson.trim().startsWith("{") ? rawJson.trim() : Buffer.from(rawJson.trim(), "base64").toString("utf8");
      const parsed = JSON.parse(jsonText);
      const clientEmail2 = String(parsed.client_email || parsed.clientEmail || "").trim();
      const privateKey = normalizePrivateKey(
        String(parsed.private_key || parsed.privateKey || "")
      );
      const projectId = String(parsed.project_id || parsed.projectId || "").trim();
      if (clientEmail2 && privateKey.includes("BEGIN PRIVATE KEY")) {
        return {
          projectId: projectId || void 0,
          clientEmail: clientEmail2,
          privateKey
        };
      }
    } catch {
    }
  }
  const clientEmail = getServerEnv("FIREBASE_CLIENT_EMAIL");
  const rawPrivateKey = getServerEnv("FIREBASE_PRIVATE_KEY");
  if (clientEmail && rawPrivateKey) {
    const privateKey = normalizePrivateKey(rawPrivateKey);
    if (privateKey.includes("BEGIN PRIVATE KEY")) {
      return {
        projectId: getServerEnv("FIREBASE_PROJECT_ID") || void 0,
        clientEmail,
        privateKey
      };
    }
  }
  return null;
}
function isServerlessNonGcpRuntime() {
  return Boolean(
    getServerEnv("NETLIFY") || getServerEnv("AWS_LAMBDA_FUNCTION_NAME") || getServerEnv("AWS_EXECUTION_ENV") || getServerEnv("VERCEL")
  );
}
function hasServerFirestoreCredentials() {
  if (loadServiceAccountFromEnv()) return true;
  if (getServerEnv("GOOGLE_APPLICATION_CREDENTIALS")) return true;
  if (isServerlessNonGcpRuntime()) return false;
  return true;
}
var MissingFirestoreCredentialsError = class extends Error {
  constructor(message) {
    super(
      message || "Server Firebase credentials are not configured. On Netlify, add FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON) for a service account with roles/datastore.user, or host the backend on Google Cloud Run."
    );
    this.name = "MissingFirestoreCredentialsError";
  }
};
function loadFirebaseAppletConfig() {
  if (cachedConfig) return cachedConfig;
  const envProjectId = getServerEnv("FIREBASE_PROJECT_ID") || getServerEnv("GCLOUD_PROJECT") || getServerEnv("GOOGLE_CLOUD_PROJECT");
  const envDatabaseId = getServerEnv("FIRESTORE_DATABASE_ID");
  let fileConfig = {};
  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json"),
    path.resolve(process.cwd(), "..", "firebase-applet-config.json")
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        fileConfig = JSON.parse(fs.readFileSync(candidate, "utf8"));
        break;
      }
    } catch {
    }
  }
  cachedConfig = {
    projectId: (fileConfig.projectId || runtimeDefaults.projectId || envProjectId || "").trim(),
    firestoreDatabaseId: (fileConfig.firestoreDatabaseId || runtimeDefaults.firestoreDatabaseId || envDatabaseId || "").trim()
  };
  return cachedConfig;
}
function getAdminFirestore() {
  if (!hasServerFirestoreCredentials()) {
    throw new MissingFirestoreCredentialsError();
  }
  const serviceAccount = loadServiceAccountFromEnv();
  const cfg = loadFirebaseAppletConfig();
  const projectId = (cfg.projectId || serviceAccount?.projectId || "").trim();
  const dbId = (cfg.firestoreDatabaseId || "").trim();
  const key = `${projectId}::${dbId || "(default)"}`;
  if (cachedDb && cachedDbKey === key) {
    return cachedDb;
  }
  const app = getApps().length ? getApp() : initializeApp({
    ...serviceAccount ? { credential: cert(serviceAccount) } : {},
    ...projectId ? { projectId } : {}
  });
  let db;
  try {
    db = dbId && dbId !== "(default)" ? initializeFirestore(app, { preferRest: true }, dbId) : initializeFirestore(app, { preferRest: true });
  } catch {
    db = dbId && dbId !== "(default)" ? getFirestore(app, dbId) : getFirestore(app);
  }
  cachedDb = db;
  cachedDbKey = key;
  return db;
}
function hashIdempotencyKey(rawKey) {
  return crypto2.createHash("sha256").update(rawKey.trim()).digest("hex").slice(0, 64);
}
function makeDefaultConfig() {
  return {
    version: 1,
    updatedAtMs: Date.now(),
    updatedByName: "System Default",
    fields: DEFAULT_PUBLIC_FORM_FIELDS2.map((f) => ({
      ...f,
      options: f.options ? [...f.options] : void 0
    })),
    archivedFields: []
  };
}
function isPermissionError(err) {
  if (err instanceof MissingFirestoreCredentialsError) return true;
  const msg = err instanceof Error ? err.message : String(err || "");
  return msg.includes("PERMISSION_DENIED") || msg.includes("Missing or insufficient permissions") || msg.includes("7 PERMISSION_DENIED") || msg.includes("Could not load the default credentials") || msg.includes("Unable to detect a Project Id");
}
function formatFirestoreBackendError(err) {
  if (err instanceof MissingFirestoreCredentialsError) {
    return {
      status: 503,
      iamRequired: true,
      error: err.message
    };
  }
  if (isPermissionError(err)) {
    return {
      status: 503,
      iamRequired: true,
      error: "Backend Firebase access requires granting Cloud Datastore User (roles/datastore.user) to the server service account on your Firebase project."
    };
  }
  return {
    status: 502,
    iamRequired: false,
    error: err instanceof Error ? err.message : "Unable to reach Firebase Firestore."
  };
}
function stripUndefined(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0) out[k] = v;
  }
  return out;
}
async function getFirestoreFormConfig() {
  const db = getAdminFirestore();
  const snap = await db.collection(COLLECTION_CONFIG).doc(CONFIG_DOC_ID).get();
  if (!snap.exists) return null;
  const data = snap.data();
  if (!data || !Array.isArray(data.fields) || data.fields.length === 0) return null;
  return {
    version: Number(data.version || 1),
    updatedAtMs: Number(data.updatedAtMs || Date.now()),
    updatedByName: String(data.updatedByName || "Admin"),
    fields: data.fields.map((f, idx) => ({
      id: String(f.id),
      label: String(f.label),
      type: f.type,
      required: Boolean(f.required),
      options: Array.isArray(f.options) ? f.options.map((o) => String(o)) : void 0,
      placeholder: f.placeholder ? String(f.placeholder) : void 0,
      order: typeof f.order === "number" ? f.order : idx,
      isDefault: Boolean(f.isDefault),
      sheetColumnHeader: f.sheetColumnHeader ? String(f.sheetColumnHeader) : void 0
    })),
    archivedFields: Array.isArray(data.archivedFields) ? data.archivedFields : []
  };
}
async function resolveFirestoreFormConfig() {
  if (!hasServerFirestoreCredentials()) {
    return makeDefaultConfig();
  }
  try {
    const existing = await getFirestoreFormConfig();
    if (existing) return existing;
  } catch (err) {
    console.error(
      "[resolveFirestoreFormConfig] Falling back to default form config:",
      err instanceof Error ? err.message : String(err || "unknown error")
    );
  }
  return makeDefaultConfig();
}
async function saveFirestoreFormConfig(config) {
  const db = getAdminFirestore();
  const sanitizedFields = config.fields.map(
    (f, idx) => stripUndefined({
      id: f.id,
      label: f.label,
      type: f.type,
      required: f.required,
      options: f.options,
      placeholder: f.placeholder,
      order: idx,
      isDefault: Boolean(f.isDefault)
    })
  );
  const sanitizedArchived = (config.archivedFields || []).slice(0, 100).map(
    (f) => stripUndefined({
      id: f.id,
      label: f.label,
      type: f.type,
      required: Boolean(f.required),
      options: f.options,
      placeholder: f.placeholder,
      order: Number(f.order || 0),
      isDefault: Boolean(f.isDefault),
      removedAtMs: Number(f.removedAtMs || Date.now())
    })
  );
  await db.collection(COLLECTION_CONFIG).doc(CONFIG_DOC_ID).set({
    workspaceId: WORKSPACE_ID,
    version: Number(config.version || 1),
    updatedAtMs: Number(config.updatedAtMs || Date.now()),
    updatedByName: String(config.updatedByName || "Admin").slice(0, 100),
    fields: sanitizedFields,
    archivedFields: sanitizedArchived,
    updatedAt: FieldValue.serverTimestamp()
  });
}
async function submitPublicRequestToFirestore(payload) {
  const db = getAdminFirestore();
  const requestId = payload.requestId;
  const submittedAtMs = Number(payload.submittedAtMs || Date.now());
  const submittedAt = Timestamp.fromMillis(submittedAtMs);
  const retentionDeleteAt = Timestamp.fromMillis(submittedAtMs + RETENTION_MS);
  const reqRef = db.collection(COLLECTION_REQUESTS).doc(requestId);
  const idemHash = payload.idempotencyKey ? hashIdempotencyKey(payload.idempotencyKey) : "";
  const idemRef = idemHash ? db.collection(COLLECTION_IDEMPOTENCY).doc(idemHash) : null;
  return db.runTransaction(async (tx) => {
    if (idemRef) {
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists) {
        const existingData = idemSnap.data() || {};
        return {
          ok: true,
          deduplicated: true,
          requestId: String(existingData.requestId || requestId),
          submittedAtMs: Number(existingData.submittedAtMs || submittedAtMs)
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
        submittedAtMs: Number(existingData.submittedAtMs || submittedAtMs)
      };
    }
    const cleanValues = {};
    for (const [k, v] of Object.entries(payload.values || {})) {
      if (/^[a-zA-Z0-9_-]{1,64}$/.test(k)) {
        cleanValues[k] = String(v ?? "").slice(0, 4e3);
      }
    }
    const cleanLabels = {};
    for (const [k, v] of Object.entries(payload.fieldLabels || {})) {
      if (/^[a-zA-Z0-9_-]{1,64}$/.test(k)) {
        cleanLabels[k] = String(v ?? "").slice(0, 120);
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
      name: String(payload.name || "").slice(0, 120),
      email: String(payload.email || "").slice(0, 200),
      title: String(payload.title || "").slice(0, 200),
      requestingTeam: String(payload.requestingTeam || "").slice(0, 120),
      requestCategory: String(payload.requestCategory || "").slice(0, 120),
      primaryUseCase: String(payload.primaryUseCase || "").slice(0, 2e3),
      relatedLink: String(payload.relatedLink || "").slice(0, 500),
      description: String(payload.description || "").slice(0, 4e3),
      source: "Public Request Form",
      status: "new_unassigned",
      priority: "medium",
      assignedToId: "",
      assignedToName: "",
      assignmentDateMs: 0,
      lastUpdatedMs: submittedAtMs,
      internalInstructions: "",
      updateNote: "",
      delayReason: "",
      improvementNote: "",
      completedAtMs: 0,
      tatLabel: "1 Day",
      tatDeadlineMs: submittedAtMs + 24 * 36e5,
      commentCount: 0,
      updatedAt: FieldValue.serverTimestamp()
    });
    if (idemRef) {
      tx.set(idemRef, {
        workspaceId: WORKSPACE_ID,
        requestId,
        submittedAtMs,
        retentionDeleteAt,
        createdAt: FieldValue.serverTimestamp()
      });
    }
    return {
      ok: true,
      deduplicated: false,
      requestId,
      submittedAtMs
    };
  });
}
async function listPublicRequestsFromFirestore() {
  const db = getAdminFirestore();
  const cutoffMs = Date.now() - RETENTION_MS;
  const snap = await db.collection(COLLECTION_REQUESTS).where("workspaceId", "==", WORKSPACE_ID).where("submittedAtMs", ">=", cutoffMs).orderBy("submittedAtMs", "desc").limit(500).get();
  const records = [];
  for (const docSnap of snap.docs) {
    const data = docSnap.data() || {};
    const commentCount = Number(data.commentCount || 0);
    let comments = [];
    if (commentCount > 0) {
      const commentSnap = await docSnap.ref.collection(SUBCOLLECTION_COMMENTS).orderBy("createdAtMs", "asc").limit(200).get();
      comments = commentSnap.docs.map((c) => {
        const cd = c.data() || {};
        return {
          id: String(cd.id || c.id),
          authorName: String(cd.authorName || "Member"),
          authorMemberId: String(cd.authorMemberId || ""),
          authorRole: cd.authorRole || "resource",
          text: String(cd.text || ""),
          createdAtMs: Number(cd.createdAtMs || 0)
        };
      });
    }
    const submittedAtMs = Number(data.submittedAtMs || 0);
    records.push({
      requestId: String(data.requestId || docSnap.id),
      submittedAtMs,
      values: data.values && typeof data.values === "object" ? data.values : {},
      fieldLabels: data.fieldLabels && typeof data.fieldLabels === "object" ? data.fieldLabels : {},
      name: String(data.name || ""),
      email: String(data.email || ""),
      title: String(data.title || ""),
      requestingTeam: String(data.requestingTeam || ""),
      requestCategory: String(data.requestCategory || ""),
      primaryUseCase: String(data.primaryUseCase || ""),
      relatedLink: String(data.relatedLink || ""),
      description: String(data.description || ""),
      source: "Public Request Form",
      status: data.status || "new_unassigned",
      priority: data.priority || "medium",
      assignedToId: String(data.assignedToId || ""),
      assignedToName: String(data.assignedToName || ""),
      assignmentDateMs: Number(data.assignmentDateMs || 0),
      lastUpdatedMs: Number(data.lastUpdatedMs || submittedAtMs),
      internalInstructions: String(data.internalInstructions || ""),
      internalComments: comments,
      updateNote: String(data.updateNote || ""),
      delayReason: String(data.delayReason || ""),
      improvementNote: String(data.improvementNote || ""),
      completedAtMs: Number(data.completedAtMs || 0),
      tatLabel: String(data.tatLabel || "1 Day"),
      tatDeadlineMs: Number(data.tatDeadlineMs || submittedAtMs + 24 * 36e5)
    });
  }
  return records;
}
async function patchPublicRequestInFirestore(requestId, expectedLastUpdatedMs, patch) {
  const db = getAdminFirestore();
  const reqRef = db.collection(COLLECTION_REQUESTS).doc(requestId);
  const nowMs = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) {
      return {
        ok: false,
        status: 404,
        error: "Request ID not found in Firebase."
      };
    }
    const existing = snap.data() || {};
    const currentUpdatedMs = Number(existing.lastUpdatedMs || 0);
    if (expectedLastUpdatedMs > 0 && currentUpdatedMs > expectedLastUpdatedMs) {
      return {
        ok: false,
        status: 409,
        conflict: true,
        error: "A newer update already exists in Firebase. Please refresh and try again."
      };
    }
    const updates = {
      lastUpdatedMs: nowMs,
      updatedAt: FieldValue.serverTimestamp()
    };
    const allowedKeys = [
      "status",
      "priority",
      "assignedToId",
      "assignedToName",
      "assignmentDateMs",
      "internalInstructions",
      "updateNote",
      "delayReason",
      "improvementNote",
      "completedAtMs",
      "tatLabel",
      "tatDeadlineMs"
    ];
    for (const k of allowedKeys) {
      if (patch[k] !== void 0) {
        updates[k] = patch[k];
      }
    }
    const newComment = patch.newComment;
    if (newComment && typeof newComment === "object" && newComment.text) {
      const commentId = newComment.id && /^[a-zA-Z0-9_-]{1,128}$/.test(newComment.id) ? newComment.id : `cmt_${nowMs}_${crypto2.randomBytes(4).toString("hex")}`;
      const commentRef = reqRef.collection(SUBCOLLECTION_COMMENTS).doc(commentId);
      const retentionDeleteAt = existing.retentionDeleteAt instanceof Timestamp ? existing.retentionDeleteAt : Timestamp.fromMillis(Number(existing.submittedAtMs || nowMs) + RETENTION_MS);
      tx.set(commentRef, {
        workspaceId: WORKSPACE_ID,
        requestId,
        id: commentId,
        authorMemberId: String(newComment.authorMemberId || "").slice(0, 128),
        authorName: String(newComment.authorName || "Member").slice(0, 100),
        authorRole: String(newComment.authorRole || "resource").slice(0, 32),
        text: String(newComment.text).slice(0, 2e3),
        createdAtMs: Number(newComment.createdAtMs || nowMs),
        createdAt: FieldValue.serverTimestamp(),
        retentionDeleteAt
      });
      updates.commentCount = FieldValue.increment(1);
    }
    tx.update(reqRef, updates);
    return { ok: true, requestId, lastUpdatedMs: nowMs };
  });
}
async function deletePublicRequestFromFirestore(requestId) {
  const db = getAdminFirestore();
  const reqRef = db.collection(COLLECTION_REQUESTS).doc(requestId);
  const reqSnap = await reqRef.get();
  if (!reqSnap.exists) {
    return {
      ok: false,
      status: 404,
      error: "Request ID not found in Firebase."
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
  const idemSnap = await db.collection(COLLECTION_IDEMPOTENCY).where("requestId", "==", reqId).get();
  if (!idemSnap.empty) {
    deletedIdempotencyKeys = await deleteDocRefsInBatches(
      db,
      idemSnap.docs.map((d) => d.ref)
    );
  }
  const notifSnap = await db.collection(COLLECTION_NOTIFICATIONS).where("workspaceId", "==", WORKSPACE_ID).where("taskId", "==", reqId).get();
  if (!notifSnap.empty) {
    deletedNotifications = await deleteDocRefsInBatches(
      db,
      notifSnap.docs.map((d) => d.ref)
    );
  }
  const auditSnap = await db.collection(COLLECTION_AUDIT_LOGS).where("workspaceId", "==", WORKSPACE_ID).where("taskId", "==", reqId).get();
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
    deletedAuditLogs
  };
}
async function deleteDocRefsInBatches(db, refs) {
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
async function runPublicRequestRetentionCleanup(triggeredBy) {
  const startedAtMs = Date.now();
  const cutoffMs = startedAtMs - RETENTION_MS;
  const runId = `ret_${startedAtMs}_${crypto2.randomBytes(3).toString("hex")}`;
  const db = getAdminFirestore();
  let deletedRequests = 0;
  let deletedComments = 0;
  let deletedIdempotencyKeys = 0;
  let deletedNotifications = 0;
  let deletedAuditLogs = 0;
  let deletedRetentionLogs = 0;
  try {
    while (true) {
      const expiredSnap = await db.collection(COLLECTION_REQUESTS).where("workspaceId", "==", WORKSPACE_ID).where("submittedAtMs", "<", cutoffMs).orderBy("submittedAtMs", "asc").limit(50).get();
      if (expiredSnap.empty) break;
      const refsToDelete = [];
      let foundEligible = 0;
      for (const reqDoc of expiredSnap.docs) {
        const data = reqDoc.data() || {};
        const subMs = typeof data.submittedAtMs === "number" ? data.submittedAtMs : NaN;
        const subTsMs = data.submittedAt instanceof Timestamp ? data.submittedAt.toMillis() : subMs;
        if (!Number.isFinite(subMs) || subMs >= cutoffMs || subTsMs >= cutoffMs) {
          continue;
        }
        foundEligible += 1;
        const reqId = String(data.requestId || reqDoc.id);
        const commentsSnap = await reqDoc.ref.collection(SUBCOLLECTION_COMMENTS).get();
        if (!commentsSnap.empty) {
          deletedComments += await deleteDocRefsInBatches(
            db,
            commentsSnap.docs.map((d) => d.ref)
          );
        }
        const idemSnap = await db.collection(COLLECTION_IDEMPOTENCY).where("requestId", "==", reqId).get();
        if (!idemSnap.empty) {
          deletedIdempotencyKeys += await deleteDocRefsInBatches(
            db,
            idemSnap.docs.map((d) => d.ref)
          );
        }
        const notifSnap = await db.collection(COLLECTION_NOTIFICATIONS).where("workspaceId", "==", WORKSPACE_ID).where("taskId", "==", reqId).get();
        if (!notifSnap.empty) {
          deletedNotifications += await deleteDocRefsInBatches(
            db,
            notifSnap.docs.map((d) => d.ref)
          );
        }
        const auditSnap = await db.collection(COLLECTION_AUDIT_LOGS).where("workspaceId", "==", WORKSPACE_ID).where("taskId", "==", reqId).get();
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
    const staleIdemSnap = await db.collection(COLLECTION_IDEMPOTENCY).where("workspaceId", "==", WORKSPACE_ID).where("submittedAtMs", "<", cutoffMs).limit(200).get();
    if (!staleIdemSnap.empty) {
      deletedIdempotencyKeys += await deleteDocRefsInBatches(
        db,
        staleIdemSnap.docs.map((d) => d.ref)
      );
    }
    const staleLogsSnap = await db.collection(COLLECTION_RETENTION_LOGS).where("workspaceId", "==", WORKSPACE_ID).where("runAtMs", "<", cutoffMs).limit(200).get();
    if (!staleLogsSnap.empty) {
      deletedRetentionLogs += await deleteDocRefsInBatches(
        db,
        staleLogsSnap.docs.map((d) => d.ref)
      );
    }
    const summary = {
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
      status: "completed",
      durationMs: Date.now() - startedAtMs
    };
    await db.collection(COLLECTION_RETENTION_LOGS).doc(runId).set({
      workspaceId: WORKSPACE_ID,
      ...summary,
      runAt: FieldValue.serverTimestamp(),
      retentionDeleteAt: Timestamp.fromMillis(startedAtMs + RETENTION_MS)
    });
    return summary;
  } catch (err) {
    const summary = {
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
      status: "failed",
      durationMs: Date.now() - startedAtMs,
      errorMessage: err instanceof Error ? err.message : "Retention cleanup failed."
    };
    try {
      await db.collection(COLLECTION_RETENTION_LOGS).doc(runId).set({
        workspaceId: WORKSPACE_ID,
        ...summary,
        runAt: FieldValue.serverTimestamp(),
        retentionDeleteAt: Timestamp.fromMillis(startedAtMs + RETENTION_MS)
      });
    } catch {
    }
    throw err;
  }
}
async function getRetentionStatusFromFirestore() {
  const db = getAdminFirestore();
  const cutoffMs = Date.now() - RETENTION_MS;
  const [countSnap, oldestSnap, lastRunSnap] = await Promise.all([
    db.collection(COLLECTION_REQUESTS).where("workspaceId", "==", WORKSPACE_ID).where("submittedAtMs", ">=", cutoffMs).count().get(),
    db.collection(COLLECTION_REQUESTS).where("workspaceId", "==", WORKSPACE_ID).orderBy("submittedAtMs", "asc").limit(1).get(),
    db.collection(COLLECTION_RETENTION_LOGS).where("workspaceId", "==", WORKSPACE_ID).orderBy("runAtMs", "desc").limit(1).get()
  ]);
  const oldestDoc = oldestSnap.docs[0]?.data();
  const lastRunDoc = lastRunSnap.docs[0]?.data();
  return {
    retentionDays: RETENTION_DAYS,
    cutoffMs,
    activeCount: Number(countSnap.data().count || 0),
    oldestSubmittedAtMs: oldestDoc && typeof oldestDoc.submittedAtMs === "number" ? oldestDoc.submittedAtMs : null,
    lastRun: lastRunDoc ? {
      runId: String(lastRunDoc.runId || lastRunSnap.docs[0].id),
      runAtMs: Number(lastRunDoc.runAtMs || 0),
      triggeredBy: lastRunDoc.triggeredBy === "cloud_function_schedule" ? "cloud_function_schedule" : "server_schedule",
      retentionDays: Number(lastRunDoc.retentionDays || RETENTION_DAYS),
      cutoffMs: Number(lastRunDoc.cutoffMs || cutoffMs),
      deletedRequests: Number(lastRunDoc.deletedRequests || 0),
      deletedComments: Number(lastRunDoc.deletedComments || 0),
      deletedIdempotencyKeys: Number(lastRunDoc.deletedIdempotencyKeys || 0),
      deletedNotifications: Number(lastRunDoc.deletedNotifications || 0),
      deletedAuditLogs: Number(lastRunDoc.deletedAuditLogs || 0),
      deletedRetentionLogs: Number(lastRunDoc.deletedRetentionLogs || 0),
      status: lastRunDoc.status === "failed" ? "failed" : "completed",
      durationMs: Number(lastRunDoc.durationMs || 0),
      errorMessage: lastRunDoc.errorMessage ? String(lastRunDoc.errorMessage) : void 0
    } : null
  };
}

// server.ts
var ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } }
});
var ALLOWED_AUDIO_MIME_TYPES = /* @__PURE__ */ new Set([
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/aac",
  "audio/flac",
  "audio/m4a",
  "audio/x-m4a"
]);
var VOICE_TO_ENGLISH_INSTRUCTION = "Listen carefully to the audio clip. Regardless of which language the speaker uses (including Hindi, Marathi, Hinglish, regional languages, or any other language), transcribe and translate their speech into clear, natural, properly punctuated English text only. Output ONLY the English text \u2014 no quotes, no labels, no commentary, no original-language text. If the audio contains only silence or no intelligible speech, output nothing.";
function normalizeAudioMimeType(raw) {
  const clean = String(raw || "").split(";")[0].trim().toLowerCase();
  if (clean === "audio/m4a" || clean === "audio/x-m4a") return "audio/mp4";
  if (clean === "audio/x-wav") return "audio/wav";
  if (clean === "audio/mp3") return "audio/mpeg";
  return ALLOWED_AUDIO_MIME_TYPES.has(clean) ? clean : "";
}
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
var IS_PRODUCTION = process.env.NODE_ENV === "production";
var WEBHOOK_QUEUE_PATH = path2.resolve(__dirname, ".webhook-queue.json");
var PUBLIC_FORM_CONFIG_PATH = path2.resolve(__dirname, ".public-form-config.json");
var MS_FORMS_OFFICIAL_URL = "https://forms.cloud.microsoft/r/0qZeAgMqej";
function loadFirebaseConfig() {
  try {
    const configPath = path2.resolve(__dirname, "firebase-applet-config.json");
    const raw = fs2.readFileSync(configPath, "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
var FIREBASE_CONFIG = loadFirebaseConfig();
var FIREBASE_WEB_API_KEY = FIREBASE_CONFIG.apiKey?.trim() || "";
var FIREBASE_PROJECT_ID = FIREBASE_CONFIG.projectId?.trim() || "";
var FIRESTORE_DATABASE_ID = FIREBASE_CONFIG.firestoreDatabaseId?.trim() || "(default)";
function getAdminEmailAllowlist() {
  const configured = (process.env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const defaults = ["irshad.hoora@gmail.com", "md.irshad@hoora.me"];
  return /* @__PURE__ */ new Set([...defaults, ...configured]);
}
async function verifyFirebaseBearerToken(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token || !FIREBASE_WEB_API_KEY) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_WEB_API_KEY
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token })
      }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const u = data.users?.[0];
    if (!u?.localId || !u?.email || !u.emailVerified) return null;
    return {
      uid: u.localId,
      email: u.email.toLowerCase(),
      emailVerified: Boolean(u.emailVerified),
      idToken: token
    };
  } catch {
    return null;
  }
}
async function verifyAdminCaller(req) {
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
      headers: { Authorization: `Bearer ${user.idToken}` }
    });
    if (!resp.ok) return null;
    const docData = await resp.json();
    if (docData.fields?.role?.stringValue === "admin") {
      return user;
    }
    return null;
  } catch {
    return null;
  }
}
async function verifyWorkspaceMember(req) {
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
        headers: { Authorization: `Bearer ${user.idToken}` }
      });
      if (resp.ok) {
        const docData = await resp.json();
        const role = String(docData.fields?.role?.stringValue || "resource").toLowerCase();
        const isAdmin = allowlistedAdmin || role === "admin";
        return {
          ...user,
          memberId: String(docData.fields?.memberId?.stringValue || (isAdmin ? "mem_irshad" : "")),
          displayName: String(docData.fields?.displayName?.stringValue || user.email.split("@")[0]),
          role: isAdmin ? "admin" : role,
          isAdmin,
          isReadOnly: role === "manager" || role === "director"
        };
      }
    } catch {
    }
  }
  if (allowlistedAdmin) {
    return {
      ...user,
      memberId: "mem_irshad",
      displayName: "Irshad",
      role: "admin",
      isAdmin: true,
      isReadOnly: false
    };
  }
  return null;
}
function getClientIp(req) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || req.socket.remoteAddress || "unknown";
}
function verifyWebhookSecret(req, expectedSecret) {
  if (!expectedSecret) return false;
  const headerSecret = String(req.headers["x-webhook-secret"] || "").trim();
  const authHeader = String(req.headers.authorization || "").trim();
  const bearerSecret = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const provided = headerSecret || bearerSecret;
  if (!provided) return false;
  const expectedDigest = crypto3.createHash("sha256").update(expectedSecret).digest();
  const providedDigest = crypto3.createHash("sha256").update(provided).digest();
  return crypto3.timingSafeEqual(expectedDigest, providedDigest);
}
function sanitizeHttpUrl(raw, fallback = "") {
  const str = String(raw || "").trim();
  if (!str) return fallback;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString().slice(0, 500);
    }
  } catch {
  }
  return fallback;
}
function normalizePriorityValue(raw) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "high" || val === "urgent" || val === "critical" || val === "blocker" || val === "p0" || val === "p1") {
    return "high";
  }
  if (val === "low" || val === "p3") return "low";
  return "medium";
}
function normalizeTaskTypeValue(raw) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "daily" || val.includes("recurr") || val.includes("mis") || val.includes("schedul")) {
    return "daily";
  }
  if (val === "bigger" || val.includes("project") || val.includes("epic") || val.includes("dashboard")) {
    return "bigger";
  }
  return "regular";
}
function loadWebhookQueueState() {
  try {
    if (fs2.existsSync(WEBHOOK_QUEUE_PATH)) {
      const parsed = JSON.parse(
        fs2.readFileSync(WEBHOOK_QUEUE_PATH, "utf8")
      );
      return {
        pending: Array.isArray(parsed.pending) ? parsed.pending.slice(-200) : [],
        recentProcessedIds: Array.isArray(parsed.recentProcessedIds) ? parsed.recentProcessedIds.slice(-500) : [],
        lastWebhookAtMs: Number(parsed.lastWebhookAtMs || 0),
        lastWebhookStatus: parsed.lastWebhookStatus || "idle",
        lastWebhookError: String(parsed.lastWebhookError || "")
      };
    }
  } catch {
  }
  return {
    pending: [],
    recentProcessedIds: [],
    lastWebhookAtMs: 0,
    lastWebhookStatus: "idle",
    lastWebhookError: ""
  };
}
var queueState = loadWebhookQueueState();
function persistWebhookQueueState() {
  try {
    fs2.writeFileSync(
      WEBHOOK_QUEUE_PATH,
      JSON.stringify(
        {
          ...queueState,
          pending: queueState.pending.slice(-200),
          recentProcessedIds: queueState.recentProcessedIds.slice(-500)
        },
        null,
        2
      ),
      "utf8"
    );
  } catch (err) {
    console.warn("Unable to persist webhook queue state:", err);
  }
}
function formatMsFormsSummary(body, meta) {
  const lines = [
    `Source: Analytics & Data Request Form \u2013 Hoora (Microsoft Forms)`,
    `Reference ID: ${meta.externalTicketId}`,
    `Submitted By: ${meta.requesterName}`,
    `Requesting Team: ${meta.requesterTeam}`,
    `Priority: ${meta.priority}`,
    `Submitted On: ${new Date(meta.submittedAtMs).toISOString()}`
  ];
  const answers = body.answers;
  if (Array.isArray(answers)) {
    answers.forEach((item, idx) => {
      if (item && typeof item === "object") {
        const rec = item;
        const q = String(rec.question || rec.label || `Question ${idx + 1}`).trim();
        const a = String(rec.answer || rec.value || "").trim();
        if (q && a) lines.push(`${q}: ${a}`);
      }
    });
  } else if (answers && typeof answers === "object") {
    Object.entries(answers).forEach(([k, v]) => {
      const val = String(v ?? "").trim();
      if (val) lines.push(`${k}: ${val}`);
    });
  }
  const ignoredKeys = /* @__PURE__ */ new Set(["answers", "responses", "secret"]);
  Object.entries(body).forEach(([k, v]) => {
    if (ignoredKeys.has(k) || v === null || v === void 0) return;
    if (typeof v === "object") return;
    const val = String(v).trim();
    if (!val) return;
    if (!lines.some((l) => l.toLowerCase().startsWith(`${k.toLowerCase()}:`))) {
      lines.push(`${k}: ${val}`);
    }
  });
  return lines.join("\n").slice(0, 4e3);
}
function normalizeHeaderKey(key) {
  return key.toLowerCase().replace(/[^a-z0-9]+/g, "");
}
function pickFormField(body, aliases) {
  const normalizedAliases = aliases.map(normalizeHeaderKey);
  const topEntries = Object.entries(body);
  for (const alias of normalizedAliases) {
    for (const [k, v] of topEntries) {
      if (v != null && typeof v !== "object" && normalizeHeaderKey(k) === alias) {
        const s = String(v).trim();
        if (s) return s;
      }
    }
  }
  const answers = body.answers;
  if (Array.isArray(answers)) {
    for (const alias of normalizedAliases) {
      for (const entry of answers) {
        if (entry && typeof entry === "object") {
          const rec = entry;
          const q = normalizeHeaderKey(String(rec.question || rec.label || ""));
          const a = String(rec.answer || rec.value || "").trim();
          if (q && a && (q === alias || q.includes(alias))) return a;
        }
      }
    }
  } else if (answers && typeof answers === "object") {
    const ansEntries = Object.entries(answers);
    for (const alias of normalizedAliases) {
      for (const [k, v] of ansEntries) {
        const nk = normalizeHeaderKey(k);
        if (v != null && typeof v !== "object" && (nk === alias || nk.includes(alias))) {
          const s = String(v).trim();
          if (s) return s;
        }
      }
    }
  }
  return "";
}
function normalizeServerMsFormsPayload(rawBody) {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, error: "Payload must be a JSON object." };
  }
  const body = rawBody;
  const rawResponseId = pickFormField(body, [
    "responseId",
    "submissionId",
    "ticketId",
    "id"
  ]);
  let title = pickFormField(body, [
    "title",
    "requestTitle",
    "taskTitle",
    "subject",
    "summary",
    "requestName",
    "taskName",
    "request",
    "topic",
    "requirement",
    "purpose",
    "whatDoYouNeed"
  ]);
  if (!title && Array.isArray(body.answers)) {
    for (const entry of body.answers) {
      if (entry && typeof entry === "object") {
        const rec = entry;
        const ans = String(rec.answer || rec.value || "").trim();
        if (ans) {
          title = ans;
          break;
        }
      }
    }
  } else if (!title && body.answers && typeof body.answers === "object") {
    for (const val of Object.values(body.answers)) {
      const str = String(val ?? "").trim();
      if (str) {
        title = str;
        break;
      }
    }
  }
  if (!title) {
    const skipKeys = /* @__PURE__ */ new Set([
      "responseid",
      "submissionid",
      "ticketid",
      "id",
      "submittedat",
      "submitdate",
      "createdat",
      "timestamp",
      "responderemail",
      "requestername",
      "respondername",
      "submittedby",
      "priority",
      "urgency",
      "secret",
      "formurl",
      "responseurl",
      "url"
    ]);
    for (const [k, v] of Object.entries(body)) {
      if (skipKeys.has(k.toLowerCase()) || typeof v === "object" || v == null) {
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
      error: "Microsoft Forms payload must include a non-empty title / requestTitle."
    };
  }
  const submittedRaw = pickFormField(body, [
    "submittedAt",
    "submitDate",
    "submissionTime",
    "createdAt",
    "timestamp"
  ]);
  const parsedSubmitted = submittedRaw ? Date.parse(submittedRaw) : NaN;
  const submittedAtMs = !Number.isNaN(parsedSubmitted) && parsedSubmitted > 0 ? parsedSubmitted : Date.now();
  const requesterName = (pickFormField(body, [
    "requesterName",
    "responderName",
    "submittedBy",
    "requestedBy",
    "yourName",
    "fullName",
    "employeeName",
    "name",
    "responder",
    "responderEmail",
    "email"
  ]) || "Microsoft Forms Respondent").slice(0, 100);
  const fallbackHash = crypto3.createHash("sha1").update(`${title}|${requesterName}|${submittedRaw}`).digest("hex").slice(0, 10).toUpperCase();
  const cleanId = rawResponseId ? rawResponseId.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") : fallbackHash;
  const externalTicketId = (cleanId.toUpperCase().startsWith("MSF-") ? cleanId : `MSF-${cleanId}`).slice(0, 128);
  const requesterTeam = (pickFormField(body, [
    "requestingTeam",
    "requesterTeam",
    "team",
    "department",
    "vertical",
    "function",
    "businessUnit"
  ]) || "Hoora Team").slice(0, 100);
  const priority = normalizePriorityValue(
    pickFormField(body, ["priority", "urgency", "priorityLevel", "impact"])
  );
  const taskType = normalizeTaskTypeValue(
    pickFormField(body, [
      "taskType",
      "category",
      "requestType",
      "typeOfRequest",
      "workType"
    ])
  );
  const slaHours = Number(
    pickFormField(body, ["tatHours", "slaHours", "hours"]) || NaN
  );
  const deadlineRaw = pickFormField(body, [
    "deadline",
    "dueDate",
    "expectedDate",
    "targetDate",
    "requiredBy",
    "tat"
  ]);
  const parsedDeadline = deadlineRaw ? Date.parse(deadlineRaw) : NaN;
  const tatDeadlineMs = !Number.isNaN(parsedDeadline) && parsedDeadline > submittedAtMs ? parsedDeadline : !Number.isNaN(slaHours) && slaHours > 0 ? submittedAtMs + slaHours * 36e5 : submittedAtMs + (priority === "high" ? 4 : 24) * 36e5;
  const tatLabel = !Number.isNaN(slaHours) && slaHours > 0 ? slaHours >= 24 ? `${Math.round(slaHours / 24)} Day(s)` : `${slaHours} Hours` : priority === "high" ? "4 Hours" : "1 Day";
  const description = pickFormField(body, [
    "description",
    "details",
    "requestDetails",
    "requirementDetails",
    "instructions",
    "scope",
    "problemStatement",
    "context",
    "notes",
    "comments"
  ]).slice(0, 1e3);
  const externalUrl = sanitizeHttpUrl(
    pickFormField(body, ["responseUrl", "formUrl", "url"]),
    MS_FORMS_OFFICIAL_URL
  );
  return {
    ok: true,
    item: {
      sourceSystem: "microsoft_forms",
      externalTicketId,
      title: title.slice(0, 200),
      description,
      requesterName: requesterName || "Microsoft Forms Respondent",
      requesterTeam: requesterTeam || "Hoora Team",
      priority,
      taskType,
      tatLabel: tatLabel.slice(0, 60),
      tatDeadlineMs,
      submittedAtMs,
      externalUrl,
      submittedResponseSummary: formatMsFormsSummary(body, {
        externalTicketId,
        requesterName: requesterName || "Microsoft Forms Respondent",
        requesterTeam: requesterTeam || "Hoora Team",
        priority,
        submittedAtMs
      }),
      rawPayloadSnapshot: JSON.stringify(body).slice(0, 4e3),
      receivedAtMs: Date.now()
    }
  };
}
function normalizeServerLaunchpadPayload(rawBody) {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, error: "Payload must be a JSON object." };
  }
  const body = rawBody;
  const externalTicketId = String(body.ticketKey || body.ticketId || "").trim().slice(0, 128);
  const title = String(body.title || "").trim();
  if (!externalTicketId) {
    return { ok: false, error: "Payload must include ticketId or ticketKey." };
  }
  if (!title) {
    return { ok: false, error: "Payload must include a non-empty ticket title." };
  }
  const reporter = body.reporter && typeof body.reporter === "object" ? body.reporter : {};
  const priority = normalizePriorityValue(body.priority);
  const taskType = normalizeTaskTypeValue(body.category);
  const slaHours = Number(body.slaHours);
  const now = Date.now();
  const tatLabel = !Number.isNaN(slaHours) && slaHours > 0 ? slaHours >= 24 ? `${Math.round(slaHours / 24)} Day(s)` : `${slaHours} Hours` : "4 Hours";
  const tatDeadlineMs = now + (!Number.isNaN(slaHours) && slaHours > 0 ? slaHours : 4) * 36e5;
  return {
    ok: true,
    item: {
      sourceSystem: "hoora_launchpad",
      externalTicketId,
      title: title.slice(0, 200),
      description: String(body.description || "").trim().slice(0, 1e3),
      requesterName: String(reporter.name || "Launchpad User").trim().slice(0, 100),
      requesterTeam: String(reporter.team || "Hoora Product").trim().slice(0, 100),
      priority,
      taskType,
      tatLabel,
      tatDeadlineMs,
      submittedAtMs: now,
      externalUrl: sanitizeHttpUrl(
        body.url,
        `https://launchpad.hoora.online/browse/${encodeURIComponent(externalTicketId)}`
      ),
      submittedResponseSummary: `Source: Hoora Launchpad
Ticket ID: ${externalTicketId}
Reporter: ${String(reporter.name || "Launchpad User")} (${String(reporter.team || "Hoora Product")})
Priority: ${priority}`,
      rawPayloadSnapshot: JSON.stringify(body).slice(0, 4e3),
      receivedAtMs: now
    }
  };
}
var sseClients = /* @__PURE__ */ new Set();
function broadcastSseEvent(eventName, data) {
  const payload = `event: ${eventName}
data: ${JSON.stringify(data)}

`;
  sseClients.forEach((client) => {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  });
}
function enqueueWebhookItem(item) {
  const key = item.externalTicketId.toLowerCase();
  const alreadyPending = queueState.pending.some(
    (p) => p.externalTicketId.toLowerCase() === key
  );
  const alreadyProcessed = queueState.recentProcessedIds.some(
    (id) => id.toLowerCase() === key
  );
  if (alreadyPending || alreadyProcessed) {
    queueState.lastWebhookAtMs = Date.now();
    queueState.lastWebhookStatus = "duplicate";
    queueState.lastWebhookError = `Deduplicated ${item.externalTicketId}`;
    persistWebhookQueueState();
    return { deduplicated: true };
  }
  queueState.pending.push(item);
  queueState.lastWebhookAtMs = Date.now();
  queueState.lastWebhookStatus = "success";
  queueState.lastWebhookError = "";
  persistWebhookQueueState();
  broadcastSseEvent("webhook_submission", item);
  return { deduplicated: false };
}
async function startServer() {
  const app = express();
  app.post(
    "/api/voice/transcribe-english",
    express.json({ limit: "12mb" }),
    async (req, res) => {
      const user = await verifyFirebaseBearerToken(req);
      if (!user) {
        res.status(401).json({ error: "Sign in required to use voice input." });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: "Voice transcription service is not configured on the server."
        });
        return;
      }
      const rawAudio = typeof req.body?.audioBase64 === "string" ? req.body.audioBase64.trim() : "";
      const mimeType = normalizeAudioMimeType(req.body?.mimeType);
      if (!rawAudio || !mimeType) {
        res.status(400).json({ error: "Valid audio recording and MIME type are required." });
        return;
      }
      if (rawAudio.length > 105e5) {
        res.status(413).json({ error: "Recording is too large. Please keep voice notes under 2 minutes." });
        return;
      }
      try {
        const interaction = await ai.interactions.create({
          model: "gemini-helium",
          system_instruction: VOICE_TO_ENGLISH_INSTRUCTION,
          generation_config: { thinking_level: "minimal" },
          input: [
            {
              type: "audio",
              mime_type: mimeType,
              data: rawAudio
            },
            {
              type: "text",
              text: "Convert this spoken audio into English text only."
            }
          ],
          store: false
        });
        const text = (interaction.output_text || "").trim();
        res.json({ text });
      } catch (err) {
        console.error("Voice transcription failed:", err);
        const rawMsg = err instanceof Error ? err.message : "Unable to transcribe audio.";
        const status = /429|RESOURCE_EXHAUSTED/i.test(rawMsg) ? 429 : /403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg) ? 502 : 500;
        res.status(status).json({
          error: status === 429 ? "Voice transcription quota reached. Please try again shortly." : "Unable to convert voice to English text right now."
        });
      }
    }
  );
  app.use(express.json({ limit: "64kb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.post("/api/auth/admin-eligibility", async (req, res) => {
    const verifiedUser = await verifyFirebaseBearerToken(req);
    if (!verifiedUser) {
      res.status(401).json({ canBootstrapAdmin: false });
      return;
    }
    const allowlist = getAdminEmailAllowlist();
    res.json({ canBootstrapAdmin: allowlist.has(verifiedUser.email) });
  });
  app.post("/api/webhooks/microsoft-forms", (req, res) => {
    const secret = (process.env.MS_FORMS_WEBHOOK_SECRET || "").trim();
    if (!secret) {
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = "failed";
      queueState.lastWebhookError = "Webhook hit received, but MS_FORMS_WEBHOOK_SECRET is not configured on the server.";
      persistWebhookQueueState();
      res.status(503).json({
        ok: false,
        error: "MS_FORMS_WEBHOOK_SECRET is not configured on the server. Set it in environment secrets before connecting Power Automate."
      });
      return;
    }
    if (!verifyWebhookSecret(req, secret)) {
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = "failed";
      queueState.lastWebhookError = "Webhook hit rejected (401): invalid or missing x-webhook-secret header.";
      persistWebhookQueueState();
      res.status(401).json({ ok: false, error: "Invalid or missing webhook secret." });
      return;
    }
    const parsed = normalizeServerMsFormsPayload(req.body);
    if (!parsed.ok) {
      const errMsg = "error" in parsed ? parsed.error : "Invalid Microsoft Forms payload.";
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = "failed";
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
      externalTicketId: parsed.item.externalTicketId
    });
  });
  app.post("/api/webhooks/hoora-launchpad", (req, res) => {
    const secret = (process.env.LAUNCHPAD_WEBHOOK_SECRET || "").trim();
    if (!secret) {
      res.status(503).json({
        ok: false,
        error: "LAUNCHPAD_WEBHOOK_SECRET is not configured on the server. Set it in environment secrets before connecting Hoora Launchpad."
      });
      return;
    }
    if (!verifyWebhookSecret(req, secret)) {
      res.status(401).json({ ok: false, error: "Invalid or missing webhook secret." });
      return;
    }
    const parsed = normalizeServerLaunchpadPayload(req.body);
    if (!parsed.ok) {
      const errMsg = "error" in parsed ? parsed.error : "Invalid Launchpad payload.";
      queueState.lastWebhookAtMs = Date.now();
      queueState.lastWebhookStatus = "failed";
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
      externalTicketId: parsed.item.externalTicketId
    });
  });
  app.get("/api/integrations/status", async (req, res) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    res.json({
      msFormsWebhookConfigured: Boolean(
        (process.env.MS_FORMS_WEBHOOK_SECRET || "").trim()
      ),
      launchpadWebhookConfigured: Boolean(
        (process.env.LAUNCHPAD_WEBHOOK_SECRET || "").trim()
      ),
      pendingCount: queueState.pending.length,
      lastWebhookAtMs: queueState.lastWebhookAtMs,
      lastWebhookStatus: queueState.lastWebhookStatus,
      lastWebhookError: queueState.lastWebhookError
    });
  });
  app.get("/api/webhooks/pending", async (req, res) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    res.json({ items: queueState.pending });
  });
  app.get("/api/webhooks/stream", async (req, res) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write("retry: 5000\n\n");
    sseClients.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(": heartbeat\n\n");
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25e3);
    req.on("close", () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });
  app.post("/api/webhooks/ack", async (req, res) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    const ids = Array.isArray(req.body?.acknowledgedIds) ? req.body.acknowledgedIds : [];
    const ackSet = new Set(
      ids.map((id) => String(id || "").trim().toLowerCase()).filter(Boolean)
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
  app.get("/api/public-request/form", async (_req, res) => {
    try {
      const config = await resolveFirestoreFormConfig();
      res.setHeader("Cache-Control", "no-store");
      res.json({
        version: config.version,
        fields: getPublicSafeFormFields(config)
      });
    } catch {
      const fallback = createDefaultPublicFormConfig();
      res.setHeader("Cache-Control", "no-store");
      res.json({
        version: fallback.version,
        fields: getPublicSafeFormFields(fallback)
      });
    }
  });
  app.post("/api/public-request/submit", async (req, res) => {
    const clientIp = getClientIp(req);
    const rate = checkSubmissionRateLimit(clientIp);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        error: `Too many requests submitted recently. Please wait ${rate.retryAfterSeconds} seconds and try again.`
      });
      return;
    }
    const config = await resolveFirestoreFormConfig();
    const validated = validateAndBuildPublicSubmission(req.body, config);
    if (!validated.ok) {
      res.status(400).json({
        ok: false,
        error: "error" in validated ? validated.error : "Invalid submission.",
        fieldErrors: "fieldErrors" in validated ? validated.fieldErrors : void 0
      });
      return;
    }
    if (validated.spam) {
      res.status(200).json({ ok: true, requestId: "REQ-IGNORED" });
      return;
    }
    try {
      const saved = await submitPublicRequestToFirestore(validated.payload);
      res.status(saved.deduplicated ? 200 : 201).json({
        ok: true,
        requestId: saved.requestId,
        deduplicated: saved.deduplicated,
        submittedAtMs: saved.submittedAtMs,
        title: validated.payload.title
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        configured: !formatted.iamRequired,
        error: formatted.error
      });
    }
  });
  app.get("/api/public-requests/config", async (req, res) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    const config = await resolveFirestoreFormConfig();
    let configured = true;
    let lastError;
    let retention;
    try {
      retention = await getRetentionStatusFromFirestore();
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      configured = !formatted.iamRequired;
      lastError = formatted.error;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      config,
      connection: {
        configured,
        source: configured ? "firebase" : "unconfigured",
        retentionDays: RETENTION_DAYS,
        lastError,
        retention
      }
    });
  });
  app.put("/api/public-requests/config", async (req, res) => {
    const member = await verifyWorkspaceMember(req);
    if (!member || !member.isAdmin) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    const existing = await resolveFirestoreFormConfig();
    const sanitized = sanitizeFormConfigInput(req.body, existing, member.displayName);
    if (!sanitized.ok) {
      res.status(400).json({ error: "error" in sanitized ? sanitized.error : "Invalid config." });
      return;
    }
    try {
      await saveFirestoreFormConfig(sanitized.config);
      res.json({
        ok: true,
        config: sanitized.config,
        syncedToSheets: true,
        sheetSyncWarning: ""
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        error: formatted.error
      });
    }
  });
  app.post("/api/public-requests/test-connection", async (req, res) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    try {
      const retention = await getRetentionStatusFromFirestore();
      res.json({
        ok: true,
        serverTimeMs: Date.now(),
        retention
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        configured: !formatted.iamRequired,
        error: formatted.error
      });
    }
  });
  app.get("/api/public-requests", async (req, res) => {
    const member = await verifyWorkspaceMember(req);
    if (!member) {
      res.status(401).json({ error: "Authenticated workspace access required." });
      return;
    }
    try {
      const requests = await listPublicRequestsFromFirestore();
      res.setHeader("Cache-Control", "no-store");
      res.json({
        ok: true,
        configured: true,
        requests,
        fetchedAtMs: Date.now()
      });
    } catch (err) {
      console.error("[GET /api/public-requests] Failed to load from Firestore:", err);
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        configured: !formatted.iamRequired,
        error: formatted.error
      });
    }
  });
  app.patch("/api/public-requests/:requestId", async (req, res) => {
    const member = await verifyWorkspaceMember(req);
    if (!member) {
      res.status(401).json({ error: "Authenticated workspace access required." });
      return;
    }
    if (member.isReadOnly) {
      res.status(403).json({ error: "Read-only accounts cannot modify public requests." });
      return;
    }
    const requestId = String(req.params.requestId || "").trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(requestId)) {
      res.status(400).json({ error: "Invalid Request ID." });
      return;
    }
    const checked = sanitizePublicRequestPatch(req.body, {
      uid: member.uid,
      memberId: member.memberId,
      name: member.displayName,
      role: member.role,
      isAdmin: member.isAdmin
    });
    if (!checked.ok) {
      res.status("status" in checked ? checked.status : 400).json({
        error: "error" in checked ? checked.error : "Invalid update."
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
        res.status("status" in result ? result.status : 502).json({
          ok: false,
          conflict: "conflict" in result ? result.conflict : false,
          error: "error" in result ? result.error : "Unable to update request in Firebase."
        });
        return;
      }
      res.json({
        ok: true,
        requestId: result.requestId,
        lastUpdatedMs: result.lastUpdatedMs,
        appliedPatch: checked.patch
      });
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        error: formatted.error
      });
    }
  });
  app.delete("/api/public-requests/:requestId", async (req, res) => {
    const admin = await verifyAdminCaller(req);
    if (!admin) {
      res.status(403).json({ error: "Super Admin authorization required to delete public requests." });
      return;
    }
    const requestId = String(req.params.requestId || "").trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(requestId)) {
      res.status(400).json({ error: "Invalid Request ID." });
      return;
    }
    try {
      const result = await deletePublicRequestFromFirestore(requestId);
      if (!result.ok) {
        res.status("status" in result ? result.status : 404).json({
          ok: false,
          error: "error" in result ? result.error : "Unable to delete request."
        });
        return;
      }
      res.json(result);
    } catch (err) {
      const formatted = formatFirestoreBackendError(err);
      res.status(formatted.status).json({
        ok: false,
        error: formatted.error
      });
    }
  });
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa"
    });
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const result = await vite.transformRequest("/@vite/client");
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          "transport.connect(createHMRHandler(handleMessage));",
          "/* HMR WebSocket disabled in preview */"
        );
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  }
  let retentionCleanupRunning = false;
  const runScheduledRetentionSweep = async () => {
    if (retentionCleanupRunning) return;
    retentionCleanupRunning = true;
    try {
      const summary = await runPublicRequestRetentionCleanup("server_schedule");
      if (summary.deletedRequests > 0 || summary.deletedComments > 0 || summary.deletedIdempotencyKeys > 0 || summary.deletedNotifications > 0 || summary.deletedAuditLogs > 0 || summary.deletedRetentionLogs > 0) {
        console.log(
          `[RetentionCleanup] Removed ${summary.deletedRequests} expired request(s), ${summary.deletedComments} comment(s), ${summary.deletedIdempotencyKeys} idempotency key(s), ${summary.deletedNotifications} notification(s), ${summary.deletedAuditLogs} audit log(s).`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn("[RetentionCleanup] Skipped scheduled sweep:", msg);
    } finally {
      retentionCleanupRunning = false;
    }
  };
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Hoora DA Task Tracker server listening on http://0.0.0.0:${PORT}`);
    const initialTimer = setTimeout(() => {
      void runScheduledRetentionSweep();
    }, 45e3);
    initialTimer.unref();
    const dailyTimer = setInterval(() => {
      void runScheduledRetentionSweep();
    }, 24 * 60 * 60 * 1e3);
    dailyTimer.unref();
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
