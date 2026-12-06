import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  CheckCircle2,
  Info,
  Trash2,
  X,
} from 'lucide-react';
import { formatTimeShort } from '../lib/format.ts';
import type { Lang } from '../lib/i18n.ts';

export type AppAlertKind = 'success' | 'warning' | 'error' | 'info';
export type NotificationTargetTab = 'dashboard' | 'ledger' | 'approvals' | 'details';

export interface AppAlert {
  id: string;
  kind: AppAlertKind;
  title: string;
  message?: string;
  retailerId?: string;
  actionTab?: NotificationTargetTab;
  actionLabel?: string;
}

export interface NotificationItem extends AppAlert {
  createdAt: string;
  read: boolean;
}

interface NotificationCenterProps {
  alerts: AppAlert[];
  onDismiss: (id: string) => void;
  onSelectNotification?: (item: AppAlert) => void;
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  alerts,
  onDismiss,
  onSelectNotification,
}) => {
  if (alerts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="fixed top-16 right-4 z-50 w-[calc(100%-2rem)] max-w-sm space-y-2.5 pointer-events-none print:hidden"
    >
      {alerts.map((alert) => {
        const style =
          alert.kind === 'success'
            ? {
                box: 'bg-emerald-50 border-emerald-300 text-emerald-950',
                Icon: CheckCircle2,
                iconCls: 'text-emerald-700',
              }
            : alert.kind === 'warning'
              ? {
                  box: 'bg-amber-50 border-amber-300 text-amber-950',
                  Icon: AlertTriangle,
                  iconCls: 'text-amber-700',
                }
              : alert.kind === 'error'
                ? {
                    box: 'bg-red-50 border-red-300 text-red-950',
                    Icon: AlertCircle,
                    iconCls: 'text-red-700',
                  }
                : {
                    box: 'bg-white border-slate-300 text-slate-900',
                    Icon: Info,
                    iconCls: 'text-[#1D4ED8]',
                  };

        const Icon = style.Icon;
        const hasAction = Boolean(onSelectNotification && (alert.retailerId || alert.actionTab));

        return (
          <div
            key={alert.id}
            role={alert.kind === 'error' || alert.kind === 'warning' ? 'alert' : 'status'}
            className={`pointer-events-auto rounded-xl border px-4 py-3 shadow-lg flex items-start gap-3 ${style.box}`}
          >
            <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${style.iconCls}`} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold leading-snug">{alert.title}</div>
              {alert.message && (
                <p className="text-xs opacity-90 mt-0.5 leading-relaxed">{alert.message}</p>
              )}
              {hasAction && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectNotification?.(alert);
                    onDismiss(alert.id);
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 text-xs font-bold underline underline-offset-2 hover:opacity-80 cursor-pointer"
                >
                  <span>{alert.actionLabel ?? 'View'}</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(alert.id)}
              aria-label="Dismiss notification"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg opacity-70 hover:opacity-100 hover:bg-black/5 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

interface NotificationBellProps {
  lang: Lang;
  notifications: NotificationItem[];
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onSelectNotification: (item: NotificationItem) => void;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
  lang,
  notifications,
  onMarkRead,
  onMarkAllRead,
  onClearAll,
  onSelectNotification,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const hasCriticalUnread = notifications.some(
    (n) => !n.read && (n.kind === 'error' || n.kind === 'warning'),
  );

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-tour="notification-bell"
        onClick={() => setOpen((v) => !v)}
        aria-label={
          unreadCount > 0
            ? `${unreadCount} unread notifications`
            : lang === 'hi'
              ? 'Suchnayein dekhein'
              : 'View notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        title={lang === 'hi' ? 'Suchnayein / Alerts' : 'Notifications & Credit Alerts'}
        className={`relative inline-flex items-center justify-center min-h-[38px] min-w-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
          open
            ? 'border-[#1D4ED8] bg-blue-50 text-[#1D4ED8]'
            : hasCriticalUnread
              ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
        }`}
      >
        <Bell className={`w-4 h-4 ${hasCriticalUnread && !open ? 'text-amber-700' : ''}`} />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-md bg-red-600 text-white font-mono text-[10px] font-bold leading-[18px] text-center tabular-nums shadow-xs">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={lang === 'hi' ? 'Suchnayein' : 'Notifications'}
          className="fixed sm:absolute right-4 sm:right-0 top-16 sm:top-full sm:mt-2 z-50 w-[calc(100vw-2rem)] sm:w-96 rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'hi' ? 'Suchnayein & Alerts' : 'Notifications'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {unreadCount > 0
                  ? lang === 'hi'
                    ? `${unreadCount} nayi suchna`
                    : `${unreadCount} unread`
                  : lang === 'hi'
                    ? 'Sabhi suchnayein padh li gayi hain'
                    : 'All caught up'}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 min-h-[32px] px-2 py-1 rounded-md text-[11px] font-semibold text-[#1D4ED8] hover:bg-blue-50 cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'Sab Padha' : 'Mark read'}</span>
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  aria-label="Clear all notifications"
                  title={lang === 'hi' ? 'Sab saaf karein' : 'Clear all'}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="px-5 py-10 text-center space-y-1.5">
                <Bell className="w-6 h-6 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-700">
                  {lang === 'hi' ? 'Abhi koi alert nahi hai' : 'No notifications yet'}
                </p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {lang === 'hi'
                    ? 'Jab kisi dukaandar ki credit limit touch ya paar hogi to yahan turant alert dikhega.'
                    : 'You will be notified here immediately whenever a retailer reaches or crosses their credit limit.'}
                </p>
              </div>
            ) : (
              notifications.map((item) => {
                const style =
                  item.kind === 'error'
                    ? {
                        Icon: AlertCircle,
                        iconCls: 'text-red-600',
                        accent: item.read ? '' : 'border-l-4 border-l-red-600 bg-red-50/40',
                      }
                    : item.kind === 'warning'
                      ? {
                          Icon: AlertTriangle,
                          iconCls: 'text-amber-600',
                          accent: item.read ? '' : 'border-l-4 border-l-amber-500 bg-amber-50/50',
                        }
                      : item.kind === 'success'
                        ? {
                            Icon: CheckCircle2,
                            iconCls: 'text-emerald-600',
                            accent: item.read
                              ? ''
                              : 'border-l-4 border-l-emerald-600 bg-emerald-50/35',
                          }
                        : {
                            Icon: Info,
                            iconCls: 'text-[#1D4ED8]',
                            accent: item.read ? '' : 'border-l-4 border-l-[#1D4ED8] bg-blue-50/35',
                          };

                const Icon = style.Icon;
                const clickable = Boolean(item.retailerId || item.actionTab);

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onMarkRead(item.id);
                      if (clickable) {
                        onSelectNotification(item);
                        setOpen(false);
                      }
                    }}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors hover:bg-slate-50 cursor-pointer ${style.accent}`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${style.iconCls}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`text-xs leading-snug ${
                            item.read ? 'font-semibold text-slate-700' : 'font-bold text-slate-950'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {formatTimeShort(item.createdAt)}
                        </span>
                      </div>
                      {item.message && (
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                          {item.message}
                        </p>
                      )}
                      {clickable && (
                        <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8]">
                          <span>{item.actionLabel ?? (lang === 'hi' ? 'Dekhein' : 'View')}</span>
                          <ArrowRight className="w-3 h-3" />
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
