import React from 'react';
import { Bell, CheckCheck, ClipboardList } from 'lucide-react';
import { markAllNotificationsRead, markNotificationRead } from '../services/firestoreService';
import { formatDateTime } from '../lib/format';
import { useAuth } from '../lib/authContext';
import type { ActivityLog, AppNotification } from '../types';

interface ActivityLogViewProps {
  notifications: AppNotification[];
  activityLogs: ActivityLog[];
}

const ADMIN_ONLY_LOG_KEYWORDS = /dollar|rate|profit|buying|selling|pricing/i;

export const ActivityLogView: React.FC<ActivityLogViewProps> = ({ notifications, activityLogs }) => {
  const { isStrictAdmin } = useAuth();
  const unreadIds = notifications.filter((n) => !n.isRead).map((n) => n.id);
  const visibleLogs = isStrictAdmin
    ? activityLogs
    : activityLogs.filter(
        (log) =>
          log.targetType !== 'workspace_settings' &&
          log.targetType !== 'dollar_purchases' &&
          !ADMIN_ONLY_LOG_KEYWORDS.test(log.action || '') &&
          !ADMIN_ONLY_LOG_KEYWORDS.test(log.details || '')
      );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
          Notifications &amp; Activity Log
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Real-time alerts for spending limits, campaign state changes, API syncs, and permanent admin audit records.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Notifications */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Notifications</h3>
            </div>
            {unreadIds.length > 0 && (
              <button
                type="button"
                onClick={() => markAllNotificationsRead(unreadIds)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read ({unreadIds.length})
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">No notifications yet.</p>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => !n.isRead && markNotificationRead(n.id)}
                  className={`py-3.5 px-3 flex items-start justify-between gap-3 cursor-pointer rounded-xl transition-colors ${
                    n.isRead
                      ? 'opacity-75 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      : 'bg-blue-50/50 dark:bg-blue-950/35 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">{n.title}</div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                      {formatDateTime(n.createdAt)}
                    </div>
                  </div>
                  {!n.isRead && (
                    <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 shrink-0">Unread</span>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Admin Activity Log */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
          <div className="flex items-center gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
            <ClipboardList className="h-4 w-4 text-slate-700 dark:text-slate-300" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Admin Activity Audit Log</h3>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
            {visibleLogs.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                No activity events recorded yet.
              </p>
            ) : (
              visibleLogs.map((log) => (
                <div key={log.id} className="py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">{log.action}</span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-blue-700 dark:text-blue-400">{log.targetName}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{log.details}</p>
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">By {log.actorEmail}</div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
