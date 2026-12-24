import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  GripVertical,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  checkPublicFirebaseConnection,
  fetchAdminPublicFormConfig,
  saveAdminPublicFormConfig,
} from '../services/publicRequestApi';
import {
  PublicFormConfig,
  PublicFormField,
  PublicFormFieldType,
  PublicRequestConnectionStatus,
  PublicRequestRecord,
} from '../types';
import {
  buildShareUrls,
  FIELD_TYPE_META,
  FIELD_TYPE_ORDER,
  makeStableFieldId,
  PUBLIC_REQUEST_ROUTE,
} from '../utils/publicFormDefaults';
import { formatTimestamp } from '../utils/taskHelpers';
import { HooraLogo } from './HooraLogo';

interface PublicRequestFormAdminProps {
  getIdToken: () => Promise<string>;
  syncedRequestCount: number;
  requests?: PublicRequestRecord[];
  sheetsError?: string | null;
  onRefreshRequests: () => Promise<void>;
  onViewInAllTasks: () => void;
  onNotice: (msg: string) => void;
  onError: (err: unknown, fallback: string) => void;
}

function escapeCsvCell(raw: unknown): string {
  const s = String(raw ?? '');
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export const PublicRequestFormAdmin: React.FC<PublicRequestFormAdminProps> = ({
  getIdToken,
  syncedRequestCount,
  requests = [],
  sheetsError,
  onRefreshRequests,
  onViewInAllTasks,
  onNotice,
  onError,
}) => {
  const publicUrl = useMemo(() => {
    try {
      return `${window.location.origin}${PUBLIC_REQUEST_ROUTE}`;
    } catch {
      return PUBLIC_REQUEST_ROUTE;
    }
  }, []);
  const shareUrls = useMemo(() => buildShareUrls(publicUrl), [publicUrl]);

  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<PublicFormConfig | null>(null);
  const [draftFields, setDraftFields] = useState<PublicFormField[]>([]);
  const [connection, setConnection] = useState<PublicRequestConnectionStatus>({
    configured: false,
    source: 'unconfigured',
    retentionDays: 365,
  });
  const [copiedLink, setCopiedLink] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [optionDrafts, setOptionDrafts] = useState<Record<string, string>>({});

  const getIdTokenRef = React.useRef(getIdToken);
  getIdTokenRef.current = getIdToken;
  const onErrorRef = React.useRef(onError);
  onErrorRef.current = onError;

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getIdTokenRef.current();
      const data = await fetchAdminPublicFormConfig(token);
      setConfig(data.config);
      setDraftFields(
        [...data.config.fields]
          .sort((a, b) => a.order - b.order)
          .map((f) => ({ ...f, options: f.options ? [...f.options] : undefined }))
      );
      setConnection(data.connection);
    } catch (err) {
      onErrorRef.current(err, 'Unable to load Public Request Form settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const isDirty = useMemo(() => {
    if (!config) return false;
    const norm = (fields: PublicFormField[]) =>
      JSON.stringify(
        fields.map((f, idx) => ({
          id: f.id,
          label: f.label,
          type: f.type,
          required: f.required,
          placeholder: f.placeholder || '',
          options: f.options || [],
          order: idx,
        }))
      );
    return norm(draftFields) !== norm([...config.fields].sort((a, b) => a.order - b.order));
  }, [config, draftFields]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopiedLink(true);
      onNotice('Public request form link copied.');
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      onError(new Error('Please copy the URL manually from the address bar.'), 'Copy failed.');
    }
  };

  const handleExportCsv = () => {
    if (requests.length === 0) {
      onNotice('No public request submissions to export yet.');
      return;
    }
    const headers = [
      'Request ID',
      'Submitted At',
      'Name',
      'Email',
      'Request Title',
      'Requesting Team',
      'Request Category',
      'Primary Use Case',
      'Related Link',
      'Description',
      'Status',
      'Priority',
      'Assigned To',
      'Last Updated',
      'Progress Note',
    ];
    const rows = requests.map((r) =>
      [
        r.requestId,
        r.submittedAtMs ? new Date(r.submittedAtMs).toISOString() : '',
        r.name,
        r.email,
        r.title,
        r.requestingTeam,
        r.requestCategory,
        r.primaryUseCase,
        r.relatedLink,
        r.description,
        r.status,
        r.priority,
        r.assignedToName,
        r.lastUpdatedMs ? new Date(r.lastUpdatedMs).toISOString() : '',
        r.updateNote,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hoora-public-requests-12m-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotice(`Exported ${requests.length} public request(s) to CSV.`);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const token = await getIdToken();
      const res = await checkPublicFirebaseConnection(token);
      if (res.ok) {
        setConnection({
          configured: true,
          source: 'firebase',
          retentionDays: res.retention?.retentionDays || 365,
          retention: res.retention,
          lastSyncedAtMs: res.serverTimeMs,
        });
        setTestResult({
          ok: true,
          message: `Firebase healthy. Retaining latest ${res.retention?.retentionDays || 365} days (${res.retention?.activeCount ?? syncedRequestCount} active).`,
        });
        await onRefreshRequests();
      } else {
        setConnection((prev) => ({
          ...prev,
          configured: false,
          source: 'unconfigured',
          lastError: res.error,
        }));
        setTestResult({
          ok: false,
          message: res.error || 'Could not reach Firebase Firestore.',
        });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Health check failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const updateField = (id: string, patch: Partial<PublicFormField>) => {
    setDraftFields((prev) =>
      prev.map((f) => {
        if (f.id !== id) return f;
        const next: PublicFormField = { ...f, ...patch };
        if (
          patch.type &&
          FIELD_TYPE_META[patch.type].supportsOptions &&
          (!next.options || next.options.length === 0)
        ) {
          next.options = ['Option 1', 'Option 2'];
        }
        if (patch.type && !FIELD_TYPE_META[patch.type].supportsOptions) {
          delete next.options;
        }
        return next;
      })
    );
  };

  const moveField = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= draftFields.length || fromIdx === toIdx) return;
    setDraftFields((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next.map((f, idx) => ({ ...f, order: idx }));
    });
  };

  const handleAddField = () => {
    const id = makeStableFieldId('custom_field');
    setDraftFields((prev) => [
      ...prev,
      {
        id,
        label: 'New Field',
        type: 'short_text',
        required: false,
        placeholder: '',
        order: prev.length,
        isDefault: false,
      },
    ]);
  };

  const handleRemoveField = (id: string) => {
    if (draftFields.length <= 1) {
      onError(new Error('Form must have at least one field.'), 'Cannot remove last field.');
      return;
    }
    setDraftFields((prev) =>
      prev.filter((f) => f.id !== id).map((f, idx) => ({ ...f, order: idx }))
    );
  };

  const handleAddOption = (fieldId: string) => {
    const raw = (optionDrafts[fieldId] || '').trim();
    if (!raw) return;
    setDraftFields((prev) =>
      prev.map((f) => {
        if (f.id !== fieldId) return f;
        const current = f.options || [];
        if (current.some((o) => o.toLowerCase() === raw.toLowerCase())) return f;
        return { ...f, options: [...current, raw] };
      })
    );
    setOptionDrafts((prev) => ({ ...prev, [fieldId]: '' }));
  };

  const handleUpdateOption = (fieldId: string, optIndex: number, value: string) => {
    setDraftFields((prev) =>
      prev.map((f) => {
        if (f.id !== fieldId) return f;
        const nextOpts = [...(f.options || [])];
        nextOpts[optIndex] = value;
        return { ...f, options: nextOpts };
      })
    );
  };

  const handleRemoveOption = (fieldId: string, optIndex: number) => {
    setDraftFields((prev) =>
      prev.map((f) => {
        if (f.id !== fieldId) return f;
        const nextOpts = (f.options || []).filter((_, i) => i !== optIndex);
        return { ...f, options: nextOpts };
      })
    );
  };

  const handlePublish = async () => {
    for (const f of draftFields) {
      if (!f.label.trim()) {
        onError(new Error('Every field must have a label.'), 'Validation error');
        return;
      }
      if (FIELD_TYPE_META[f.type].supportsOptions) {
        const cleanOpts = (f.options || []).map((o) => o.trim()).filter(Boolean);
        if (cleanOpts.length === 0) {
          onError(
            new Error(`"${f.label}" requires at least one option.`),
            'Validation error'
          );
          return;
        }
      }
    }

    setSaving(true);
    try {
      const token = await getIdToken();
      const cleaned = draftFields.map((f, idx) => ({
        ...f,
        label: f.label.trim(),
        placeholder: (f.placeholder || '').trim(),
        order: idx,
        ...(FIELD_TYPE_META[f.type].supportsOptions
          ? { options: (f.options || []).map((o) => o.trim()).filter(Boolean) }
          : {}),
      }));
      const res = await saveAdminPublicFormConfig(token, { fields: cleaned });
      setConfig(res.config);
      setDraftFields(
        [...res.config.fields]
          .sort((a, b) => a.order - b.order)
          .map((f) => ({ ...f, options: f.options ? [...f.options] : undefined }))
      );
      onNotice('Published form changes to Firebase. Public URL updated immediately.');
    } catch (err) {
      onError(err, 'Unable to publish form changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreDefaults = async () => {
    setSaving(true);
    try {
      const token = await getIdToken();
      const res = await saveAdminPublicFormConfig(token, { restoreDefaults: true });
      setConfig(res.config);
      setDraftFields(
        [...res.config.fields]
          .sort((a, b) => a.order - b.order)
          .map((f) => ({ ...f, options: f.options ? [...f.options] : undefined }))
      );
      setConfirmRestore(false);
      onNotice('Restored the 8 default form fields.');
    } catch (err) {
      onError(err, 'Unable to restore default fields.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-yellow-500" />
        <span>Loading Public Request Form settings...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-8">
      {/* Top Shareable Link & Management Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Shareable Public Request Form Link
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Permanent public URL — anyone can submit directly without logging in.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Public Access · No Login</span>
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              readOnly
              value={publicUrl}
              aria-label="Permanent public request form URL"
              className="flex-1 px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 select-all"
            />
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <a
              href={PUBLIC_REQUEST_ROUTE}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Public Form</span>
            </a>
            <a
              href={shareUrls.whatsapp}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 hover:bg-emerald-100/70 rounded-md transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Share on WhatsApp</span>
            </a>
            <a
              href={shareUrls.email}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/70 hover:bg-blue-100/70 rounded-md transition-colors"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Share via Email</span>
            </a>
            <button
              type="button"
              onClick={onViewInAllTasks}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-yellow-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer sm:ml-auto"
            >
              <span>View Submissions in All Tasks ({syncedRequestCount})</span>
            </button>
          </div>
        </div>

        {/* Firebase Storage & 12-Month Automatic Retention Card */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Firebase Storage
                </h3>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  connection.configured
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                }`}
              >
                {connection.configured ? 'Connected' : 'IAM Setup Required'}
              </span>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
              <div className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200 font-medium">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{connection.retentionDays || 365}-day rolling auto-cleanup</span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[10px] uppercase tracking-wide text-slate-400">Active (≤ 12 mo)</div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {connection.retention?.activeCount ?? syncedRequestCount}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[10px] uppercase tracking-wide text-slate-400">Oldest kept</div>
                  <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {connection.retention?.oldestSubmittedAtMs
                      ? new Date(connection.retention.oldestSubmittedAtMs).toLocaleDateString()
                      : '—'}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {connection.retention?.lastRun ? (
                  <span>
                    Last cleanup: {formatTimestamp(connection.retention.lastRun.runAtMs)} ·{' '}
                    {connection.retention.lastRun.deletedRequests} request(s),{' '}
                    {connection.retention.lastRun.deletedComments +
                      connection.retention.lastRun.deletedIdempotencyKeys +
                      connection.retention.lastRun.deletedNotifications +
                      connection.retention.lastRun.deletedAuditLogs}{' '}
                    linked removed
                  </span>
                ) : (
                  <span>
                    Daily backend cleanup removes responses older than 365 days from original submission date.
                  </span>
                )}
              </div>
            </div>

            {(testResult || sheetsError || connection.lastError) && (
              <div
                className={`rounded-lg px-3 py-2 text-[11px] flex items-start gap-1.5 border ${
                  testResult?.ok
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                }`}
              >
                {testResult?.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <span>{testResult?.message || sheetsError || connection.lastError}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={testing}
              onClick={handleTestConnection}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-60"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>Check Health</span>
            </button>
            <button
              type="button"
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                try {
                  await onRefreshRequests();
                } finally {
                  setRefreshing(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-yellow-300 bg-yellow-100/80 dark:bg-yellow-400/15 border border-yellow-300/70 dark:border-yellow-500/30 hover:bg-yellow-200/70 rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Manage Form Fields — Dynamic Form Builder */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Manage Form Fields
              </h2>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                v{config?.version || 1} · {draftFields.length} field(s)
              </span>
              {isDirty && (
                <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
                  Unsaved changes
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Add, remove, rename, reorder, or customize dropdown options. Stable field IDs protect historical Firebase data.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={handleAddField}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Field</span>
            </button>
            <button
              type="button"
              disabled={saving || !isDirty}
              onClick={handlePublish}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save &amp; Publish</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-3">
          {draftFields.map((field, index) => {
            const typeMeta = FIELD_TYPE_META[field.type];
            return (
              <div
                key={field.id}
                draggable
                onDragStart={() => setDragIndex(index)}
                onDragOver={(e) => {
                  e.preventDefault();
                }}
                onDrop={() => {
                  if (dragIndex !== null && dragIndex !== index) {
                    moveField(dragIndex, index);
                  }
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
                className={`rounded-xl border p-4 bg-slate-50/60 dark:bg-slate-950/60 transition-colors ${
                  dragIndex === index
                    ? 'border-yellow-400 opacity-75'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start gap-3">
                  {/* Reorder Handle & Buttons */}
                  <div className="flex items-center gap-1 shrink-0 lg:pt-1">
                    <span
                      className="p-1 text-slate-400 cursor-grab active:cursor-grabbing"
                      title="Drag to reorder"
                    >
                      <GripVertical className="w-4 h-4" />
                    </span>
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => moveField(index, index - 1)}
                      aria-label={`Move ${field.label} up`}
                      className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={index === draftFields.length - 1}
                      onClick={() => moveField(index, index + 1)}
                      aria-label={`Move ${field.label} down`}
                      className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono text-slate-400 w-5 text-center">
                      {index + 1}
                    </span>
                  </div>

                  {/* Field Config Controls */}
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-12 gap-3 min-w-0">
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Field Label
                      </label>
                      <input
                        type="text"
                        value={field.label}
                        maxLength={120}
                        onChange={(e) => updateField(field.id, { label: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Field Type
                      </label>
                      <select
                        value={field.type}
                        onChange={(e) =>
                          updateField(field.id, {
                            type: e.target.value as PublicFormFieldType,
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none cursor-pointer"
                      >
                        {FIELD_TYPE_ORDER.map((t) => (
                          <option key={t} value={t}>
                            {FIELD_TYPE_META[t].label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2 flex items-end pb-1">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={field.required}
                          onChange={(e) =>
                            updateField(field.id, { required: e.target.checked })
                          }
                          className="accent-yellow-500 w-4 h-4 cursor-pointer"
                        />
                        <span>Required</span>
                      </label>
                    </div>

                    <div className="sm:col-span-2 flex items-end justify-end gap-2">
                      <span
                        className="text-[10px] font-mono text-slate-400 hidden xl:inline truncate max-w-[90px]"
                        title={`Stable ID: ${field.id}`}
                      >
                        {field.id}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveField(field.id)}
                        aria-label={`Remove ${field.label}`}
                        title="Remove field (historical Firebase data is preserved)"
                        className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="sm:col-span-12">
                      <input
                        type="text"
                        value={field.placeholder || ''}
                        maxLength={160}
                        placeholder="Optional placeholder / helper text..."
                        onChange={(e) =>
                          updateField(field.id, { placeholder: e.target.value })
                        }
                        className="w-full px-3 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-600 dark:text-slate-300 focus:border-yellow-500 focus:outline-none"
                      />
                    </div>

                    {typeMeta.supportsOptions && (
                      <div className="sm:col-span-12 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          {typeMeta.label} Options ({(field.options || []).length})
                        </div>
                        <div className="space-y-1.5">
                          {(field.options || []).map((opt, optIdx) => (
                            <div key={`${field.id}_opt_${optIdx}`} className="flex items-center gap-2">
                              <input
                                type="text"
                                value={opt}
                                maxLength={100}
                                onChange={(e) =>
                                  handleUpdateOption(field.id, optIdx, e.target.value)
                                }
                                className="flex-1 px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded focus:border-yellow-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleRemoveOption(field.id, optIdx)}
                                aria-label={`Remove option ${opt}`}
                                className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={optionDrafts[field.id] || ''}
                            placeholder="Add new option..."
                            maxLength={100}
                            onChange={(e) =>
                              setOptionDrafts((prev) => ({
                                ...prev,
                                [field.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddOption(field.id);
                              }
                            }}
                            className="flex-1 px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded focus:border-yellow-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddOption(field.id)}
                            className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {config && config.archivedFields.length > 0 ? (
                <span>
                  {config.archivedFields.length} previously removed field(s) archived safely — historical Firebase data remains intact.
                </span>
              ) : (
                <span>
                  Removing a field never deletes past submission records within the 12-month window.
                </span>
              )}
            </div>

            {!confirmRestore ? (
              <button
                type="button"
                onClick={() => setConfirmRestore(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore Default 8 Fields</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  Reset published form to default 8 fields?
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmRestore(false)}
                  className="px-2.5 py-1 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleRestoreDefaults}
                  className="px-3 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer"
                >
                  Confirm Restore
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Preview Modal */}
      {previewOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HooraLogo variant="horizontal" size="sm" />
                <span className="text-xs text-slate-400">· Form Preview</span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Data &amp; Analytics Request Form
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Preview of {isDirty ? 'your unpublished draft' : 'the live published form'}.
                </p>
              </div>
              {draftFields.map((field) => (
                <div key={field.id} className="space-y-1">
                  <label className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                    {field.label}
                    {field.required && <span className="text-red-500 ml-0.5">*</span>}
                  </label>
                  {field.type === 'long_text' ? (
                    <textarea
                      disabled
                      rows={2}
                      placeholder={field.placeholder}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  ) : field.type === 'dropdown' ? (
                    <select
                      disabled
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    >
                      <option>{field.placeholder || `Select ${field.label}`}</option>
                      {(field.options || []).map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : field.type === 'multiple_choice' ? (
                    <div className="space-y-1">
                      {(field.options || []).map((o) => (
                        <div
                          key={o}
                          className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"
                        >
                          <span className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-slate-600 inline-block" />
                          <span>{o}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <input
                      disabled
                      type={field.type === 'date' ? 'date' : 'text'}
                      placeholder={field.placeholder}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
