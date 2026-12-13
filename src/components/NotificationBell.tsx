import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  ShieldCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { AppNotification, NotificationType } from '../types';
import { formatTimestamp } from '../utils/taskHelpers';

interface NotificationBellProps {
  notifications: AppNotification[];
  readOnly?: boolean;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onSelectNotification: (notification: AppNotification) => void;
}

type NotificationTab = 'all' | 'unread' | 'approvals' | 'deadlines' | 'team';

const TYPE_META: Record<
  NotificationType,
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  approval_requested: {
    label: 'Approval',
    badgeClass: 'text-amber-700 dark:text-yellow-300 bg-amber-50 dark:bg-yellow-400/10 border-amber-200 dark:border-yellow-500/30',
    icon: <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-yellow-400 shrink-0" />,
  },
  request_approved: {
    label: 'Approved',
    badgeClass: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900',
    icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />,
  },
  request_rejected: {
    label: 'Rejected',
    badgeClass: 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900',
    icon: <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />,
  },
  task_assigned: {
    label: 'Assigned',
    badgeClass: 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
    icon: <Bell className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />,
  },
  deadline_approaching: {
    label: 'Due Soon',
    badgeClass: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900',
    icon: <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />,
  },
  task_overdue: {
    label: 'Overdue',
    badgeClass: 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900',
    icon: <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />,
  },
  priority_escalated: {
    label: 'Escalated',
    badgeClass: 'text-red-800 dark:text-red-200 bg-red-100 dark:bg-red-950/70 border-red-300 dark:border-red-800',
    icon: <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />,
  },
  task_completed: {
    label: 'Completed',
    badgeClass: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900',
    icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />,
  },
  team_invitation: {
    label: 'Team',
    badgeClass: 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-900',
    icon: <UserPlus className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />,
  },
};

export const NotificationBell: React.FC<NotificationBellProps> = ({
  notifications,
  readOnly = false,
  onMarkRead,
  onMarkAllRead,
  onSelectNotification,
}) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<NotificationTab>('all');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (tab === 'unread') return !n.read;
      if (tab === 'approvals') {
        return (
          n.type === 'approval_requested' ||
          n.type === 'request_approved' ||
          n.type === 'request_rejected'
        );
      }
      if (tab === 'deadlines') {
        return (
          n.type === 'deadline_approaching' ||
          n.type === 'task_overdue' ||
          n.type === 'priority_escalated'
        );
      }
      if (tab === 'team') {
        return (
          n.type === 'task_assigned' ||
          n.type === 'task_completed' ||
          n.type === 'team_invitation'
        );
      }
      return true;
    });
  }, [notifications, tab]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="relative p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        aria-label="Notification Center"
        title="Notification Center"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-yellow-400 text-slate-950 text-[10px] font-bold flex items-center justify-center tabular-nums border border-white dark:border-slate-950">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-[420px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Notification Center
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Approvals, assignments, TAT deadlines &amp; escalations
              </p>
            </div>
            {unreadCount > 0 && !readOnly && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>

          <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex items-center gap-1 overflow-x-auto">
            {(
              [
                ['all', 'All'],
                ['unread', `Unread (${unreadCount})`],
                ['approvals', 'Approvals'],
                ['deadlines', 'TAT & Overdue'],
                ['team', 'Team'],
              ] as Array<[NotificationTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  tab === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filteredNotifications.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {notifications.length === 0
                  ? 'No notifications yet. Assignees are notified only after Admin approval.'
                  : 'No notifications in this category.'}
              </div>
            ) : (
              filteredNotifications.map((n) => {
                const meta = TYPE_META[n.type] || TYPE_META.task_assigned;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      if (!n.read && !readOnly) onMarkRead(n.id);
                      onSelectNotification(n);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer ${
                      !n.read
                        ? 'bg-yellow-50/60 dark:bg-yellow-400/5'
                        : 'bg-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug min-w-0">
                        {meta.icon}
                        <span className="truncate">{n.title}</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                        {n.taskCode}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed pl-5">
                      {n.message}
                    </p>
                    <div className="mt-1.5 pl-5 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span>{formatTimestamp(n.createdAtMs)}</span>
                      </div>
                      {!n.read && (
                        <span className="font-semibold text-amber-600 dark:text-yellow-400">
                          Unread
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
