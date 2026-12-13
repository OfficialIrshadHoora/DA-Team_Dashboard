import React, { useEffect, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { WorkspaceSettings } from '../types';

interface TatSettingsModalProps {
  isOpen: boolean;
  settings: WorkspaceSettings;
  isAdmin: boolean;
  onClose: () => void;
  onSave: (next: {
    warningMinutesBeforeDeadline: number;
    escalationHoursOverdue: number;
    enableTatNotifications: boolean;
    enableEscalationAlerts: boolean;
    escalateHighPriorityOnly: boolean;
  }) => Promise<void>;
}

export const TatSettingsModal: React.FC<TatSettingsModalProps> = ({
  isOpen,
  settings,
  isAdmin,
  onClose,
  onSave,
}) => {
  const [warningMinutes, setWarningMinutes] = useState(
    settings.warningMinutesBeforeDeadline
  );
  const [escalationHours, setEscalationHours] = useState(
    settings.escalationHoursOverdue
  );
  const [enableTatNotifications, setEnableTatNotifications] = useState(
    settings.enableTatNotifications
  );
  const [enableEscalationAlerts, setEnableEscalationAlerts] = useState(
    settings.enableEscalationAlerts
  );
  const [escalateHighPriorityOnly, setEscalateHighPriorityOnly] = useState(
    settings.escalateHighPriorityOnly
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setWarningMinutes(settings.warningMinutesBeforeDeadline);
    setEscalationHours(settings.escalationHoursOverdue);
    setEnableTatNotifications(settings.enableTatNotifications);
    setEnableEscalationAlerts(settings.enableEscalationAlerts);
    setEscalateHighPriorityOnly(settings.escalateHighPriorityOnly);
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    try {
      await onSave({
        warningMinutesBeforeDeadline: Number(warningMinutes) || 60,
        escalationHoursOverdue: Number(escalationHours) || 2,
        enableTatNotifications,
        enableEscalationAlerts,
        escalateHighPriorityOnly,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                TAT Thresholds &amp; Escalation Rules
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAdmin
                  ? 'Configure automatic TAT reminders and overdue escalation alerts.'
                  : 'View current workspace TAT monitoring thresholds (Admin managed).'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Approaching Deadline Warning (minutes before TAT)
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {[30, 60, 120, 240].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  disabled={!isAdmin}
                  onClick={() => setWarningMinutes(mins)}
                  className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                    warningMinutes === mins
                      ? 'bg-yellow-400 border-yellow-500 text-slate-950 font-semibold'
                      : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  } disabled:opacity-60`}
                >
                  {mins >= 60 ? `${mins / 60}h` : `${mins}m`}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={5}
              max={1440}
              disabled={!isAdmin}
              value={warningMinutes}
              onChange={(e) => setWarningMinutes(Number(e.target.value))}
              className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md tabular-nums focus:border-yellow-500 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Escalation Threshold (hours overdue)
            </label>
            <input
              type="number"
              min={1}
              max={168}
              disabled={!isAdmin}
              value={escalationHours}
              onChange={(e) => setEscalationHours(Number(e.target.value))}
              className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md tabular-nums focus:border-yellow-500 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div className="space-y-2.5 pt-1">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-xs text-slate-700 dark:text-slate-300">
                Notify Resource &amp; Admin for approaching/overdue TAT
              </span>
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={enableTatNotifications}
                onChange={(e) => setEnableTatNotifications(e.target.checked)}
                className="w-4 h-4 accent-yellow-500"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-xs text-slate-700 dark:text-slate-300">
                Send Admin Escalation Alerts when threshold crossed
              </span>
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={enableEscalationAlerts}
                onChange={(e) => setEnableEscalationAlerts(e.target.checked)}
                className="w-4 h-4 accent-yellow-500"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-xs text-slate-700 dark:text-slate-300">
                Escalate High priority tasks only
              </span>
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={escalateHighPriorityOnly}
                onChange={(e) => setEscalateHighPriorityOnly(e.target.checked)}
                className="w-4 h-4 accent-yellow-500"
              />
            </label>
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {isAdmin ? 'Cancel' : 'Close'}
            </button>
            {isAdmin && (
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save TAT Rules'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
