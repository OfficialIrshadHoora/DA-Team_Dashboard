import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  Inbox,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  MS_FORMS_OFFICIAL_URL,
  normalizeLaunchpadWebhookPayload,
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
  isUnassignedIncomingTask,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  TASK_TYPE_META,
} from '../utils/taskHelpers';

export interface IntegrationStatusSummary {
  msFormsWebhookConfigured: boolean;
  launchpadWebhookConfigured: boolean;
  pendingCount: number;
  lastWebhookAtMs: number;
  lastWebhookStatus: 'idle' | 'success' | 'duplicate' | 'failed';
  lastWebhookError: string;
}

interface IncomingRequestsProps {
  requests: IncomingAnalyticsRequest[];
  syncLogs: IntegrationSyncLog[];
  tasks: TaskItem[];
  members: TeamMember[];
  currentMember: TeamMember;
  isAdmin: boolean;
  readOnly?: boolean;
  integrationStatus: IntegrationStatusSummary;
  onCreateIncomingRequest: (payload: {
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
  }) => Promise<{ id: string; deduplicated: boolean }>;
  onViewMsFormsInAllTasks: () => void;
  onConvertRequestToTask: (request: IncomingAnalyticsRequest) => void;
  onDismissRequest: (requestId: string) => Promise<void>;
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

function getSafeExternalUrl(raw?: string): string | null {
  const val = (raw || '').trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Ignore invalid URL
  }
  return null;
}

export const IncomingRequests: React.FC<IncomingRequestsProps> = ({
  requests,
  syncLogs,
  tasks,
  isAdmin,
  readOnly = false,
  integrationStatus,
  onCreateIncomingRequest,
  onViewMsFormsInAllTasks,
  onConvertRequestToTask,
  onDismissRequest,
  onRecordSyncLog,
  onRetrySyncLog,
}) => {
  const [subTab, setSubTab] = useState<'launchpad' | 'microsoft_forms'>(
    'microsoft_forms'
  );
  const [statusFilter, setStatusFilter] = useState<'new' | 'all'>('new');

  // Launchpad webhook contract / manual payload tester modal
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [webhookJson, setWebhookJson] = useState(SAMPLE_WEBHOOK_JSON);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [ingestingWebhook, setIngestingWebhook] = useState(false);

  const [selectedResponseTask, setSelectedResponseTask] = useState<TaskItem | null>(
    null
  );

  const [copiedEndpoint, setCopiedEndpoint] = useState(false);
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);

  const visibleRequests = useMemo(() => {
    return requests.filter((r) =>
      statusFilter === 'new' ? r.status === 'new' : true
    );
  }, [requests, statusFilter]);

  const launchpadNewCount = useMemo(
    () => requests.filter((r) => r.status === 'new').length,
    [requests]
  );

  const msFormsTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.externalSource === 'microsoft_forms')
        .sort((a, b) => (b.submittedAtMs || b.createdAtMs) - (a.submittedAtMs || a.createdAtMs)),
    [tasks]
  );

  const msFormsPendingAssignmentCount = useMemo(
    () => msFormsTasks.filter((t) => isUnassignedIncomingTask(t)).length,
    [msFormsTasks]
  );

  const msFormsSyncedCount = msFormsTasks.length;

  const latestMsFormsLog = useMemo(
    () => syncLogs.find((l) => l.sourceSystem === 'microsoft_forms') || null,
    [syncLogs]
  );

  const msFormsLastSyncTimestamp = useMemo(() => {
    const logTime = latestMsFormsLog?.createdAtMs || 0;
    const webhookTime = integrationStatus.lastWebhookAtMs || 0;
    const latest = Math.max(logTime, webhookTime);
    return latest > 0 ? formatTimestamp(latest) : 'Awaiting first submission';
  }, [latestMsFormsLog, integrationStatus.lastWebhookAtMs]);

  const msFormsLastSyncLabel = useMemo(() => {
    if (latestMsFormsLog) {
      if (latestMsFormsLog.status === 'success') return 'Synced';
      if (latestMsFormsLog.status === 'partial') return 'Deduplicated';
      return 'Attention needed';
    }
    if (integrationStatus.lastWebhookStatus === 'success') return 'Synced';
    if (integrationStatus.lastWebhookStatus === 'duplicate') return 'Deduplicated';
    if (integrationStatus.lastWebhookStatus === 'failed') return 'Failed';
    return integrationStatus.msFormsWebhookConfigured
      ? 'Connected · Ready'
      : 'Webhook Secret Required';
  }, [latestMsFormsLog, integrationStatus]);

  const webhookEndpointUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhooks/microsoft-forms`
      : '/api/webhooks/microsoft-forms';

  const handleCopyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(webhookEndpointUrl);
      setCopiedEndpoint(true);
      window.setTimeout(() => setCopiedEndpoint(false), 2000);
    } catch {
      // Clipboard fallback ignored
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Incoming Analytics Requests &amp; Integration Hub
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Automated request intake via Microsoft Forms and Hoora Launchpad webhooks feeding directly into All Tasks.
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
            {launchpadNewCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 text-[10px] font-semibold bg-yellow-400 text-slate-950 rounded-full tabular-nums">
                {launchpadNewCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('microsoft_forms')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'microsoft_forms'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            <span>Microsoft Forms</span>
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
                  const safeTicketUrl = getSafeExternalUrl(req.ticketUrl);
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
                          {safeTicketUrl && (
                            <>
                              <span>·</span>
                              <a
                                href={safeTicketUrl}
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

      {subTab === 'microsoft_forms' && (
        <div className="space-y-5">
          <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="text-xs font-semibold text-amber-700 dark:text-yellow-400">
                Microsoft Forms · Automatic Response Feed
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Analytics &amp; Data Request Form – Hoora
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Every response submitted on the Microsoft Form automatically appears below and inside <strong>All Tasks</strong> tagged with <code className="font-mono">Source: Microsoft Form</code>.
              </p>
              <div className="text-xs text-slate-500 dark:text-slate-400 break-all">
                Form URL:{' '}
                <a
                  href={MS_FORMS_OFFICIAL_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-slate-800 dark:text-yellow-300 hover:underline"
                >
                  {MS_FORMS_OFFICIAL_URL}
                </a>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onViewMsFormsInAllTasks}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>View in All Tasks</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <a
                href={MS_FORMS_OFFICIAL_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Form</span>
              </a>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Total Requests Received
              </div>
              <div className="mt-1 text-2xl font-display font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {msFormsTasks.length}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Pending Assignment
              </div>
              <div className="mt-1 text-2xl font-display font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                {msFormsPendingAssignmentCount}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Successfully Synchronized
              </div>
              <div className="mt-1 text-2xl font-display font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {msFormsSyncedCount}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Last Sync Status
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {msFormsLastSyncLabel}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                {msFormsLastSyncTimestamp}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
            <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Microsoft Form Responses
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Only submitted form responses appear here and in All Tasks as unassigned requests ready to be allotted.
                  </p>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {msFormsTasks.length} response{msFormsTasks.length === 1 ? '' : 's'}
                </span>
              </div>

              {msFormsTasks.length === 0 ? (
                <div className="px-6 py-12 text-center space-y-2">
                  <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    Waiting for first form submission
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    As soon as someone submits the Microsoft Form and the webhook delivers it, the response will show up here and in <strong>All Tasks</strong> automatically.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
                  {msFormsTasks.map((task) => {
                    const priorityMeta = TASK_PRIORITY_META[task.priority];
                    const statusMeta = TASK_STATUS_META[task.status];
                    const unassigned = isUnassignedIncomingTask(task);
                    return (
                      <div
                        key={task.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                              {task.taskCode}
                            </span>
                            {task.externalTicketId && (
                              <span className="font-mono text-[11px] text-blue-700 dark:text-blue-300">
                                {task.externalTicketId}
                              </span>
                            )}
                            <span className={`font-semibold ${priorityMeta.textClass}`}>
                              · {priorityMeta.label}
                            </span>
                            <span className={`font-medium ${statusMeta.textClass}`}>
                              · {unassigned ? 'Unassigned' : statusMeta.label}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {task.title}
                          </div>
                          {task.description && (
                            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                              {task.description}
                            </p>
                          )}
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span>
                              From:{' '}
                              <strong className="text-slate-700 dark:text-slate-300">
                                {task.requesterName || 'Respondent'}
                              </strong>
                              {task.requesterTeam ? ` (${task.requesterTeam})` : ''}
                            </span>
                            <span>·</span>
                            <span>
                              Assignee:{' '}
                              <strong className="text-slate-700 dark:text-slate-300">
                                {task.assigneeName || 'Unassigned'}
                              </strong>
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {formatTimestamp(task.submittedAtMs || task.createdAtMs)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {task.submittedResponseSummary && (
                            <button
                              type="button"
                              onClick={() => setSelectedResponseTask(task)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Details</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={onViewMsFormsInAllTasks}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md cursor-pointer"
                          >
                            <span>All Tasks</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xs">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Automatic Webhook Connection
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Point your form automation (Power Automate, Zapier, Make, or Google Apps Script) to this POST endpoint so submitted responses appear here automatically with no manual import.
                </p>
              </div>

              {!integrationStatus.msFormsWebhookConfigured ? (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Webhook Secret Not Active Here</div>
                    <div className="mt-0.5">
                      Set <code className="font-mono">MS_FORMS_WEBHOOK_SECRET</code> in your hosting environment variables and redeploy to accept incoming form submissions.
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Webhook endpoint active &amp; secret-protected
                    {integrationStatus.pendingCount > 0
                      ? ` (${integrationStatus.pendingCount} queued)`
                      : ''}
                    .
                  </span>
                </div>
              )}

              {integrationStatus.lastWebhookStatus === 'failed' &&
                integrationStatus.lastWebhookError && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{integrationStatus.lastWebhookError}</span>
                  </div>
                )}

              <div className="space-y-1.5 text-xs">
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  Webhook Endpoint (POST)
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-2.5 py-1.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
                    {webhookEndpointUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyEndpoint()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    title="Copy webhook URL"
                  >
                    {copiedEndpoint ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedEndpoint ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Required header: <code className="font-mono">x-webhook-secret</code> · Custom form question headers are mapped automatically and duplicate submissions are ignored.
                </div>
              </div>
            </div>
          </div>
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
            No integration sync events recorded yet. Microsoft Forms submissions and Hoora Launchpad webhook events appear here with retry support.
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

              const sourceLabel =
                log.sourceSystem === 'microsoft_forms'
                  ? 'Microsoft Forms'
                  : log.sourceSystem === 'hoora_launchpad'
                    ? 'Hoora Launchpad'
                    : 'External Sync';

              const canRetry =
                !readOnly &&
                log.status !== 'success' &&
                (log.sourceSystem === 'microsoft_forms' ||
                  log.sourceSystem === 'hoora_launchpad') &&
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
                        {sourceLabel}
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

      {selectedResponseTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg overflow-hidden shadow-xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  {selectedResponseTask.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Microsoft Form Response · {selectedResponseTask.externalTicketId || selectedResponseTask.taskCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedResponseTask(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200">
                {selectedResponseTask.submittedResponseSummary}
              </pre>
            </div>
            <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSelectedResponseTask(null)}
                className="px-4 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedResponseTask(null);
                  onViewMsFormsInAllTasks();
                }}
                className="inline-flex items-center gap-1 px-4 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md cursor-pointer"
              >
                <span>Open in All Tasks</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
