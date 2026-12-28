import React, { useMemo } from 'react';
import {
  AlertCircle,
  Banknote,
  Briefcase,
  CalendarCheck,
  CalendarOff,
  ChevronRight,
  Clock,
  FileText,
  RefreshCw,
} from 'lucide-react';
import { clsx } from 'clsx';
import { HRProfile, ShiftTemplate } from '../../types';
import { OTCycleInfo, getOTCycleFromDate } from '../../lib/otUtils';
import {
  LEAVE_STATUS_CONFIG,
  LEAVE_TYPES,
  LEAVE_TYPE_ORDER,
  countUsedLeaveDaysByYear,
  formatLocalDateISO,
  formatThaiDateShort,
  parseLocalDate,
} from '../../lib/leaveService';
import {
  SPECIAL_DAYS_CONFIG,
  ScheduleDayCol,
  THAI_WEEKDAY_NAMES,
} from '../../lib/shiftScheduleService';
import { MyRequestsBundle, UnifiedRequestItem } from './types';

interface OverviewTabProps {
  employeeId: string;
  hrProfile: HRProfile;
  tenureText: string;
  currentCycle: OTCycleInfo;
  cycleDays: ScheduleDayCol[];
  myShiftsMap: Record<string, string>;
  nextCycleShiftsMap: Record<string, string>;
  nextCycleDays: ScheduleDayCol[];
  shiftTemplates: ShiftTemplate[];
  loadingSchedule: boolean;
  scheduleError: string | null;
  requestsBundle: MyRequestsBundle;
  unifiedRequests: UnifiedRequestItem[];
  onRetryAll: () => void;
  onGoToRequestsTab: () => void;
  onOpenRequestModal: (category: 'leave' | 'ot' | 'advance') => void;
  onOpenShiftModal: () => void;
}

const REQUEST_CATEGORY_STYLE: Record<
  'leave' | 'ot' | 'advance',
  { label: string; badgeClass: string; iconBg: string }
> = {
  leave: {
    label: 'ลางาน',
    badgeClass:
      'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    iconBg: 'bg-teal-50 dark:bg-teal-950/70 text-teal-600 dark:text-teal-400',
  },
  ot: {
    label: 'OT',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
    iconBg: 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400',
  },
  advance: {
    label: 'เบิกเงิน',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    iconBg: 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400',
  },
};

export function OverviewTab({
  employeeId,
  hrProfile,
  tenureText,
  currentCycle,
  cycleDays,
  myShiftsMap,
  nextCycleShiftsMap,
  nextCycleDays,
  shiftTemplates,
  loadingSchedule,
  scheduleError,
  requestsBundle,
  unifiedRequests,
  onRetryAll,
  onGoToRequestsTab,
  onOpenRequestModal,
  onOpenShiftModal,
}: OverviewTabProps) {
  const todayStr = useMemo(() => formatLocalDateISO(new Date()), []);
  const currentYear = useMemo(() => new Date().getFullYear(), []);

  const templateMap = useMemo(() => {
    const map = new Map<string, ShiftTemplate>();
    shiftTemplates.forEach((t) => map.set(t.id, t));
    return map;
  }, [shiftTemplates]);

  // Card 1: กะวันนี้ & วันหยุดครั้งหน้า
  const todayShiftInfo = useMemo(() => {
    const val = myShiftsMap[todayStr] || '';
    const hasAnyShiftInCycle = Object.values(myShiftsMap).some((v) => Boolean(v));

    let mainLabel = 'ยังไม่จัดกะ';
    let timeLabel: string | null = null;
    let isUnscheduled = false;
    let accentClass = 'text-slate-500 dark:text-slate-400';

    if (!val) {
      isUnscheduled = true;
    } else if (val in SPECIAL_DAYS_CONFIG) {
      const sp = SPECIAL_DAYS_CONFIG[val];
      mainLabel = sp.label;
      accentClass =
        val === 'off'
          ? 'text-slate-700 dark:text-slate-200'
          : val === 'leave'
          ? 'text-amber-700 dark:text-amber-300'
          : 'text-rose-700 dark:text-rose-300';
    } else {
      const tmpl = templateMap.get(val);
      if (tmpl) {
        mainLabel = tmpl.name;
        timeLabel = `${tmpl.startTime} - ${tmpl.endTime} น.`;
        accentClass = 'text-indigo-700 dark:text-indigo-300';
      } else {
        mainLabel = val;
        accentClass = 'text-indigo-700 dark:text-indigo-300';
      }
    }

    // Find next off/holiday day strictly after today (in current cycle, then next cycle)
    let nextOffStr: string | null = null;
    let nextOffType: 'off' | 'holiday' | null = null;

    for (const d of cycleDays) {
      if (d.dateStr <= todayStr) continue;
      const cell = myShiftsMap[d.dateStr];
      if (cell === 'off' || cell === 'holiday') {
        nextOffStr = d.dateStr;
        nextOffType = cell;
        break;
      }
    }

    if (!nextOffStr && nextCycleDays.length > 0) {
      for (const d of nextCycleDays) {
        if (d.dateStr <= todayStr) continue;
        const cell = nextCycleShiftsMap[d.dateStr];
        if (cell === 'off' || cell === 'holiday') {
          nextOffStr = d.dateStr;
          nextOffType = cell;
          break;
        }
      }
    }

    let nextOffLabel = 'ยังไม่จัดกะ';
    if (nextOffStr) {
      const dt = parseLocalDate(nextOffStr);
      const weekday = dt ? THAI_WEEKDAY_NAMES[dt.getDay()] : '';
      const shortDate = formatThaiDateShort(nextOffStr);
      nextOffLabel =
        nextOffType === 'holiday'
          ? `${weekday} ${shortDate} (นักขัตฯ)`
          : `${weekday} ${shortDate}`;
    } else if (hasAnyShiftInCycle) {
      nextOffLabel = 'ยังไม่พบวันหยุดถัดไป';
    }

    return { mainLabel, timeLabel, isUnscheduled, accentClass, nextOffLabel };
  }, [myShiftsMap, nextCycleShiftsMap, cycleDays, nextCycleDays, todayStr, templateMap]);

  // Cycle shift counts
  const shiftStats = useMemo(() => {
    let workDays = 0;
    let offDays = 0;
    let leaveDays = 0;
    let holidayDays = 0;

    cycleDays.forEach((d) => {
      const code = myShiftsMap[d.dateStr] || '';
      if (!code) return;
      if (code === 'off') offDays++;
      else if (code === 'leave') leaveDays++;
      else if (code === 'holiday') holidayDays++;
      else workDays++;
    });

    return { workDays, offDays, leaveDays, holidayDays };
  }, [cycleDays, myShiftsMap]);

  // Card 2: OT รอบนี้
  const otCycleSummary = useMemo(() => {
    let approvedHours = 0;
    let pendingHours = 0;
    let approvedCount = 0;
    let pendingCount = 0;

    requestsBundle.ot.items.forEach((req) => {
      const cycleKey =
        req.cyclePeriod || (req.date ? getOTCycleFromDate(req.date).cycleKey : '');
      if (cycleKey !== currentCycle.cycleKey) return;
      const hrs = Number(req.hours) || 0;
      if (req.status === 'approved') {
        approvedHours += hrs;
        approvedCount += 1;
      } else if (req.status === 'pending') {
        pendingHours += hrs;
        pendingCount += 1;
      }
    });

    return {
      approvedHours: Math.round(approvedHours * 100) / 100,
      pendingHours: Math.round(pendingHours * 100) / 100,
      approvedCount,
      pendingCount,
    };
  }, [requestsBundle.ot.items, currentCycle.cycleKey]);

  // Card 3: เบิกล่วงหน้ารอบนี้
  const advanceCycleSummary = useMemo(() => {
    let approvedAmount = 0;
    let pendingAmount = 0;
    let approvedCount = 0;
    let pendingCount = 0;

    requestsBundle.advance.items.forEach((req) => {
      const cycleKey =
        req.cyclePeriod ||
        (req.requestDate ? getOTCycleFromDate(req.requestDate).cycleKey : '');
      if (cycleKey !== currentCycle.cycleKey) return;
      const amt = Number(req.amount) || 0;
      if (req.status === 'approved') {
        approvedAmount += amt;
        approvedCount += 1;
      } else if (req.status === 'pending') {
        pendingAmount += amt;
        pendingCount += 1;
      }
    });

    return {
      approvedAmount: Math.round(approvedAmount * 100) / 100,
      pendingAmount: Math.round(pendingAmount * 100) / 100,
      approvedCount,
      pendingCount,
    };
  }, [requestsBundle.advance.items, currentCycle.cycleKey]);

  // Card 4 + Leave summary by type
  const usedLeaveThisYear = useMemo(
    () => countUsedLeaveDaysByYear(requestsBundle.leave.items, employeeId, currentYear),
    [requestsBundle.leave.items, employeeId, currentYear]
  );

  const sickQuota = LEAVE_TYPES.sick.annualQuota ?? 30;
  const sickUsed = usedLeaveThisYear.sick || 0;
  const sickRemaining = sickQuota - sickUsed;

  // Recent 3 requests
  const recentRequests = useMemo(() => unifiedRequests.slice(0, 3), [unifiedRequests]);

  const anyRequestLoading =
    requestsBundle.leave.loading || requestsBundle.ot.loading || requestsBundle.advance.loading;
  const requestErrors = [
    requestsBundle.leave.error ? { key: 'leave', label: 'ใบลา', msg: requestsBundle.leave.error } : null,
    requestsBundle.ot.error ? { key: 'ot', label: 'OT', msg: requestsBundle.ot.error } : null,
    requestsBundle.advance.error
      ? { key: 'advance', label: 'เบิกล่วงหน้า', msg: requestsBundle.advance.error }
      : null,
  ].filter(Boolean) as Array<{ key: string; label: string; msg: string }>;
  const allRequestsFailed = requestErrors.length === 3;

  return (
    <div className="space-y-4">
      {/* 1. KPI Summary Cards (4 ใบ) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Card 1: กะวันนี้ */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
              กะวันนี้
            </span>
            <span className="p-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 shrink-0">
              <CalendarCheck className="w-3.5 h-3.5" />
            </span>
          </div>

          {loadingSchedule ? (
            <div className="mt-2.5 text-xs text-slate-400 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>กำลังโหลด...</span>
            </div>
          ) : scheduleError ? (
            <div className="mt-2 text-[11px] font-semibold text-rose-600 dark:text-rose-400 break-words">
              โหลดตารางกะไม่สำเร็จ
            </div>
          ) : (
            <div className="mt-2 min-w-0">
              <div
                className={clsx(
                  'text-sm sm:text-base font-black leading-snug break-words',
                  todayShiftInfo.accentClass
                )}
              >
                {todayShiftInfo.mainLabel}
              </div>
              {todayShiftInfo.timeLabel && (
                <div className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                  {todayShiftInfo.timeLabel}
                </div>
              )}
              <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 truncate">
                หยุดถัดไป:{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {todayShiftInfo.nextOffLabel}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Card 2: OT รอบนี้ */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
              OT รอบนี้
            </span>
            <span className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 shrink-0">
              <Clock className="w-3.5 h-3.5" />
            </span>
          </div>

          {requestsBundle.ot.loading ? (
            <div className="mt-2.5 text-xs text-slate-400 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>กำลังโหลด...</span>
            </div>
          ) : requestsBundle.ot.error ? (
            <div className="mt-2 text-[11px] font-semibold text-rose-600 dark:text-rose-400 break-words">
              โหลดข้อมูล OT ไม่สำเร็จ
            </div>
          ) : (
            <div className="mt-2 min-w-0">
              <div className="text-base sm:text-lg font-black text-amber-700 dark:text-amber-300 tabular-nums leading-tight">
                {otCycleSummary.approvedHours.toLocaleString()}{' '}
                <span className="text-xs font-bold">ชม.</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                อนุมัติแล้ว ({otCycleSummary.approvedCount} รายการ)
              </div>
              <div className="text-[10px] sm:text-[11px] text-amber-700 dark:text-amber-400 font-semibold mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 tabular-nums truncate">
                รออนุมัติ {otCycleSummary.pendingHours.toLocaleString()} ชม.
                {otCycleSummary.pendingCount > 0 ? ` (${otCycleSummary.pendingCount})` : ''}
              </div>
            </div>
          )}
        </div>

        {/* Card 3: เบิกล่วงหน้ารอบนี้ */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
              เบิกล่วงหน้ารอบนี้
            </span>
            <span className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 shrink-0">
              <Banknote className="w-3.5 h-3.5" />
            </span>
          </div>

          {requestsBundle.advance.loading ? (
            <div className="mt-2.5 text-xs text-slate-400 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>กำลังโหลด...</span>
            </div>
          ) : requestsBundle.advance.error ? (
            <div className="mt-2 text-[11px] font-semibold text-rose-600 dark:text-rose-400 break-words">
              โหลดข้อมูลเบิกเงินไม่สำเร็จ
            </div>
          ) : (
            <div className="mt-2 min-w-0">
              <div className="text-base sm:text-lg font-black text-emerald-700 dark:text-emerald-300 tabular-nums leading-tight truncate">
                {advanceCycleSummary.approvedAmount.toLocaleString()}{' '}
                <span className="text-xs font-bold">บ.</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                อนุมัติแล้ว ({advanceCycleSummary.approvedCount} รายการ)
              </div>
              <div className="text-[10px] sm:text-[11px] text-amber-700 dark:text-amber-400 font-semibold mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 tabular-nums truncate">
                รออนุมัติ {advanceCycleSummary.pendingAmount.toLocaleString()} บ.
                {advanceCycleSummary.pendingCount > 0 ? ` (${advanceCycleSummary.pendingCount})` : ''}
              </div>
            </div>
          )}
        </div>

        {/* Card 4: ลาป่วยคงเหลือของปีนี้ */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
              ลาป่วยคงเหลือปีนี้
            </span>
            <span className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 shrink-0">
              <CalendarOff className="w-3.5 h-3.5" />
            </span>
          </div>

          {requestsBundle.leave.loading ? (
            <div className="mt-2.5 text-xs text-slate-400 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>กำลังโหลด...</span>
            </div>
          ) : requestsBundle.leave.error ? (
            <div className="mt-2 text-[11px] font-semibold text-rose-600 dark:text-rose-400 break-words">
              โหลดข้อมูลการลาไม่สำเร็จ
            </div>
          ) : (
            <div className="mt-2 min-w-0">
              <div
                className={clsx(
                  'text-base sm:text-lg font-black tabular-nums leading-tight',
                  sickRemaining < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                )}
              >
                {sickRemaining < 0 ? `เกิน ${Math.abs(sickRemaining)}` : sickRemaining}{' '}
                <span className="text-xs font-bold text-slate-400">/ {sickQuota} วัน</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                ใช้ไปแล้ว {sickUsed} วัน
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 truncate">
                ปี พ.ศ. {currentYear + 543}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. คำขอล่าสุด 3 รายการ */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-2xs space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                คำขอล่าสุดของฉัน
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                แสดง 3 รายการล่าสุดจากใบลา OT และเบิกเงินล่วงหน้า
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onGoToRequestsTab}
            className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 text-xs font-bold flex items-center gap-1 transition cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>ดูทั้งหมด</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {requestErrors.length > 0 && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-semibold break-words">
                โหลดข้อมูลไม่สำเร็จ: {requestErrors.map((e) => e.label).join(', ')}
              </span>
            </div>
            <button
              type="button"
              onClick={onRetryAll}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              ลองใหม่
            </button>
          </div>
        )}

        {anyRequestLoading && recentRequests.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-indigo-500" />
            <span>กำลังโหลดคำขอล่าสุด...</span>
          </div>
        ) : allRequestsFailed ? null : recentRequests.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            ยังไม่มีประวัติคำขอลา OT หรือเบิกล่วงหน้า
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentRequests.map((item) => {
              const catStyle = REQUEST_CATEGORY_STYLE[item.category];
              const statusCfg = LEAVE_STATUS_CONFIG[item.status];
              return (
                <button
                  key={`${item.category}-${item.id}`}
                  type="button"
                  onClick={() => onOpenRequestModal(item.category)}
                  className="w-full py-3 first:pt-1 last:pb-1 text-left flex items-start justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 rounded-xl px-2 -mx-2 transition cursor-pointer group"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={clsx(
                          'px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0',
                          catStyle.badgeClass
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
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                      <span>{item.dateLabel}</span>
                      {item.subtitle && (
                        <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          · {item.subtitle}
                        </span>
                      )}
                    </div>
                    {item.status === 'rejected' && item.rejectReason && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium break-words">
                        เหตุผลที่ไม่อนุมัติ: {item.rejectReason}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                      {item.quantityLabel}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:text-indigo-500 transition" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. วันลาปีนี้แยกประเภท */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-2xs space-y-3.5">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-600 dark:text-teal-400 shrink-0">
              <CalendarOff className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                สรุปวันลาปีนี้แยกตามประเภท (พ.ศ. {currentYear + 543})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                นับเฉพาะใบลาที่ได้รับการอนุมัติแล้วในปีปฏิทินปัจจุบัน
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenRequestModal('leave')}
            className="px-2.5 py-1.5 rounded-xl bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-teal-700 dark:text-teal-300 text-xs font-bold transition cursor-pointer shrink-0 whitespace-nowrap"
          >
            ดูประวัติลา
          </button>
        </div>

        {requestsBundle.leave.loading ? (
          <div className="py-5 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-teal-500" />
            <span>กำลังโหลดสรุปวันลา...</span>
          </div>
        ) : requestsBundle.leave.error ? (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-semibold">{requestsBundle.leave.error}</span>
            </div>
            <button
              type="button"
              onClick={onRetryAll}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              ลองใหม่
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {LEAVE_TYPE_ORDER.map((typeKey) => {
              const cfg = LEAVE_TYPES[typeKey];
              const used = usedLeaveThisYear[typeKey] || 0;
              const remaining = cfg.annualQuota !== null ? cfg.annualQuota - used : null;
              const isOver = remaining !== null && remaining < 0;

              return (
                <div
                  key={typeKey}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex flex-col justify-between min-w-0"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                    <span className={clsx('w-2 h-2 rounded-full shrink-0', cfg.dotClass)} />
                    <span className="truncate">{cfg.shortLabel}</span>
                  </div>

                  {cfg.annualQuota === null ? (
                    <div className="mt-2">
                      <div className="text-sm sm:text-base font-black text-slate-900 dark:text-white tabular-nums">
                        ใช้ไป {used} วัน
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">ยังไม่กำหนดโควต้า</div>
                    </div>
                  ) : (
                    <div className="mt-2">
                      <div className="text-sm sm:text-base font-black text-slate-900 dark:text-white tabular-nums">
                        {used}{' '}
                        <span className="text-xs font-medium text-slate-400">
                          / {cfg.annualQuota} วัน
                        </span>
                      </div>
                      <div
                        className={clsx(
                          'text-[11px] font-semibold mt-0.5',
                          isOver
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        )}
                      >
                        {isOver
                          ? `เกินโควต้า ${Math.abs(remaining!)} วัน`
                          : `คงเหลือ ${remaining} วัน`}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. แถบตารางกะรายวันของเดิม */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-2xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 shrink-0">
              <CalendarCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                ตารางกะรายวันของฉัน ({currentCycle.cycleLabel.replace('รอบตัดยอด ', '')})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ช่วงเวลา {currentCycle.periodLabel} · ทำงาน {shiftStats.workDays} • หยุด{' '}
                {shiftStats.offDays} • ลา {shiftStats.leaveDays} • นักขัตฯ {shiftStats.holidayDays} วัน
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenShiftModal}
            className="px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold transition cursor-pointer shrink-0 whitespace-nowrap"
          >
            เปิดตารางกะเต็ม
          </button>
        </div>

        {loadingSchedule ? (
          <div className="py-5 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-indigo-500" />
            <span>กำลังโหลดตารางกะรายวัน...</span>
          </div>
        ) : scheduleError ? (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-semibold">{scheduleError}</span>
            </div>
            <button
              type="button"
              onClick={onRetryAll}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              ลองใหม่
            </button>
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800">
            <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-2">
              ตารางกะรายวันของฉันในรอบนี้ (วันที่ 26 – 25)
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {cycleDays.map((d) => {
                const val = myShiftsMap[d.dateStr] || '';
                const special = SPECIAL_DAYS_CONFIG[val];
                const tmpl = templateMap.get(val);
                const label = special ? special.shortCode : tmpl ? tmpl.shortCode : val || '-';
                const color = special ? special.color : tmpl ? tmpl.color : '#94a3b8';
                const isToday = d.dateStr === todayStr;

                return (
                  <div
                    key={d.dateStr}
                    className={clsx(
                      'min-w-[44px] p-1.5 rounded-lg bg-white dark:bg-slate-900 border text-center shrink-0',
                      isToday
                        ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                        : 'border-slate-200/80 dark:border-slate-700'
                    )}
                    title={`${d.dateStr}: ${
                      special
                        ? special.label
                        : tmpl
                        ? `${tmpl.name} (${tmpl.startTime}-${tmpl.endTime})`
                        : 'ยังไม่จัดกะ'
                    }`}
                  >
                    <div
                      className={clsx(
                        'text-[9px]',
                        isToday ? 'text-indigo-600 dark:text-indigo-400 font-bold' : 'text-slate-400'
                      )}
                    >
                      {d.dayNumber} {d.thaiDayShort}
                    </div>
                    <div
                      className="text-[10px] font-extrabold mt-0.5 truncate"
                      style={{ color: val ? color : undefined }}
                    >
                      {label}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 5. การ์ดข้อมูลจาก HR ของเดิม */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-2xs space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0">
              <Briefcase className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                ข้อมูลจาก HR (ดูอย่างเดียว)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ข้อมูลการจ้างงานที่ตั้งค่าโดยฝ่ายบุคคล
              </p>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-500 shrink-0 whitespace-nowrap">
            อ่านอย่างเดียว
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">ตำแหน่งงาน</div>
            <div className="font-bold text-slate-900 dark:text-white mt-1 break-words">
              {hrProfile.position || '-'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">อายุงานปัจจุบัน</div>
            <div className="font-bold text-indigo-600 dark:text-indigo-400 mt-1 break-words">
              {tenureText}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">วันเริ่มงาน</div>
            <div className="font-mono font-bold text-slate-900 dark:text-white mt-1">
              {hrProfile.startDate || '-'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">วันผ่านโปร</div>
            <div className="font-mono font-bold text-slate-900 dark:text-white mt-1">
              {hrProfile.probationEndDate || '-'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
