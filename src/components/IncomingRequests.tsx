import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Code2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Inbox,
  Plus,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import {
  exportTasksToGoogleSheetsCsv,
  normalizeLaunchpadWebhookPayload,
  parseAndReconcileSheetImport,
  SheetImportCandidate,
} from '../services/integrationService';
import {
  IncomingAnalyticsRequest,
  IntegrationSyncLog,
  TaskItem,
  TaskPriority,
  TaskType,
  TeamMember,
} from '../types';
import {
  formatTimestamp,
  TASK_PRIORITY_META,
  TASK_TYPE_META,
} from '../utils/taskHelpers';

interface IncomingRequestsProps {
  requests: IncomingAnalyticsRequest[];
  syncLogs: IntegrationSyncLog[];
  tasks: TaskItem[];
  members: TeamMember[];
  currentMember: TeamMember;
  isAdmin: boolean;
  readOnly?: boolean;
  onCreateIncomingRequest: (payload: {
    externalTicketId: string;
    sourceSystem: 'hoora_launchpad' | 'google_sheets';
    title: string;
    description: string;
    requesterName: string;
    requesterTeam: string;
    priority: TaskPriority;
    ticketUrl: string;
    suggestedTaskType: TaskType;
    suggestedTatLabel: string;
  }) => Promise<{ id: string; deduplicated: boolean }>;
  onConvertRequestToTask: (request: IncomingAnalyticsRequest) => void;
  onDismissRequest: (requestId: string) => Promise<void>;
  onImportSheetCandidates: (
    candidates: SheetImportCandidate[]
  ) => Promise<{ createdCount: number; approvalCount: number }>;
  onRecordSyncLog: (input: {
    sourceSystem: IntegrationSyncLog['sourceSystem'];
    direction: IntegrationSyncLog['direction'];
    status: IntegrationSyncLog['status'];
    processedCount: number;
    duplicateCount: number;
    errorMessage: string;
    payloadSnapshot: string;
  }) => Promise<void>;
  onRetrySyncLog: (log: IntegrationSyncLog) => Promise<void>;
}

const SAMPLE_WEBHOOK_JSON = JSON.stringify(
  {
    event: 'ticket.created',
    ticketKey: 'LP-DA-401',
    title: 'City-level retention funnel anomaly after app v4.8 rollout',
    description:
      'Analytics request raised on Hoora Launchpad to isolate D7 booking drop in Pune & Nagpur.',
    reporter: { name: 'Product Ops', team: 'Growth & Retention' },
    priority: 'high',
    category: 'Ad-hoc Tasks',
    slaHours: 4,
    url: 'https://launchpad.hoora.online/boards',
  },
  null,
  2
);

export const IncomingRequests: React.FC<IncomingRequestsProps> = ({
  requests,
  syncLogs,
  tasks,
  members,
  currentMember,
  isAdmin,
  readOnly = false,
  onCreateIncomingRequest,
  onConvertRequestToTask,
  onDismissRequest,
  onImportSheetCandidates,
  onRecordSyncLog,
  onRetrySyncLog,
}) => {
  const [subTab, setSubTab] = useState<'launchpad' | 'sheets'>('launchpad');
  const [statusFilter, setStatusFilter] = useState<'new' | 'all'>('new');

  // Webhook contract / manual payload tester modal
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [webhookJson, setWebhookJson] = useState(SAMPLE_WEBHOOK_JSON);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [ingestingWebhook, setIngestingWebhook] = useState(false);

  // Google Sheets CSV/TSV import state
  const [sheetRawInput, setSheetRawInput] = useState('');
  const [importingRows, setImportingRows] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);

  const visibleRequests = useMemo(() => {
    return requests.filter((r) =>
      statusFilter === 'new' ? r.status === 'new' : true
    );
  }, [requests, statusFilter]);

  const parsedSheetPreview = useMemo(() => {
    if (!sheetRawInput.trim()) return null;
    return parseAndReconcileSheetImport(
      sheetRawInput,
      tasks,
      members,
      currentMember
    );
  }, [sheetRawInput, tasks, members, currentMember]);

  const handleDownloadSheetsCsv = async () => {
    try {
      const csv = exportTasksToGoogleSheetsCsv(tasks);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hoora-tasks-sheets-sync-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);

      if (!readOnly) {
        await onRecordSyncLog({
          sourceSystem: 'google_sheets',
          direction: 'sheet_export',
          status: 'success',
          processedCount: tasks.length,
          duplicateCount: 0,
          errorMessage: '',
          payloadSnapshot: '',
        });
      }
    } catch (err) {
      if (!readOnly) {
        await onRecordSyncLog({
          sourceSystem: 'google_sheets',
          direction: 'sheet_export',
          status: 'failed',
          processedCount: 0,
          duplicateCount: 0,
          errorMessage:
            err instanceof Error ? err.message : 'Google Sheets export failed.',
          payloadSnapshot: '',
        });
      }
    }
  };

  const handleIngestWebhookTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setWebhookError(null);
    const result = normalizeLaunchpadWebhookPayload(
      webhookJson,
      requests,
      tasks
    );
    if (!result.ok) {
      const errMsg = 'error' in result ? result.error : 'Invalid payload.';
      setWebhookError(errMsg);
      await onRecordSyncLog({
        sourceSystem: 'hoora_launchpad',
        direction: 'inbound_webhook',
        status: 'failed',
        processedCount: 0,
        duplicateCount: 0,
        errorMessage: errMsg,
        payloadSnapshot: webhookJson,
      });
      return;
    }
    if (result.duplicateReason) {
      setWebhookError(result.duplicateReason);
      await onRecordSyncLog({
        sourceSystem: 'hoora_launchpad',
        direction: 'inbound_webhook',
        status: 'partial',
        processedCount: 0,
        duplicateCount: 1,
        errorMessage: result.duplicateReason,
        payloadSnapshot: webhookJson,
      });
      return;
    }

    setIngestingWebhook(true);
    try {
      const created = await onCreateIncomingRequest(result.ticket);
      await onRecordSyncLog({
        sourceSystem: 'hoora_launchpad',
        direction: 'inbound_webhook',
        status: created.deduplicated ? 'partial' : 'success',
        processedCount: created.deduplicated ? 0 : 1,
        duplicateCount: created.deduplicated ? 1 : 0,
        errorMessage: created.deduplicated
          ? `Deduplicated existing ticket ${result.ticket.externalTicketId}`
          : '',
        payloadSnapshot: webhookJson,
      });
      setWebhookModalOpen(false);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to save incoming request.';
      setWebhookError(msg);
      await onRecordSyncLog({
        sourceSystem: 'hoora_launchpad',
        direction: 'inbound_webhook',
        status: 'failed',
        processedCount: 0,
        duplicateCount: 0,
        errorMessage: msg,
        payloadSnapshot: webhookJson,
      });
    } finally {
      setIngestingWebhook(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setSheetRawInput(String(reader.result || ''));
      setImportFeedback(null);
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Incoming Analytics Requests &amp; Integration Hub
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Integration-ready queue for Hoora Launchpad tickets, deduplicated Google Sheets CSV/TSV sync, and sync retry logs.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('launchpad')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'launchpad'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Hoora Launchpad Queue</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('sheets')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'sheets'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Google Sheets Import / Export</span>
          </button>
        </div>
      </div>

      {subTab === 'launchpad' && (
        <div className="space-y-4">
          <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5 max-w-2xl">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Hoora Launchpad Webhook Readiness
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                External ticket IDs are deduplicated automatically so tickets raised on launchpad.hoora.online map cleanly without duplicate tasks. Sync errors and retries are logged below.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setStatusFilter((prev) => (prev === 'new' ? 'all' : 'new'))
                }
                className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {statusFilter === 'new' ? 'Show All Statuses' : 'Show New Only'}
              </button>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => {
                    setWebhookError(null);
                    setWebhookModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors cursor-pointer"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Test Webhook Payload</span>
                </button>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Incoming Analytics Requests
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {visibleRequests.length} ticket(s)
              </span>
            </div>

            {visibleRequests.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  No incoming analytics requests in queue
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  When Hoora Launchpad webhooks are connected, new Data Analytics tickets will land here with unique external ticket IDs ready to be converted into DA tasks.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleRequests.map((req) => {
                  const priorityMeta = TASK_PRIORITY_META[req.priority];
                  return (
                    <div
                      key={req.id}
                      className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                            {req.externalTicketId}
                          </span>
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {req.title}
                          </span>
                          <span className={`text-xs font-semibold ${priorityMeta.textClass}`}>
                            · {priorityMeta.label}
                          </span>
                          {req.status !== 'new' && (
                            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              · {req.status === 'converted' ? 'Converted to Task' : 'Dismissed'}
                            </span>
                          )}
                        </div>
                        {req.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 max-w-3xl">
                            {req.description}
                          </p>
                        )}
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>
                            From: <strong className="text-slate-700 dark:text-slate-300">{req.requesterName}</strong> ({req.requesterTeam})
                          </span>
                          <span>·</span>
                          <span>Suggested: {TASK_TYPE_META[req.suggestedTaskType].shortLabel}</span>
                          <span>·</span>
                          <span>SLA: {req.suggestedTatLabel}</span>
                          <span>·</span>
                          <span className="tabular-nums">{formatTimestamp(req.createdAtMs)}</span>
                          {req.ticketUrl && (
                            <>
                              <span>·</span>
                              <a
                                href={req.ticketUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-slate-700 dark:text-yellow-400 hover:underline"
                              >
                                <span>Launchpad Link</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </>
                          )}
                        </div>
                      </div>

                      {req.status === 'new' && !readOnly && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onConvertRequestToTask(req)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>
                              {isAdmin ? 'Convert & Allot' : 'Convert / Request'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDismissRequest(req.id)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'sheets' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xs">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                1. Export Standardized Google Sheets CSV
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Includes unique Task Code and External Ticket ID columns so re-importing from Google Sheets never creates duplicates.
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1">
              <div className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                {tasks.length} workspace task records ready for export
              </div>
              <div>
                Columns: Task Code, Title, Description, Type, Source, Priority, Status, Approval Status, Assignee, TAT Deadline, Notes &amp; External IDs.
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadSheetsCsv()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export CSV for Google Sheets</span>
            </button>
          </div>

          {!readOnly ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    2. Import &amp; Deduplicate from Google Sheets
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Upload a CSV or paste rows copied from Google Sheets. Existing External Ticket IDs and Task Codes are automatically skipped.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload CSV</span>
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              <textarea
                rows={5}
                value={sheetRawInput}
                onChange={(e) => {
                  setSheetRawInput(e.target.value);
                  setImportFeedback(null);
                }}
                placeholder={
                  'Task Code,Title,Task Type,Priority,Assignee,TAT Label,External Ticket ID\nHR-205,Weekly cohort reconciliation,daily,high,Analytics Resource,4 Hours,GS-205'
                }
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
              />

              {parsedSheetPreview && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                  <div className="flex items-center justify-between font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                    <span>Ready to import: {parsedSheetPreview.candidates.length} new row(s)</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Duplicates skipped: {parsedSheetPreview.duplicates.length}
                    </span>
                  </div>
                  {parsedSheetPreview.warnings.map((w, i) => (
                    <div key={i} className="text-amber-700 dark:text-amber-400">
                      {w}
                    </div>
                  ))}
                  {!isAdmin && parsedSheetPreview.candidates.length > 0 && (
                    <div className="text-slate-500 dark:text-slate-400">
                      Any imported row targeting another team member will be placed in Pending Approval for Admin review.
                    </div>
                  )}
                </div>
              )}

              {importFeedback && (
                <div className="p-2.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{importFeedback}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                {sheetRawInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSheetRawInput('');
                      setImportFeedback(null);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    importingRows ||
                    !parsedSheetPreview ||
                    parsedSheetPreview.candidates.length === 0
                  }
                  onClick={async () => {
                    if (!parsedSheetPreview) return;
                    setImportingRows(true);
                    const snapshot = sheetRawInput;
                    try {
                      const res = await onImportSheetCandidates(
                        parsedSheetPreview.candidates
                      );
                      await onRecordSyncLog({
                        sourceSystem: 'google_sheets',
                        direction: 'sheet_import',
                        status:
                          parsedSheetPreview.warnings.length > 0
                            ? 'partial'
                            : 'success',
                        processedCount: res.createdCount,
                        duplicateCount: parsedSheetPreview.duplicates.length,
                        errorMessage: parsedSheetPreview.warnings.join(' | '),
                        payloadSnapshot: snapshot,
                      });
                      setImportFeedback(
                        `Imported ${res.createdCount} record(s) cleanly (${res.approvalCount} routed to Pending Approval). Skipped ${parsedSheetPreview.duplicates.length} duplicate(s).`
                      );
                      setSheetRawInput('');
                    } catch (err) {
                      const errMsg =
                        err instanceof Error
                          ? err.message
                          : 'Google Sheets import failed.';
                      await onRecordSyncLog({
                        sourceSystem: 'google_sheets',
                        direction: 'sheet_import',
                        status: 'failed',
                        processedCount: 0,
                        duplicateCount: parsedSheetPreview.duplicates.length,
                        errorMessage: errMsg,
                        payloadSnapshot: snapshot,
                      });
                    } finally {
                      setImportingRows(false);
                    }
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {importingRows ? 'Importing...' : 'Import Non-Duplicate Rows'}
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2 shadow-xs">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                2. Import &amp; Deduplicate from Google Sheets
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your account has read-only access across the dashboard. You can export the workspace CSV at any time; importing or modifying records is restricted.
              </p>
            </div>
          )}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Integration Sync &amp; Retry Logs
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {syncLogs.length} sync event(s)
          </span>
        </div>

        {syncLogs.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No integration sync events recorded yet. Launchpad webhook tests and Google Sheets imports/exports appear here with retry support.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {syncLogs.slice(0, 25).map((log) => {
              const statusTone =
                log.status === 'success'
                  ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900'
                  : log.status === 'partial'
                    ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900'
                    : 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900';

              const canRetry =
                !readOnly &&
                log.status !== 'success' &&
                Boolean(log.payloadSnapshot.trim());

              return (
                <div
                  key={log.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${statusTone}`}
                      >
                        {log.status}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {log.sourceSystem === 'hoora_launchpad'
                          ? 'Hoora Launchpad'
                          : 'Google Sheets'}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {log.direction.replace('_', ' ')}
                      </span>
                      <span className="text-slate-400 tabular-nums">
                        · {log.processedCount} processed, {log.duplicateCount} deduplicated
                        {log.retryCount > 0 ? `, ${log.retryCount} retry(s)` : ''}
                      </span>
                    </div>
                    {log.errorMessage && (
                      <div className="flex items-start gap-1.5 text-red-600 dark:text-red-400">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{log.errorMessage}</span>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {log.actorName} · {formatTimestamp(log.createdAtMs)}
                    </div>
                  </div>

                  {canRetry && (
                    <button
                      type="button"
                      disabled={retryingLogId === log.id}
                      onClick={async () => {
                        setRetryingLogId(log.id);
                        try {
                          await onRetrySyncLog(log);
                        } finally {
                          setRetryingLogId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{retryingLogId === log.id ? 'Retrying...' : 'Retry Sync'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {webhookModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Launchpad Webhook Payload Validator
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Test and validate an incoming Hoora Launchpad JSON payload against deduplication rules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWebhookModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleIngestWebhookTest} className="p-5 space-y-4 text-sm">
              {webhookError && (
                <div className="p-2.5 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {webhookError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Webhook JSON Payload
                </label>
                <textarea
                  rows={11}
                  value={webhookJson}
                  onChange={(e) => setWebhookJson(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setWebhookModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ingestingWebhook}
                  className="px-4 py-2 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {ingestingWebhook
                    ? 'Validating & Adding...'
                    : 'Validate & Queue Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
