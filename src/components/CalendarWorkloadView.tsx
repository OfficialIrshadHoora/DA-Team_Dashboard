import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Users } from 'lucide-react';
import { TaskItem, TeamMember, WorkspaceSettings } from '../types';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  formatDeadline,
  getInitials,
  getManagementMemberIds,
  getOperationalMembers,
  isOfficialTask,
  isTaskApproachingDeadline,
  isTaskOverdue,
  resolveHistoricalMemberName,
  ROLE_META,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
} from '../utils/taskHelpers';

interface CalendarWorkloadViewProps {
  tasks: TaskItem[];
  members: TeamMember[];
  settings?: WorkspaceSettings;
  selectedMemberId: string;
  onSelectMemberTasks: (memberId: string) => void;
  onOpenTask?: (task: TaskItem) => void;
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export const CalendarWorkloadView: React.FC<CalendarWorkloadViewProps> = ({
  tasks,
  members,
  settings = DEFAULT_WORKSPACE_SETTINGS,
  selectedMemberId,
  onSelectMemberTasks,
  onOpenTask,
}) => {
  const [cursorDate, setCursorDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [selectedDay, setSelectedDay] = useState<string>(() => dayKey(new Date()));
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const todayStr = dayKey(new Date(nowMs));

  const operationalMembers = useMemo(() => getOperationalMembers(members), [members]);
  const managementIds = useMemo(() => getManagementMemberIds(members), [members]);

  const officialTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          isOfficialTask(t) &&
          !managementIds.has(t.assigneeId) &&
          (selectedMemberId === 'all' || t.assigneeId === selectedMemberId)
      ),
    [tasks, managementIds, selectedMemberId]
  );

  const tasksByDay = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    officialTasks.forEach((t) => {
      if (!t.tatDeadlineMs) return;
      const key = dayKey(new Date(t.tatDeadlineMs));
      const arr = map.get(key) || [];
      arr.push(t);
      map.set(key, arr);
    });
    return map;
  }, [officialTasks]);

  const calendarDays = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ date: Date; inMonth: boolean; key: string }> = [];

    for (let i = firstDayOfWeek - 1; i >= 0; i -= 1) {
      const d = new Date(year, month, -i);
      cells.push({ date: d, inMonth: false, key: dayKey(d) });
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const d = new Date(year, month, day);
      cells.push({ date: d, inMonth: true, key: dayKey(d) });
    }
    while (cells.length % 7 !== 0) {
      const last = cells[cells.length - 1].date;
      const next = new Date(last);
      next.setDate(last.getDate() + 1);
      cells.push({ date: next, inMonth: false, key: dayKey(next) });
    }
    return cells;
  }, [cursorDate]);

  const selectedDayTasks = useMemo(() => {
    const list = tasksByDay.get(selectedDay) || [];
    return [...list].sort((a, b) => a.tatDeadlineMs - b.tatDeadlineMs);
  }, [tasksByDay, selectedDay]);

  const upcomingDeadlines = useMemo(() => {
    const endOfWeekMs = nowMs + 7 * 86400000;
    return officialTasks
      .filter(
        (t) =>
          t.status !== 'completed' &&
          (isTaskOverdue(t, nowMs) || t.tatDeadlineMs <= endOfWeekMs)
      )
      .sort((a, b) => a.tatDeadlineMs - b.tatDeadlineMs)
      .slice(0, 10);
  }, [officialTasks, nowMs]);

  const workloadRows = useMemo(() => {
    const weekEndMs = nowMs + 7 * 86400000;
    return operationalMembers.map((member) => {
      const mine = tasks.filter(
        (t) => isOfficialTask(t) && t.assigneeId === member.id
      );
      const open = mine.filter((t) => t.status !== 'completed');
      const dueToday = open.filter(
        (t) => dayKey(new Date(t.tatDeadlineMs)) === todayStr
      ).length;
      const dueWeek = open.filter((t) => t.tatDeadlineMs <= weekEndMs).length;
      const overdue = open.filter((t) => isTaskOverdue(t, nowMs)).length;
      const highPriority = open.filter((t) => t.priority === 'high').length;
      return {
        member,
        openCount: open.length,
        dueToday,
        dueWeek,
        overdue,
        highPriority,
      };
    });
  }, [operationalMembers, tasks, nowMs, todayStr]);

  const maxOpenLoad = Math.max(1, ...workloadRows.map((w) => w.openCount));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Calendar &amp; Team Workload Management
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Monthly deadline schedule, upcoming TAT alerts, and active task workload per analyst.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setCursorDate(
                (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1)
              )
            }
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Previous month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="px-3 py-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100 min-w-[140px] text-center">
            {cursorDate.toLocaleDateString('en-US', {
              month: 'long',
              year: 'numeric',
            })}
          </div>
          <button
            type="button"
            onClick={() =>
              setCursorDate(
                (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1)
              )
            }
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Next month"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const now = new Date();
              setCursorDate(new Date(now.getFullYear(), now.getMonth(), 1));
              setSelectedDay(dayKey(now));
            }}
            className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors cursor-pointer"
          >
            Today
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
        <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-2 px-2 text-center">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800">
            {calendarDays.map((cell) => {
              const dayTasks = tasksByDay.get(cell.key) || [];
              const isSelected = selectedDay === cell.key;
              const isToday = cell.key === todayStr;

              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => setSelectedDay(cell.key)}
                  className={`min-h-[82px] p-1.5 text-left align-top flex flex-col justify-between transition-colors cursor-pointer ${
                    !cell.inMonth
                      ? 'bg-slate-50/50 dark:bg-slate-950/40 text-slate-400 dark:text-slate-600'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  } ${
                    isSelected
                      ? 'ring-2 ring-inset ring-yellow-400 bg-yellow-50/40 dark:bg-yellow-400/10'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span
                      className={`text-xs font-semibold tabular-nums ${
                        isToday
                          ? 'px-1.5 py-0.5 rounded bg-yellow-400 text-slate-950'
                          : cell.inMonth
                            ? 'text-slate-800 dark:text-slate-200'
                            : 'text-slate-400 dark:text-slate-600'
                      }`}
                    >
                      {cell.date.getDate()}
                    </span>
                    {dayTasks.length > 0 && (
                      <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 tabular-nums">
                        {dayTasks.length}
                      </span>
                    )}
                  </div>

                  <div className="mt-1 space-y-1 w-full">
                    {dayTasks.slice(0, 2).map((t) => {
                      const overdue = isTaskOverdue(t, nowMs);
                      const completed = t.status === 'completed';
                      return (
                        <div
                          key={t.id}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium truncate border ${
                            completed
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900 line-through'
                              : overdue
                                ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900'
                                : t.priority === 'high'
                                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-900'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                          title={`${t.taskCode} · ${t.title} (${resolveHistoricalMemberName(
                            t.assigneeId,
                            t.assigneeName,
                            members
                          )})`}
                        >
                          {t.taskCode} {t.title}
                        </div>
                      );
                    })}
                    {dayTasks.length > 2 && (
                      <div className="text-[10px] text-slate-400 dark:text-slate-500 font-medium pl-1">
                        +{dayTasks.length - 2} more
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <CalendarDays className="w-4 h-4 text-slate-500" />
                <span>Deadlines on {selectedDay}</span>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">
                {selectedDayTasks.length}
              </span>
            </div>

            {selectedDayTasks.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No task deadlines scheduled for this date.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {selectedDayTasks.map((t) => {
                  const overdue = isTaskOverdue(t, nowMs);
                  const approaching = isTaskApproachingDeadline(
                    t,
                    settings.warningMinutesBeforeDeadline,
                    nowMs
                  );
                  return (
                    <div
                      key={t.id}
                      onClick={() => onOpenTask?.(t)}
                      className={`p-3 space-y-1 ${
                        onOpenTask ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-slate-400 tabular-nums">
                          {t.taskCode}
                        </span>
                        <span className={`font-semibold ${TASK_PRIORITY_META[t.priority].textClass}`}>
                          {TASK_PRIORITY_META[t.priority].label}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {t.title}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {resolveHistoricalMemberName(
                            t.assigneeId,
                            t.assigneeName,
                            members
                          )}
                        </span>
                        <span
                          className={
                            overdue
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : approaching
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : TASK_STATUS_META[t.status].textClass
                          }
                        >
                          {overdue
                            ? 'Overdue'
                            : approaching
                              ? 'Due Soon'
                              : TASK_STATUS_META[t.status].label}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Clock className="w-4 h-4 text-amber-600 dark:text-yellow-400" />
              <span>Upcoming &amp; Overdue (7 Days)</span>
            </div>
            {upcomingDeadlines.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                All upcoming deadlines are clear.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {upcomingDeadlines.map((t) => {
                  const overdue = isTaskOverdue(t, nowMs);
                  return (
                    <div key={t.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {t.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {resolveHistoricalMemberName(
                            t.assigneeId,
                            t.assigneeName,
                            members
                          )}{' '}
                          · {t.taskCode}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 tabular-nums font-medium ${
                          overdue
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {formatDeadline(t.tatDeadlineMs)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center gap-2">
          <Users className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Daily &amp; Weekly Team Workload Distribution
          </h3>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {workloadRows.map((w) => {
            const pct = Math.round((w.openCount / maxOpenLoad) * 100);
            return (
              <div
                key={w.member.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
              >
                <button
                  type="button"
                  onClick={() => onSelectMemberTasks(w.member.id)}
                  className="flex items-center gap-2.5 min-w-[180px] text-left group cursor-pointer"
                >
                  <span className="w-7 h-7 rounded bg-yellow-100 dark:bg-yellow-400/20 border border-yellow-300/70 dark:border-yellow-500/30 text-slate-900 dark:text-yellow-300 text-xs font-semibold flex items-center justify-center shrink-0">
                    {getInitials(w.member.name)}
                  </span>
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:underline">
                      {w.member.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {ROLE_META[w.member.role]?.label || w.member.role}
                    </div>
                  </div>
                </button>

                <div className="flex-1 min-w-[180px] max-w-md">
                  <div className="flex items-center justify-between text-xs mb-1 text-slate-600 dark:text-slate-400 tabular-nums">
                    <span>{w.openCount} active open task(s)</span>
                    <span>{w.highPriority} high priority</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        w.overdue > 0 ? 'bg-red-500' : 'bg-yellow-400'
                      }`}
                      style={{ width: `${Math.max(w.openCount > 0 ? 8 : 0, pct)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-5 text-xs tabular-nums shrink-0">
                  <div className="text-right">
                    <div className="text-slate-400">Due Today</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {w.dueToday}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-slate-400">Next 7d</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {w.dueWeek}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-slate-400">Overdue</div>
                    <div
                      className={`font-semibold ${
                        w.overdue > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {w.overdue}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
