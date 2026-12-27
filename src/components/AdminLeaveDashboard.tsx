import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { format } from 'date-fns';
import { th } from 'date-fns/locale';
import { clsx } from 'clsx';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Calendar,
  CalendarOff,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Eye,
  HelpCircle,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { usePermissions } from '../lib/permissions';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { AnimalAvatar } from './AnimalAvatar';
import { LeaveRequest, LeaveStatus, LeaveType } from '../types';
import {
  LEAVE_STATUS_CONFIG,
  LEAVE_TYPE_ORDER,
  LEAVE_TYPES,
  THAI_MONTH_OPTIONS,
  approveLeaveRequest,
  cancelApprovedLeaveRequest,
  countUsedLeaveDaysByYear,
  fetchAllLeaveRequests,
  formatThaiDateRange,
  formatThaiDateShort,
  getLeaveTypeConfig,
  rejectLeaveRequest,
} from '../lib/leaveService';

interface ActiveInlineAction {
  requestId: string;
  mode: 'reject' | 'cancel' | 'approve';
}

export function AdminLeaveDashboard() {
  const { user, registeredUsers } = useStore();
  const { viewAllLeave, approveLeave } = usePermissions();

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<number | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | LeaveStatus>('all');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);

  // Inline review / cancel state
  const [activeAction, setActiveAction] = useState<ActiveInlineAction | null>(null);
  const [actionComment, setActionComment] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!viewAllLeave) {
      setRequests([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchAllLeaveRequests();
      setRequests(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'leave_requests');
      setLoadError('โหลดรายการขอลางานไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง');
    } finally {
      setLoading(false);
    }
  }, [viewAllLeave]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Available years
  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear - 1, currentYear, currentYear + 1]);
    requests.forEach((req) => {
      if (req.startDate) {
        const y = Number(req.startDate.slice(0, 4));
        if (!Number.isNaN(y)) set.add(y);
      }
      if (Array.isArray(req.dates)) {
        req.dates.forEach((d) => {
          const y = Number(d.slice(0, 4));
          if (!Number.isNaN(y)) set.add(y);
        });
      }
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [currentYear, requests]);

  // All pending requests across all years (so HR never misses any pending request)
  const allPendingRequests = useMemo(() => {
    return requests.filter((r) => r.status === 'pending');
  }, [requests]);

  // Build unified employee directory (registered users + anyone found in leave_requests)
  const employeeOptions = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; username?: string; avatarEmoji?: string }
    >();

    (registeredUsers || [])
      .filter((u) => u.accountStatus !== 'rejected')
      .forEach((u) => {
        map.set(u.uid, {
          id: u.uid,
          name: u.name || u.username || u.uid,
          username: u.username,
          avatarEmoji: u.avatarEmoji,
        });
      });

    requests.forEach((r) => {
      if (r.employeeId && !map.has(r.employeeId)) {
        map.set(r.employeeId, {
          id: r.employeeId,
          name: r.employeeName || r.employeeId,
          username: r.employeeUsername,
          avatarEmoji: r.employeeAvatarEmoji,
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [registeredUsers, requests]);

  // Annual summary table per employee for selectedYear (strictly from approved req.dates in selectedYear)
  const annualEmployeeSummary = useMemo(() => {
    const yearPrefix = `${selectedYear}-`;

    const rows = employeeOptions.map((emp) => {
      const usedByType = countUsedLeaveDaysByYear(requests, emp.id, selectedYear);
      const totalApprovedDays = LEAVE_TYPE_ORDER.reduce(
        (sum, typeKey) => sum + (usedByType[typeKey] || 0),
        0
      );

      let pendingInYear = 0;
      requests.forEach((r) => {
        if (r.employeeId !== emp.id || r.status !== 'pending') return;
        const inYear =
          (Array.isArray(r.dates) && r.dates.some((d) => d.startsWith(yearPrefix))) ||
          (r.startDate && r.startDate.startsWith(yearPrefix));
        if (inYear) pendingInYear++;
      });

      return {
        ...emp,
        usedByType,
        totalApprovedDays,
        pendingInYear,
      };
    });

    // Sort: employees with approved days or pending first, then by name
    rows.sort((a, b) => {
      if (b.totalApprovedDays !== a.totalApprovedDays) {
        return b.totalApprovedDays - a.totalApprovedDays;
      }
      if (b.pendingInYear !== a.pendingInYear) {
        return b.pendingInYear - a.pendingInYear;
      }
      return a.name.localeCompare(b.name, 'th');
    });

    return rows;
  }, [employeeOptions, requests, selectedYear]);

  // Helper: check if a request matches selectedYear & selectedMonth
  const matchesPeriod = useCallback(
    (req: LeaveRequest): boolean => {
      const yrPrefix = `${selectedYear}-`;
      const datesArr = Array.isArray(req.dates) ? req.dates : [];

      if (selectedMonth === 'all') {
        if (datesArr.length > 0) {
          return datesArr.some((d) => d.startsWith(yrPrefix));
        }
        return (
          (req.startDate && req.startDate.startsWith(yrPrefix)) ||
          (req.endDate && req.endDate.startsWith(yrPrefix))
        );
      }

      const monthPrefix = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-`;
      if (datesArr.length > 0) {
        return datesArr.some((d) => d.startsWith(monthPrefix));
      }
      return (
        (req.startDate && req.startDate.startsWith(monthPrefix)) ||
        (req.endDate && req.endDate.startsWith(monthPrefix))
      );
    },
    [selectedYear, selectedMonth]
  );

  // Period-filtered requests (for KPI stats)
  const periodRequests = useMemo(() => {
    return requests.filter(matchesPeriod);
  }, [requests, matchesPeriod]);

  // KPI stats for selected period
  const periodStats = useMemo(() => {
    const approvedByType: Record<LeaveType, number> = {
      sick: 0,
      personal: 0,
      vacation: 0,
      maternity: 0,
      military: 0,
    };

    const yearPrefix = `${selectedYear}-`;
    const monthPrefix =
      selectedMonth === 'all'
        ? yearPrefix
        : `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-`;

    const employeeSet = new Set<string>();
    let flaggedCount = 0;

    periodRequests.forEach((req) => {
      employeeSet.add(req.employeeId);
      if (req.shortNotice || req.overQuota) flaggedCount++;

      if (req.status === 'approved' && req.leaveType in approvedByType) {
        const datesArr = Array.isArray(req.dates) ? req.dates : [];
        const matchedDays = datesArr.filter((d) => d.startsWith(monthPrefix)).length;
        approvedByType[req.leaveType] += matchedDays;
      }
    });

    const totalApprovedDays = LEAVE_TYPE_ORDER.reduce(
      (sum, k) => sum + approvedByType[k],
      0
    );

    return {
      approvedByType,
      totalApprovedDays,
      distinctEmployees: employeeSet.size,
      totalRequests: periodRequests.length,
      flaggedCount,
    };
  }, [periodRequests, selectedYear, selectedMonth]);

  // Detailed filtered list
  const filteredRequests = useMemo(() => {
    const baseList =
      statusFilter === 'pending' ? allPendingRequests : periodRequests;

    return baseList.filter((req) => {
      if (statusFilter !== 'all' && req.status !== statusFilter) return false;
      if (selectedEmployeeId !== 'all' && req.employeeId !== selectedEmployeeId) {
        return false;
      }

      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;

      const typeLabel = getLeaveTypeConfig(req.leaveType).label.toLowerCase();
      return (
        (req.employeeName && req.employeeName.toLowerCase().includes(q)) ||
        (req.employeeUsername && req.employeeUsername.toLowerCase().includes(q)) ||
        (req.reason && req.reason.toLowerCase().includes(q)) ||
        (req.startDate && req.startDate.includes(q)) ||
        (req.endDate && req.endDate.includes(q)) ||
        typeLabel.includes(q)
      );
    });
  }, [
    statusFilter,
    allPendingRequests,
    periodRequests,
    selectedEmployeeId,
    searchQuery,
  ]);

  // Handlers: Approve / Reject / Cancel
  const handleApprove = async (req: LeaveRequest, comment = '') => {
    if (!approveLeave || !user) return;
    setIsProcessing(true);
    setStatusNotice(null);
    try {
      await approveLeaveRequest(req.id, user.name || 'HR', comment);
      setActiveAction(null);
      setActionComment('');
      await loadData();
      window.dispatchEvent(new CustomEvent('leave-requests-updated'));
      setStatusNotice({
        type: 'success',
        message: `อนุมัติใบ${getLeaveTypeConfig(req.leaveType).label}ของ ${req.employeeName} (${req.dayCount} วัน) และอัปเดตตารางกะเรียบร้อยแล้ว`,
      });
      setTimeout(() => setStatusNotice(null), 5000);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการอนุมัติใบลา';
      setStatusNotice({ type: 'error', message: msg });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async (req: LeaveRequest) => {
    if (!approveLeave || !user) return;
    if (!actionComment.trim()) {
      setStatusNotice({ type: 'error', message: 'กรุณาระบุเหตุผลที่ไม่อนุมัติ' });
      return;
    }
    setIsProcessing(true);
    setStatusNotice(null);
    try {
      await rejectLeaveRequest(req.id, user.name || 'HR', actionComment);
      setActiveAction(null);
      setActionComment('');
      await loadData();
      window.dispatchEvent(new CustomEvent('leave-requests-updated'));
      setStatusNotice({
        type: 'success',
        message: `บันทึกไม่อนุมัติใบลาของ ${req.employeeName} เรียบร้อยแล้ว`,
      });
      setTimeout(() => setStatusNotice(null), 5000);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึกไม่อนุมัติ';
      setStatusNotice({ type: 'error', message: msg });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCancelApproved = async (req: LeaveRequest) => {
    if (!approveLeave || !user) return;
    if (!actionComment.trim()) {
      setStatusNotice({
        type: 'error',
        message: 'กรุณาระบุเหตุผลที่ยกเลิกใบลาที่อนุมัติแล้ว',
      });
      return;
    }
    setIsProcessing(true);
    setStatusNotice(null);
    try {
      await cancelApprovedLeaveRequest(req.id, user.name || 'HR', actionComment);
      setActiveAction(null);
      setActionComment('');
      await loadData();
      window.dispatchEvent(new CustomEvent('leave-requests-updated'));
      setStatusNotice({
        type: 'success',
        message: `ยกเลิกใบลาของ ${req.employeeName} และคืนค่าตารางกะเดิมเรียบร้อยแล้ว`,
      });
      setTimeout(() => setStatusNotice(null), 5000);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการยกเลิกใบลา';
      setStatusNotice({ type: 'error', message: msg });
    } finally {
      setIsProcessing(false);
    }
  };

  const selectedPeriodLabel =
    selectedMonth === 'all'
      ? `ทั้งปี พ.ศ. ${selectedYear + 543}`
      : `${THAI_MONTH_OPTIONS.find((m) => m.value === selectedMonth)?.label || ''} พ.ศ. ${
          selectedYear + 543
        }`;

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 shadow-xs border border-slate-200/80 dark:border-slate-800 transition-colors">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="p-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400">
                <CalendarOff className="w-5 h-5" />
              </span>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                จัดการการลางานพนักงาน (HR)
              </h2>
              {!approveLeave && (
                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1">
                  <Eye className="w-3 h-3" />
                  ดูอย่างเดียว
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              อนุมัติ ไม่อนุมัติ ยกเลิกใบลา (เชื่อมตารางกะอัตโนมัติ) และดูสรุปวันลาแต่ละประเภทรายคนตามปีปฏิทิน
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Year Selector */}
            <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-xl shadow-2xs">
              <Calendar className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
              <div>
                <div className="text-[9px] font-semibold text-slate-400 leading-none">
                  ปีปฏิทิน
                </div>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="bg-transparent text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden cursor-pointer"
                >
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr} className="dark:bg-slate-800">
                      พ.ศ. {yr + 543} ({yr})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Month Selector */}
            <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-xl shadow-2xs">
              <div>
                <div className="text-[9px] font-semibold text-slate-400 leading-none">
                  เดือน
                </div>
                <select
                  value={selectedMonth}
                  onChange={(e) =>
                    setSelectedMonth(
                      e.target.value === 'all' ? 'all' : Number(e.target.value)
                    )
                  }
                  className="bg-transparent text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden cursor-pointer"
                >
                  <option value="all" className="dark:bg-slate-800">
                    ทุกเดือน
                  </option>
                  {THAI_MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value} className="dark:bg-slate-800">
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Refresh */}
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
              <span>รีเฟรช</span>
            </button>

            {/* Quick Open Leave Form */}
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent('open-leave-modal', { detail: { tab: 'new' } })
                );
              }}
              className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1 transition cursor-pointer shadow-xs active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>ยื่นใบลา</span>
            </button>
          </div>
        </div>

        {/* Collapsible HR How-To Guide */}
        <div className="mt-4 rounded-xl border border-teal-200/90 dark:border-teal-800/80 bg-teal-50/70 dark:bg-teal-950/35 overflow-hidden transition-colors">
          <button
            type="button"
            onClick={() => setIsGuideOpen((prev) => !prev)}
            aria-expanded={isGuideOpen}
            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-teal-100/60 dark:hover:bg-teal-900/40 transition cursor-pointer"
          >
            <span className="flex items-center gap-2 text-xs sm:text-sm font-bold text-teal-900 dark:text-teal-200">
              <HelpCircle className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
              <span>วิธีใช้สำหรับ HR</span>
            </span>
            <span className="flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300 shrink-0">
              <span>{isGuideOpen ? 'ซ่อน' : 'ดูขั้นตอน'}</span>
              <ChevronDown
                className={clsx(
                  'w-4 h-4 transition-transform duration-200',
                  isGuideOpen && 'rotate-180'
                )}
              />
            </span>
          </button>

          {isGuideOpen && (
            <div className="px-3.5 pb-3.5 pt-2 border-t border-teal-200/70 dark:border-teal-800/70 space-y-2 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  กดการ์ด{' '}
                  <strong className="text-slate-900 dark:text-white">&quot;รออนุมัติทั้งหมด&quot;</strong>
                </li>
                <li>ตรวจวันที่ เหตุผล และป้ายเตือน</li>
                <li>
                  กด <strong className="text-slate-900 dark:text-white">&quot;อนุมัติ&quot;</strong>{' '}
                  ตารางกะจะขึ้น &quot;ลา&quot; ให้เอง หรือกด{' '}
                  <strong className="text-slate-900 dark:text-white">&quot;ไม่อนุมัติ&quot;</strong>{' '}
                  พร้อมใส่เหตุผล
                </li>
                <li>
                  ถ้าอนุมัติผิด กด{' '}
                  <strong className="text-slate-900 dark:text-white">&quot;ยกเลิกใบลา&quot;</strong>{' '}
                  กะเดิมจะกลับมา
                </li>
              </ol>
              <p className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200/90 dark:border-amber-800/80 rounded-lg px-3 py-2 leading-relaxed">
                <strong>หมายเหตุ:</strong> จัดตารางกะให้ครบก่อนอนุมัติ / อย่าติ๊ก{' '}
                <strong>&quot;ทับช่องที่กรอกไว้แล้วทั้งหมด&quot;</strong> หรือ{' '}
                <strong>&quot;ทับทั้งหมด (ทับช่องที่กรอกไว้แล้ว)&quot;</strong>{' '}
                ตอนเติมหรือคัดลอกตารางกะ เพราะวันลาที่อนุมัติแล้วจะหาย
              </p>
            </div>
          )}
        </div>

        {/* Status Notice Banner */}
        {statusNotice && (
          <div
            className={clsx(
              'mt-4 p-3 rounded-xl border text-xs flex items-center justify-between gap-2 animate-in fade-in duration-150',
              statusNotice.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            )}
          >
            <div className="flex items-center gap-2 font-medium">
              {statusNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              )}
              <span>{statusNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 4 Overview Stat Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4">
          <div className="p-3.5 rounded-xl bg-gradient-to-br from-teal-500/10 to-teal-500/5 border border-teal-200 dark:border-teal-900/60">
            <div className="flex items-center justify-between text-teal-700 dark:text-teal-400 text-xs font-bold">
              <span>วันลาอนุมัติแล้ว</span>
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="mt-1.5 text-2xl font-black text-teal-950 dark:text-white tabular-nums">
              {periodStats.totalApprovedDays}{' '}
              <span className="text-xs font-normal text-slate-400">วัน</span>
            </div>
            <div className="flex flex-wrap items-center gap-1 mt-2 pt-2 border-t border-teal-100 dark:border-teal-900/40 text-[10px]">
              {LEAVE_TYPE_ORDER.map((k) => (
                <span
                  key={k}
                  className={clsx(
                    'px-1.5 py-0.5 rounded font-semibold border',
                    LEAVE_TYPES[k].badgeClass
                  )}
                >
                  {LEAVE_TYPES[k].shortLabel}: {periodStats.approvedByType[k]}
                </span>
              ))}
            </div>
          </div>

          <div
            onClick={() =>
              setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending')
            }
            className={clsx(
              'p-3.5 rounded-xl border transition cursor-pointer select-none',
              statusFilter === 'pending'
                ? 'bg-amber-100/80 dark:bg-amber-950/80 border-amber-400 dark:border-amber-600 ring-2 ring-amber-400/30'
                : 'bg-gradient-to-br from-amber-500/10 to-amber-500/5 border-amber-200 dark:border-amber-900/60 hover:border-amber-300'
            )}
            title="คลิกเพื่อกรองเฉพาะใบลารออนุมัติทั้งหมด"
          >
            <div className="flex items-center justify-between text-amber-700 dark:text-amber-400 text-xs font-bold">
              <span>รออนุมัติทั้งหมด</span>
              <Clock className="w-4 h-4" />
            </div>
            <div className="mt-1.5 text-2xl font-black text-amber-950 dark:text-amber-200 tabular-nums">
              {allPendingRequests.length}{' '}
              <span className="text-xs font-normal text-slate-400">ใบลา</span>
            </div>
            <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-1">
              คลิกเพื่อกรองรายการรออนุมัติทั้งหมด
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 text-xs font-bold">
              <span>พนักงานที่ยื่นลา</span>
              <Users className="w-4 h-4 text-teal-500" />
            </div>
            <div className="mt-1.5 text-2xl font-black text-slate-900 dark:text-white tabular-nums">
              {periodStats.distinctEmployees}{' '}
              <span className="text-xs font-normal text-slate-400">คน</span>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 truncate">
              {periodStats.totalRequests} ใบลา · {selectedPeriodLabel}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 text-xs font-bold">
              <span>ติดป้ายแจ้งเตือน</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="mt-1.5 text-2xl font-black text-slate-900 dark:text-white tabular-nums">
              {periodStats.flaggedCount}{' '}
              <span className="text-xs font-normal text-slate-400">ใบลา</span>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
              แจ้งล่วงหน้าไม่ถึง 3 วัน หรือเกินโควต้า
            </p>
          </div>
        </div>
      </div>

      {/* PENDING APPROVAL QUEUE */}
      {allPendingRequests.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 shadow-xs border-2 border-amber-400 dark:border-amber-600 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-amber-100 dark:border-amber-950">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="w-5 h-5 text-amber-500" />
              ใบลารอพิจารณาอนุมัติ
              <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-500 text-white shadow-2xs tabular-nums">
                {allPendingRequests.length} รายการ
              </span>
            </h3>
            <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/80 px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-800">
              อนุมัติแล้วระบบจะลงช่อง "ลา" ในตารางกะให้อัตโนมัติ (ไม่ทับ OFF/นักขัต)
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {allPendingRequests.map((req) => {
              const typeCfg = getLeaveTypeConfig(req.leaveType);
              const isRejectingThis =
                activeAction?.requestId === req.id && activeAction.mode === 'reject';

              return (
                <div
                  key={req.id}
                  className="p-4 rounded-xl bg-amber-50/40 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/80 shadow-xs flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <AnimalAvatar
                      avatarEmoji={req.employeeAvatarEmoji}
                      identifier={req.employeeUsername || req.employeeId}
                      name={req.employeeName}
                      size="md"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          {req.employeeName}
                        </span>
                        {req.employeeUsername && (
                          <span className="text-[11px] text-slate-400">
                            @{req.employeeUsername}
                          </span>
                        )}
                        <span
                          className={clsx(
                            'px-2 py-0.5 rounded-md text-[10px] font-bold border inline-flex items-center gap-1',
                            typeCfg.badgeClass
                          )}
                        >
                          <span className={clsx('w-1.5 h-1.5 rounded-full', typeCfg.dotClass)} />
                          {typeCfg.label}
                        </span>
                        {req.shortNotice && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-700 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            แจ้งล่วงหน้าไม่ถึง 3 วัน
                          </span>
                        )}
                        {req.overQuota && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300 dark:border-rose-700 inline-flex items-center gap-1">
                            <AlertCircle className="w-3 h-3" />
                            เกินโควต้าประจำปี
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                        <span className="flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400">
                          <Calendar className="w-3.5 h-3.5" />
                          {formatThaiDateRange(req.startDate, req.endDate)}
                        </span>
                        <span className="font-black text-slate-900 dark:text-white px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                          นับจริง {req.dayCount} วัน
                        </span>
                      </div>

                      {Array.isArray(req.dates) && req.dates.length > 0 && (
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          วันที่นับจริง:{' '}
                          {req.dates.slice(0, 8).map(formatThaiDateShort).join(', ')}
                          {req.dates.length > 8 ? ` (+${req.dates.length - 8} วัน)` : ''}
                        </div>
                      )}

                      <div className="text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-amber-200/80 dark:border-amber-900/60">
                        <span className="font-semibold text-slate-400 block text-[10px]">
                          เหตุผลการลา:
                        </span>
                        <p className="mt-0.5 whitespace-pre-wrap break-words">{req.reason}</p>
                      </div>
                    </div>
                  </div>

                  {approveLeave && (
                    <div className="pt-2 border-t border-amber-200/60 dark:border-amber-800/60">
                      {!isRejectingThis ? (
                        <div className="flex items-center justify-end gap-2 flex-wrap">
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => handleApprove(req)}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95 disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>อนุมัติ</span>
                          </button>
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => {
                              setActiveAction({ requestId: req.id, mode: 'reject' });
                              setActionComment('');
                            }}
                            className="px-3.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 text-xs font-bold border border-rose-300 dark:border-rose-800 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>ไม่อนุมัติ</span>
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <textarea
                            rows={2}
                            maxLength={1000}
                            value={actionComment}
                            onChange={(e) => setActionComment(e.target.value)}
                            placeholder="ระบุเหตุผลที่ไม่อนุมัติ (บังคับกรอก)..."
                            className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-rose-500"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveAction(null);
                                setActionComment('');
                              }}
                              className="px-3 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                            <button
                              type="button"
                              disabled={isProcessing || !actionComment.trim()}
                              onClick={() => handleReject(req)}
                              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              ยืนยันไม่อนุมัติ
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 1: ANNUAL LEAVE SUMMARY TABLE PER EMPLOYEE */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 overflow-hidden transition-colors">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              สรุปวันลาแต่ละประเภทรายบุคคล ประจำปี พ.ศ. {selectedYear + 543} ({selectedYear})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              นับเฉพาะใบลาที่อนุมัติแล้วตามปีปฏิทินจากรายการวันที่ลาจริง · คลิกที่แถวพนักงานเพื่อกรองรายการด้านล่าง
            </p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg">
            {annualEmployeeSummary.length} พนักงาน
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                <th className="px-4 py-2.5 text-left font-bold">พนักงาน</th>
                {LEAVE_TYPE_ORDER.map((typeKey) => {
                  const cfg = LEAVE_TYPES[typeKey];
                  return (
                    <th key={typeKey} className="px-3 py-2.5 text-center font-bold whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <span className={clsx('w-2 h-2 rounded-full', cfg.dotClass)} />
                        <span>{cfg.shortLabel}</span>
                      </div>
                      <div className="text-[10px] font-normal text-slate-400">
                        {cfg.annualQuota !== null ? `โควต้า ${cfg.annualQuota} วัน` : 'ยังไม่กำหนดโควต้า'}
                      </div>
                    </th>
                  );
                })}
                <th className="px-3 py-2.5 text-center font-bold whitespace-nowrap bg-teal-50/60 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300">
                  รวมอนุมัติ
                </th>
                <th className="px-3 py-2.5 text-center font-bold whitespace-nowrap">
                  รออนุมัติ
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {annualEmployeeSummary.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    ไม่พบข้อมูลพนักงาน
                  </td>
                </tr>
              ) : (
                annualEmployeeSummary.map((row) => {
                  const isSelected = selectedEmployeeId === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() =>
                        setSelectedEmployeeId(isSelected ? 'all' : row.id)
                      }
                      className={clsx(
                        'transition cursor-pointer',
                        isSelected
                          ? 'bg-teal-50/70 dark:bg-teal-950/40'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      )}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AnimalAvatar
                            avatarEmoji={row.avatarEmoji}
                            identifier={row.username || row.id}
                            name={row.name}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white truncate max-w-[180px]">
                              {row.name}
                            </div>
                            {row.username && (
                              <div className="text-[10px] text-slate-400 truncate">
                                @{row.username}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {LEAVE_TYPE_ORDER.map((typeKey) => {
                        const cfg = LEAVE_TYPES[typeKey];
                        const used = row.usedByType[typeKey] || 0;
                        const isOver =
                          cfg.annualQuota !== null && used > cfg.annualQuota;

                        return (
                          <td
                            key={typeKey}
                            className="px-3 py-2.5 text-center whitespace-nowrap tabular-nums"
                          >
                            {cfg.annualQuota === null ? (
                              <span
                                className={clsx(
                                  used > 0
                                    ? 'font-bold text-slate-800 dark:text-slate-100'
                                    : 'text-slate-400 dark:text-slate-500'
                                )}
                              >
                                ใช้ไปแล้ว {used} วัน
                              </span>
                            ) : (
                              <span
                                className={clsx(
                                  'px-2 py-0.5 rounded-md font-bold',
                                  isOver
                                    ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                    : used > 0
                                    ? 'text-slate-800 dark:text-slate-100'
                                    : 'text-slate-400 dark:text-slate-500 font-normal'
                                )}
                              >
                                {used} / {cfg.annualQuota}
                              </span>
                            )}
                          </td>
                        );
                      })}

                      <td className="px-3 py-2.5 text-center font-black text-teal-700 dark:text-teal-300 bg-teal-50/30 dark:bg-teal-950/15 tabular-nums whitespace-nowrap">
                        {row.totalApprovedDays} วัน
                      </td>

                      <td className="px-3 py-2.5 text-center tabular-nums whitespace-nowrap">
                        {row.pendingInYear > 0 ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                            {row.pendingInYear} ใบ
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 2: DETAILED LEAVE REQUESTS LIST */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 overflow-hidden transition-colors">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <CalendarOff className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                รายการใบลาทั้งหมด ({filteredRequests.length} รายการ)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {statusFilter === 'pending'
                  ? 'กำลังแสดงใบลารออนุมัติทั้งหมด (ทุกปี/ทุกเดือน)'
                  : `ช่วงเวลา: ${selectedPeriodLabel}`}
              </p>
            </div>

            {/* Status Filter Pills */}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs overflow-x-auto max-w-full">
              {(
                [
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'pending', label: 'รออนุมัติ' },
                  { id: 'approved', label: 'อนุมัติแล้ว' },
                  { id: 'rejected', label: 'ไม่อนุมัติ' },
                  { id: 'cancelled', label: 'ยกเลิกแล้ว' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStatusFilter(s.id)}
                  className={clsx(
                    'px-2.5 py-1 rounded-lg font-medium transition cursor-pointer whitespace-nowrap',
                    statusFilter === s.id
                      ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 font-bold shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Employee Filter & Search */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
              className="px-3 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-teal-500 cursor-pointer max-w-full"
            >
              <option value="all">พนักงานทุกคน</option>
              {employeeOptions.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} {emp.username ? `(@${emp.username})` : ''}
                </option>
              ))}
            </select>

            {selectedEmployeeId !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedEmployeeId('all')}
                className="px-2.5 py-1.5 rounded-xl bg-teal-100 dark:bg-teal-950/80 text-teal-700 dark:text-teal-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <span>ล้างตัวกรองพนักงาน</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            <div className="relative flex-1 min-w-[200px] sm:max-w-xs ml-auto">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="ค้นหาชื่อ, ประเภทลา, วันที่, เหตุผล..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-hidden focus:ring-1 focus:ring-teal-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>

        {/* List Body */}
        {loading ? (
          <div className="py-12 text-center text-slate-400 text-sm">
            กำลังโหลดข้อมูลใบลา...
          </div>
        ) : loadError ? (
          <div className="py-10 text-center space-y-2">
            <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">
              {loadError}
            </p>
            <button
              type="button"
              onClick={loadData}
              className="px-4 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
            >
              โหลดใหม่
            </button>
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="py-12 text-center text-slate-400 dark:text-slate-500 text-sm">
            ไม่พบรายการใบลาตามเงื่อนไขที่เลือก
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredRequests.map((req) => {
              const typeCfg = getLeaveTypeConfig(req.leaveType);
              const statusCfg = LEAVE_STATUS_CONFIG[req.status] || LEAVE_STATUS_CONFIG.pending;
              const isActionOpen = activeAction?.requestId === req.id;
              const actionMode = isActionOpen ? activeAction.mode : null;

              return (
                <div
                  key={req.id}
                  className={clsx(
                    'p-4 sm:px-6 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition',
                    req.status === 'pending' && 'bg-amber-50/20 dark:bg-amber-950/10'
                  )}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    {/* Left details */}
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <AnimalAvatar
                        avatarEmoji={req.employeeAvatarEmoji}
                        identifier={req.employeeUsername || req.employeeId}
                        name={req.employeeName}
                        size="md"
                      />

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-sm text-slate-900 dark:text-white">
                            {req.employeeName}
                          </span>
                          {req.employeeUsername && (
                            <span className="text-xs text-slate-400">
                              @{req.employeeUsername}
                            </span>
                          )}
                          <span
                            className={clsx(
                              'px-2 py-0.5 rounded-full text-[10px] font-bold border',
                              statusCfg.badgeClass
                            )}
                          >
                            {statusCfg.label}
                          </span>
                          <span
                            className={clsx(
                              'px-2 py-0.5 rounded-md text-[10px] font-bold border inline-flex items-center gap-1',
                              typeCfg.badgeClass
                            )}
                          >
                            <span className={clsx('w-1.5 h-1.5 rounded-full', typeCfg.dotClass)} />
                            {typeCfg.label}
                          </span>
                          {req.shortNotice && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                              แจ้งล่วงหน้าไม่ถึง 3 วัน
                            </span>
                          )}
                          {req.overQuota && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300 dark:border-rose-700">
                              เกินโควต้าประจำปี
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                          <span className="flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400">
                            <Calendar className="w-3.5 h-3.5" />
                            {formatThaiDateRange(req.startDate, req.endDate)}
                          </span>
                          <span className="font-black text-slate-900 dark:text-white px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                            นับจริง {req.dayCount} วัน
                          </span>
                          {Array.isArray(req.dates) && req.dates.length > 0 && (
                            <span className="text-[11px] text-slate-400">
                              ({req.dates.slice(0, 6).map(formatThaiDateShort).join(', ')}
                              {req.dates.length > 6 ? ` +${req.dates.length - 6}` : ''})
                            </span>
                          )}
                        </div>

                        <div className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-200/60 dark:border-slate-800">
                          <span className="font-semibold text-slate-400 block text-[10px]">
                            เหตุผลการลา:
                          </span>
                          <p className="mt-0.5 whitespace-pre-wrap break-words">{req.reason}</p>
                        </div>

                        {req.status !== 'pending' && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                            <span>
                              ดำเนินการโดย:{' '}
                              <strong className="text-slate-800 dark:text-slate-200">
                                {req.reviewedBy || 'HR'}
                              </strong>
                            </span>
                            {req.reviewedAt && (
                              <span>
                                · {format(new Date(req.reviewedAt), 'd MMM yyyy HH:mm', { locale: th })}
                              </span>
                            )}
                            {req.adminComment && (
                              <span className="text-amber-700 dark:text-amber-400 font-medium">
                                (เหตุผล/หมายเหตุ: {req.adminComment})
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right actions (HR / Super only) */}
                    {approveLeave && !isActionOpen && (
                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center flex-wrap">
                        {req.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => handleApprove(req)}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-xs active:scale-95 disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>อนุมัติ</span>
                            </button>
                            <button
                              type="button"
                              disabled={isProcessing}
                              onClick={() => {
                                setActiveAction({ requestId: req.id, mode: 'reject' });
                                setActionComment('');
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 text-xs font-bold border border-rose-300 dark:border-rose-800 transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>ไม่อนุมัติ</span>
                            </button>
                          </>
                        )}

                        {req.status === 'approved' && (
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => {
                              setActiveAction({ requestId: req.id, mode: 'cancel' });
                              setActionComment('');
                            }}
                            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-700 dark:bg-slate-800 dark:hover:bg-rose-950/60 dark:text-slate-300 dark:hover:text-rose-300 text-xs font-bold border border-slate-200 dark:border-slate-700 hover:border-rose-300 transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            title="ยกเลิกใบลาที่อนุมัติแล้วและคืนค่าเดิมในตารางกะ"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>ยกเลิกใบลา</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Inline Reject / Cancel Reason Form */}
                  {approveLeave && isActionOpen && (actionMode === 'reject' || actionMode === 'cancel') && (
                    <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 animate-in fade-in">
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                        {actionMode === 'reject'
                          ? 'ระบุเหตุผลที่ไม่อนุมัติ (บังคับกรอก):'
                          : 'ระบุเหตุผลที่ยกเลิกใบลาที่อนุมัติแล้ว (บังคับกรอก · ระบบจะคืนค่าตารางกะเดิมเฉพาะวันที่ยังเป็น "ลา"):'}
                      </label>
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={actionComment}
                        onChange={(e) => setActionComment(e.target.value)}
                        placeholder={
                          actionMode === 'reject'
                            ? 'เช่น ช่วงวันที่ขอลาติดงานสำคัญ / เอกสารไม่ครบถ้วน...'
                            : 'เช่น พนักงานแจ้งยกเลิกการลากลับมาทำงานตามปกติ...'
                        }
                        className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-rose-300 dark:border-rose-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-rose-500"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveAction(null);
                            setActionComment('');
                          }}
                          className="px-3 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          ปิด
                        </button>
                        <button
                          type="button"
                          disabled={isProcessing || !actionComment.trim()}
                          onClick={() =>
                            actionMode === 'reject'
                              ? handleReject(req)
                              : handleCancelApproved(req)
                          }
                          className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isProcessing
                            ? 'กำลังบันทึก...'
                            : actionMode === 'reject'
                            ? 'ยืนยันไม่อนุมัติ'
                            : 'ยืนยันยกเลิกใบลาและคืนตารางกะ'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
