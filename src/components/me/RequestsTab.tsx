import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CalendarOff,
  ChevronRight,
  Clock,
  FileText,
  RefreshCw,
} from 'lucide-react';
import { clsx } from 'clsx';
import { LEAVE_STATUS_CONFIG } from '../../lib/leaveService';
import { MyRequestsBundle, UnifiedRequestCategory, UnifiedRequestItem } from './types';

type RequestsFilter = 'all' | UnifiedRequestCategory;

interface RequestsTabProps {
  requestsBundle: MyRequestsBundle;
  unifiedRequests: UnifiedRequestItem[];
  onRefresh: () => void;
  onRetrySource: (source: UnifiedRequestCategory) => void;
  onOpenRequestModal: (category: UnifiedRequestCategory) => void;
}

const FILTER_OPTIONS: Array<{ key: RequestsFilter; label: string }> = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'leave', label: 'ลา' },
  { key: 'ot', label: 'OT' },
  { key: 'advance', label: 'เบิกเงิน' },
];

const CATEGORY_META: Record<
  UnifiedRequestCategory,
  {
    icon: React.ComponentType<{ className?: string }>;
    iconBoxClass: string;
    badgeClass: string;
    label: string;
  }
> = {
  leave: {
    icon: CalendarOff,
    iconBoxClass: 'bg-teal-50 dark:bg-teal-950/70 text-teal-600 dark:text-teal-400',
    badgeClass:
      'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    label: 'ใบลา',
  },
  ot: {
    icon: Clock,
    iconBoxClass: 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
    label: 'OT',
  },
  advance: {
    icon: Banknote,
    iconBoxClass: 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    label: 'เบิกเงินล่วงหน้า',
  },
};

export function RequestsTab({
  requestsBundle,
  unifiedRequests,
  onRefresh,
  onRetrySource,
  onOpenRequestModal,
}: RequestsTabProps) {
  const [filter, setFilter] = useState<RequestsFilter>('all');

  const isAnyLoading =
    requestsBundle.leave.loading || requestsBundle.ot.loading || requestsBundle.advance.loading;

  const filteredItems = useMemo(() => {
    if (filter === 'all') return unifiedRequests;
    return unifiedRequests.filter((item) => item.category === filter);
  }, [unifiedRequests, filter]);

  const counts = useMemo(
    () => ({
      all: unifiedRequests.length,
      leave: requestsBundle.leave.items.length,
      ot: requestsBundle.ot.items.length,
      advance: requestsBundle.advance.items.length,
    }),
    [
      unifiedRequests.length,
      requestsBundle.leave.items.length,
      requestsBundle.ot.items.length,
      requestsBundle.advance.items.length,
    ]
  );

  // Determine relevant errors for current filter
  const visibleErrors = useMemo(() => {
    const list: Array<{ source: UnifiedRequestCategory; label: string; message: string }> = [];
    if ((filter === 'all' || filter === 'leave') && requestsBundle.leave.error) {
      list.push({ source: 'leave', label: 'ใบลา', message: requestsBundle.leave.error });
    }
    if ((filter === 'all' || filter === 'ot') && requestsBundle.ot.error) {
      list.push({ source: 'ot', label: 'OT', message: requestsBundle.ot.error });
    }
    if ((filter === 'all' || filter === 'advance') && requestsBundle.advance.error) {
      list.push({
        source: 'advance',
        label: 'เบิกเงินล่วงหน้า',
        message: requestsBundle.advance.error,
      });
    }
    return list;
  }, [filter, requestsBundle]);

  const isFilterLoading =
    filter === 'all'
      ? isAnyLoading
      : filter === 'leave'
      ? requestsBundle.leave.loading
      : filter === 'ot'
      ? requestsBundle.ot.loading
      : requestsBundle.advance.loading;

  // True when every source included in the current filter failed (so we must NOT show "0 items / empty")
  const allRelevantSourcesFailed =
    filter === 'all'
      ? Boolean(
          requestsBundle.leave.error &&
            requestsBundle.ot.error &&
            requestsBundle.advance.error
        )
      : filter === 'leave'
      ? Boolean(requestsBundle.leave.error)
      : filter === 'ot'
      ? Boolean(requestsBundle.ot.error)
      : Boolean(requestsBundle.advance.error);

  const hasErrorForTab = (key: RequestsFilter) => {
    if (key === 'all') {
      return Boolean(
        requestsBundle.leave.error || requestsBundle.ot.error || requestsBundle.advance.error
      );
    }
    return Boolean(requestsBundle[key].error);
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-2xs space-y-4">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              คำขอทั้งหมดของฉัน
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              แตะรายการเพื่อเปิดดูรายละเอียดหรือจัดการในหน้าต่างของเรื่องนั้น
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isAnyLoading}
          className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60 shrink-0"
        >
          <RefreshCw className={clsx('w-3.5 h-3.5', isAnyLoading && 'animate-spin')} />
          <span>รีเฟรช</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-4 gap-1.5 sm:flex sm:items-center sm:flex-wrap sm:gap-2">
        {FILTER_OPTIONS.map((opt) => {
          const isSelected = filter === opt.key;
          const errored = hasErrorForTab(opt.key);
          const countVal = counts[opt.key];

          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => setFilter(opt.key)}
              className={clsx(
                'px-2 sm:px-3.5 py-2 rounded-xl text-xs font-bold border transition flex items-center justify-center gap-1 cursor-pointer min-w-0',
                isSelected
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-700'
              )}
            >
              <span className="truncate">{opt.label}</span>
              {errored ? (
                <span
                  className={clsx(
                    'w-1.5 h-1.5 rounded-full shrink-0',
                    isSelected ? 'bg-amber-300' : 'bg-rose-500'
                  )}
                  title="มีบางรายการโหลดไม่สำเร็จ"
                />
              ) : (
                <span
                  className={clsx(
                    'px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums shrink-0',
                    isSelected
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  )}
                >
                  {countVal}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Per-source Error Alerts */}
      {visibleErrors.length > 0 && (
        <div className="space-y-2">
          {visibleErrors.map((err) => (
            <div
              key={err.source}
              className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span className="font-semibold break-words">
                  {err.label}: {err.message}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onRetrySource(err.source)}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
              >
                โหลดใหม่
              </button>
            </div>
          ))}
        </div>
      )}

      {/* List */}
      {isFilterLoading && filteredItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-indigo-500" />
          <span>กำลังโหลดรายการคำขอของคุณ...</span>
        </div>
      ) : allRelevantSourcesFailed ? null : filteredItems.length === 0 ? (
        <div className="py-10 text-center space-y-1">
          <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
            ยังไม่มีรายการคำขอในหมวดนี้
          </p>
          <p className="text-xs text-slate-400">
            กดปุ่ม ขอลา, ขอ OT หรือ เบิกล่วงหน้า ด้านบนเพื่อส่งคำขอใหม่
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredItems.map((item) => {
            const meta = CATEGORY_META[item.category];
            const Icon = meta.icon;
            const statusCfg = LEAVE_STATUS_CONFIG[item.status];

            return (
              <button
                key={`${item.category}-${item.id}`}
                type="button"
                onClick={() => onOpenRequestModal(item.category)}
                className="w-full p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 hover:bg-indigo-50/50 dark:hover:bg-slate-800/80 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 text-left transition cursor-pointer group"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={clsx(
                      'p-2 rounded-xl shrink-0 mt-0.5',
                      meta.iconBoxClass
                    )}
                  >
                    <Icon className="w-4 h-4" />
                  </span>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span
                          className={clsx(
                            'px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0',
                            meta.badgeClass
                          )}
                        >
                          {item.title}
                        </span>
                        <span
                          className={clsx(
                            'px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0',
                            statusCfg.badgeClass
                          )}
                        >
                          {statusCfg.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                          {item.quantityLabel}
                        </span>
                        <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:text-indigo-500 transition" />
                      </div>
                    </div>

                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                      <span>{item.dateLabel}</span>
                      {item.subtitle && (
                        <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          · {item.subtitle}
                        </span>
                      )}
                    </div>

                    {item.reason && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 break-words">
                        เหตุผล: {item.reason}
                      </p>
                    )}

                    {(item.status === 'rejected' || item.status === 'cancelled') && (
                      <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 text-[11px] text-rose-700 dark:text-rose-300 font-semibold break-words">
                        {item.status === 'rejected' ? 'เหตุผลที่ไม่อนุมัติ: ' : 'เหตุผลที่ยกเลิก: '}
                        {item.rejectReason || 'ไม่ระบุเหตุผล'}
                      </div>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
