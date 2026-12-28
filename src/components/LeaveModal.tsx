import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { format } from 'date-fns';
import { th } from 'date-fns/locale';
import { clsx } from 'clsx';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CalendarOff,
  CheckCircle2,
  ChevronDown,
  Clock,
  HelpCircle,
  Info,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { recordSystemAction } from '../lib/activityService';
import { AnimalAvatar } from './AnimalAvatar';
import { CycleScheduleDoc, LeaveRequest, LeaveStatus, LeaveType } from '../types';
import {
  LEAVE_STATUS_CONFIG,
  LEAVE_TYPE_ORDER,
  LEAVE_TYPES,
  calculateLeaveDays,
  countUsedLeaveDaysByYear,
  createLeaveRequest,
  deletePendingLeaveRequest,
  evaluateLeaveQuota,
  fetchMyLeaveRequests,
  findOverlappingLeave,
  formatLocalDateISO,
  formatThaiDate,
  formatThaiDateRange,
  formatThaiDateShort,
  getLeaveTypeConfig,
  loadSchedulesForDateRange,
} from '../lib/leaveService';

interface LeaveModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultTab?: 'my' | 'new';
}

export function LeaveModal({ isOpen, onClose, defaultTab = 'my' }: LeaveModalProps) {
  const { user } = useStore();

  const [activeTab, setActiveTab] = useState<'my' | 'new'>(defaultTab);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  useEffect(() => {
    if (isOpen) {
      setActiveTab(defaultTab);
    }
  }, [isOpen, defaultTab]);

  // Own leave requests (fetched via getDocs with where('employeeId', '==', user.uid))
  const [myRequests, setMyRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters on 'my' tab
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [statusFilter, setStatusFilter] = useState<'all' | LeaveStatus>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Form state ('new' tab)
  const todayISO = useMemo(() => formatLocalDateISO(new Date()), []);
  const [leaveType, setLeaveType] = useState<LeaveType>('sick');
  const [startDate, setStartDate] = useState<string>(todayISO);
  const [endDate, setEndDate] = useState<string>(todayISO);
  const [reason, setReason] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitSuccess, setSubmitSuccess] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Shift schedule cache for counting working days
  const scheduleCacheRef = useRef<Record<string, CycleScheduleDoc>>({});
  const [schedulesByCycle, setSchedulesByCycle] = useState<Record<string, CycleScheduleDoc>>({});
  const [isLoadingSchedule, setIsLoadingSchedule] = useState<boolean>(false);
  const [scheduleLoadError, setScheduleLoadError] = useState<string | null>(null);

  const loadMyLeaves = useCallback(async () => {
    if (!user?.uid) {
      setMyRequests([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchMyLeaveRequests(user.uid);
      setMyRequests(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'leave_requests');
      setLoadError('ไม่สามารถโหลดประวัติการลาได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    if (!isOpen) return;
    loadMyLeaves();
  }, [isOpen, loadMyLeaves]);

  // Load shift schedules covering startDate..endDate whenever date range changes
  useEffect(() => {
    if (!isOpen || !startDate || !endDate || endDate < startDate) return;

    let cancelled = false;
    async function loadScheds() {
      setIsLoadingSchedule(true);
      setScheduleLoadError(null);
      try {
        const loaded = await loadSchedulesForDateRange(
          startDate,
          endDate,
          scheduleCacheRef.current
        );
        if (!cancelled) {
          setSchedulesByCycle(loaded);
        }
      } catch (err) {
        console.error('Error loading shift schedules for leave:', err);
        if (!cancelled) {
          setScheduleLoadError('ไม่สามารถดึงตารางกะได้บางส่วน ระบบจะนับวันตามช่วงวันที่เลือก');
        }
      } finally {
        if (!cancelled) {
          setIsLoadingSchedule(false);
        }
      }
    }

    loadScheds();
    return () => {
      cancelled = true;
    };
  }, [isOpen, startDate, endDate]);

  // Available years for selector
  const availableYears = useMemo(() => {
    const yearSet = new Set<number>([currentYear - 1, currentYear, currentYear + 1]);
    myRequests.forEach((r) => {
      if (r.startDate) {
        const y = Number(r.startDate.slice(0, 4));
        if (!Number.isNaN(y)) yearSet.add(y);
      }
      if (Array.isArray(r.dates)) {
        r.dates.forEach((d) => {
          const y = Number(d.slice(0, 4));
          if (!Number.isNaN(y)) yearSet.add(y);
        });
      }
    });
    return Array.from(yearSet).sort((a, b) => b - a);
  }, [currentYear, myRequests]);

  // Used days by type for the selectedYear (calendar year, approved only, from dates[])
  const usedDaysInSelectedYear = useMemo(() => {
    if (!user?.uid) {
      return { sick: 0, personal: 0, vacation: 0, maternity: 0, military: 0 };
    }
    return countUsedLeaveDaysByYear(myRequests, user.uid, selectedYear);
  }, [myRequests, user?.uid, selectedYear]);

  // Date range validation
  const dateRangeError = useMemo(() => {
    if (!startDate || !endDate) return 'กรุณาเลือกวันเริ่มต้นและวันสิ้นสุด';
    if (endDate < startDate) return 'วันสิ้นสุดต้องไม่น้อยกว่าวันเริ่มต้น';
    return null;
  }, [startDate, endDate]);

  // Live calculation of leave days from shift schedule
  const calculation = useMemo(() => {
    if (!user?.uid || dateRangeError) {
      return {
        allCalendarDates: [],
        countedDates: [],
        dayCount: 0,
        skippedOffDates: [],
        skippedHolidayDates: [],
        missingScheduleDates: [],
        shortNotice: false,
        noticeDaysDiff: 0,
      };
    }
    return calculateLeaveDays({
      leaveType,
      startDate,
      endDate,
      employeeId: user.uid,
      schedulesByCycle,
    });
  }, [user?.uid, dateRangeError, leaveType, startDate, endDate, schedulesByCycle]);

  // Quota evaluation for the request's calendar year(s)
  const quotaEval = useMemo(() => {
    const fallbackYear = startDate ? Number(startDate.slice(0, 4)) : currentYear;
    if (!user?.uid) {
      return { byYear: [], overQuota: false };
    }
    return evaluateLeaveQuota({
      leaveType,
      countedDates: calculation.countedDates,
      existingRequests: myRequests,
      employeeId: user.uid,
      fallbackYear,
    });
  }, [user?.uid, leaveType, calculation.countedDates, myRequests, startDate, currentYear]);

  // Overlap detection against existing pending/approved leaves
  const overlappingLeave = useMemo(() => {
    if (!user?.uid || dateRangeError) return null;
    return findOverlappingLeave({
      startDate,
      endDate,
      existingRequests: myRequests,
      employeeId: user.uid,
    });
  }, [user?.uid, dateRangeError, startDate, endDate, myRequests]);

  // Filtered own leave list by year & status
  const displayedRequests = useMemo(() => {
    const yrPrefix = `${selectedYear}-`;
    return myRequests.filter((req) => {
      const matchStatus = statusFilter === 'all' || req.status === statusFilter;
      if (!matchStatus) return false;
      const inYear =
        (Array.isArray(req.dates) && req.dates.some((d) => d.startsWith(yrPrefix))) ||
        (req.startDate && req.startDate.startsWith(yrPrefix)) ||
        (req.endDate && req.endDate.startsWith(yrPrefix));
      return inYear;
    });
  }, [myRequests, selectedYear, statusFilter]);

  const pendingCount = useMemo(
    () => myRequests.filter((r) => r.status === 'pending').length,
    [myRequests]
  );

  // Submit leave request
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid) return;
    if (dateRangeError || overlappingLeave || calculation.dayCount <= 0 || !reason.trim()) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await createLeaveRequest({
        employeeId: user.uid,
        employeeName: user.name || 'พนักงาน',
        employeeUsername: user.username,
        employeeAvatarEmoji: user.avatarEmoji,
        leaveType,
        startDate,
        endDate,
        dates: calculation.countedDates,
        dayCount: calculation.dayCount,
        reason: reason.trim(),
        shortNotice: calculation.shortNotice,
        overQuota: quotaEval.overQuota,
      });

      recordSystemAction(user.uid, 'submit_leave');
      window.dispatchEvent(new CustomEvent('leave-requests-updated'));

      await loadMyLeaves();
      setSubmitSuccess(true);
      setReason('');
      setTimeout(() => {
        setSubmitSuccess(false);
        setActiveTab('my');
      }, 1400);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งใบลา กรุณาลองใหม่อีกครั้ง';
      if (!msg.includes('ซ้ำกับใบ')) {
        handleFirestoreError(err, OperationType.CREATE, 'leave_requests');
      }
      setSubmitError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete pending leave request
  const handleDeletePending = async (req: LeaveRequest) => {
    if (req.status !== 'pending') return;
    setDeletingId(req.id);
    setActionNotice(null);
    try {
      await deletePendingLeaveRequest(req.id);
      setMyRequests((prev) => prev.filter((item) => item.id !== req.id));
      setConfirmDeleteId(null);
      window.dispatchEvent(new CustomEvent('leave-requests-updated'));
      setActionNotice({ type: 'success', message: 'ลบคำขอลางานที่รออนุมัติเรียบร้อยแล้ว' });
      setTimeout(() => setActionNotice(null), 3500);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `leave_requests/${req.id}`);
      setActionNotice({ type: 'error', message: 'ไม่สามารถลบใบลาได้ กรุณาลองใหม่อีกครั้ง' });
    } finally {
      setDeletingId(null);
    }
  };

  if (!isOpen) return null;

  const selectedTypeConfig = LEAVE_TYPES[leaveType];
  const canSubmit =
    !isSubmitting &&
    !isLoadingSchedule &&
    !dateRangeError &&
    !overlappingLeave &&
    calculation.dayCount > 0 &&
    reason.trim().length > 0;

  const howToLeaveBox = (
    <div className="rounded-xl border border-teal-200/90 dark:border-teal-800/80 bg-teal-50/70 dark:bg-teal-950/35 overflow-hidden transition-colors">
      <button
        type="button"
        onClick={() => setIsGuideOpen((prev) => !prev)}
        aria-expanded={isGuideOpen}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-teal-100/60 dark:hover:bg-teal-900/40 transition cursor-pointer"
      >
        <span className="flex items-center gap-2 text-xs sm:text-sm font-bold text-teal-900 dark:text-teal-200">
          <HelpCircle className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          <span>วิธีขอลา</span>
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
              กด <strong className="text-slate-900 dark:text-white">&quot;กรอกฟอร์มขอลางาน&quot;</strong>
            </li>
            <li>เลือกประเภทลา และวันที่ลา</li>
            <li>ใส่เหตุผล แล้วกดส่ง</li>
            <li>
              รอ HR หรือหัวหน้างานอนุมัติ ดูผลได้ที่{' '}
              <strong className="text-slate-900 dark:text-white">&quot;ประวัติการลาของฉัน&quot;</strong>
            </li>
          </ol>
          <p className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200/90 dark:border-amber-800/80 rounded-lg px-3 py-2 leading-relaxed">
            <strong>หมายเหตุ:</strong> ลากิจและพักร้อนควรแจ้งล่วงหน้าอย่างน้อย 3 วัน / ส่งผิดลบเองได้ ถ้า HR หรือหัวหน้างานยังไม่อนุมัติ
          </p>
        </div>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-teal-600 via-emerald-600 to-teal-700 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white/15 flex items-center justify-center backdrop-blur-xs border border-white/20 shadow-xs shrink-0">
              <CalendarOff className="w-5 h-5 sm:w-6 sm:h-6 text-amber-200" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-full bg-white/20 text-white border border-white/20">
                  Thaiplus Leave
                </span>
                <span className="text-xs text-teal-100 hidden sm:inline truncate">
                  ระบบขอลางานและตรวจสอบวันลาประจำปี
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-white flex items-center gap-1.5 mt-0.5 truncate">
                ระบบขอลางานพนักงาน
                <span className="text-xs font-normal text-teal-100 hidden sm:inline">
                  (ลาเต็มวัน · คิดโควต้าตามปีปฏิทิน)
                </span>
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 sm:p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer shrink-0"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab & Year Bar */}
        <div className="px-4 sm:px-6 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-1 bg-slate-200/70 dark:bg-slate-800 p-1 rounded-xl overflow-x-auto max-w-full shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('my')}
              className={clsx(
                'px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap',
                activeTab === 'my'
                  ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              )}
            >
              <User className="w-3.5 h-3.5" />
              <span>ประวัติการลาของฉัน</span>
              {pendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-white tabular-nums">
                  {pendingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSubmitError(null);
                setActiveTab('new');
              }}
              className={clsx(
                'px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap',
                activeTab === 'new'
                  ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              )}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>กรอกฟอร์มขอลางาน</span>
            </button>
          </div>

          {activeTab === 'my' && (
            <div className="flex items-center justify-between sm:justify-end gap-2">
              <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1 rounded-xl shadow-2xs">
                <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                <div className="flex flex-col">
                  <span className="text-[9px] font-semibold text-slate-400 leading-none">
                    ปีปฏิทิน
                  </span>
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

              <button
                type="button"
                onClick={loadMyLeaves}
                disabled={loading}
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                title="โหลดข้อมูลล่าสุด"
              >
                <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
                <span>รีเฟรช</span>
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1">
          {/* TAB 1: NEW LEAVE REQUEST FORM */}
          {activeTab === 'new' && (
            <div className="max-w-2xl mx-auto py-1 space-y-3">
              {howToLeaveBox}
              <div className="bg-slate-50 dark:bg-slate-800/60 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs">
                <div className="flex items-center gap-2.5 mb-4 pb-3 border-b border-slate-200 dark:border-slate-700">
                  <div className="w-8 h-8 rounded-lg bg-teal-100 dark:bg-teal-950/80 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <CalendarOff className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      แบบฟอร์มขอลางาน (เต็มวัน)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      ระบบจะนับวันลาจากตารางกะงานโดยอัตโนมัติ (ไม่นับวันหยุด OFF และนักขัตฤกษ์ ยกเว้นลาคลอด)
                    </p>
                  </div>
                </div>

                {submitSuccess ? (
                  <div className="p-6 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-center animate-in fade-in">
                    <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto mb-2" />
                    <h4 className="text-base font-bold text-emerald-900 dark:text-emerald-200">
                      ส่งคำขอลางานเรียบร้อยแล้ว
                    </h4>
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1">
                      คำขอของคุณถูกส่งแล้ว รอ HR หรือหัวหน้างานอนุมัติ กำลังพากลับไปยังประวัติการลา...
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Employee Card */}
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AnimalAvatar
                          avatarEmoji={user?.avatarEmoji}
                          identifier={user?.username || user?.uid || 'user'}
                          name={user?.name || 'พนักงาน'}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block truncate">
                            {user?.name}
                          </span>
                          <span className="text-[10px] text-slate-400 block truncate">
                            @{user?.username || 'member'} · ผู้ขอลางาน
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-2 py-0.5 rounded-full border border-teal-200 dark:border-teal-800 shrink-0">
                        ลาเต็มวัน
                      </span>
                    </div>

                    {/* Leave Type Selector */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        ประเภทการลา <span className="text-rose-500">*</span>
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {LEAVE_TYPE_ORDER.map((typeKey) => {
                          const cfg = LEAVE_TYPES[typeKey];
                          const isSelected = leaveType === typeKey;
                          return (
                            <button
                              key={typeKey}
                              type="button"
                              onClick={() => setLeaveType(typeKey)}
                              className={clsx(
                                'p-2.5 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between',
                                isSelected ? cfg.buttonSelectedClass : cfg.buttonBorderClass
                              )}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="flex items-center gap-1.5 font-bold text-xs">
                                  <span className={clsx('w-2.5 h-2.5 rounded-full shrink-0', cfg.dotClass)} />
                                  <span>{cfg.label}</span>
                                </span>
                                {cfg.annualQuota !== null && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-white/80 dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 shrink-0">
                                    {cfg.annualQuota} วัน/ปี
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-tight">
                                {cfg.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Date Range */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          วันเริ่มต้นลา <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="date"
                          value={startDate}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            setStartDate(nextStart);
                            if (nextStart && (!endDate || endDate < nextStart)) {
                              setEndDate(nextStart);
                            }
                          }}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          วันสิ้นสุดลา <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="date"
                          min={startDate}
                          value={endDate}
                          onChange={(e) => setEndDate(e.target.value)}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                          required
                        />
                      </div>
                    </div>

                    {dateRangeError && (
                      <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span className="font-semibold">{dateRangeError}</span>
                      </div>
                    )}

                    {/* Live Calculation & Quota Preview Box */}
                    {!dateRangeError && (
                      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                            <Calendar className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                            สรุปการนับวันลาและสิทธิ์คงเหลือ ({selectedTypeConfig.label})
                          </span>
                          {isLoadingSchedule ? (
                            <span className="text-[11px] text-slate-400 flex items-center gap-1">
                              <RefreshCw className="w-3 h-3 animate-spin" />
                              กำลังตรวจตารางกะ...
                            </span>
                          ) : (
                            <span className="text-sm font-black text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-2.5 py-0.5 rounded-lg border border-teal-200 dark:border-teal-800">
                              นับได้ {calculation.dayCount} วัน
                            </span>
                          )}
                        </div>

                        {scheduleLoadError && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800">
                            {scheduleLoadError}
                          </div>
                        )}

                        {/* Breakdown of counted / skipped dates */}
                        {!isLoadingSchedule && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                            <div>
                              ช่วงวันที่เลือก: <strong>{formatThaiDateRange(startDate, endDate)}</strong> (รวมตามปฏิทิน {calculation.allCalendarDates.length} วัน)
                            </div>

                            {!selectedTypeConfig.countCalendarDays &&
                              (calculation.skippedOffDates.length > 0 ||
                                calculation.skippedHolidayDates.length > 0) && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {calculation.skippedOffDates.length > 0 && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                      ไม่นับวันหยุด (OFF) {calculation.skippedOffDates.length} วัน
                                    </span>
                                  )}
                                  {calculation.skippedHolidayDates.length > 0 && (
                                    <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                                      ไม่นับวันนักขัตฤกษ์ {calculation.skippedHolidayDates.length} วัน
                                    </span>
                                  )}
                                </div>
                              )}

                            {selectedTypeConfig.countCalendarDays && (
                              <div className="text-purple-700 dark:text-purple-300 font-medium">
                                ลาคลอดนับทุกวันตามปฏิทิน (รวมวันหยุดประจำและวันนักขัตฤกษ์)
                              </div>
                            )}

                            {/* Quota per calendar year */}
                            <div className="pt-2 mt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                              {quotaEval.byYear.map((item) => (
                                <div
                                  key={item.year}
                                  className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 dark:bg-slate-800/70 px-3 py-2 rounded-lg border border-slate-200/70 dark:border-slate-700"
                                >
                                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                                    ปี พ.ศ. {item.year + 543} ({item.year})
                                  </span>
                                  {item.quota === null ? (
                                    <span className="font-bold text-slate-800 dark:text-slate-100">
                                      ใช้ไปแล้ว {item.usedDays} วัน
                                      {item.requestDays > 0 && (
                                        <span className="text-slate-500 dark:text-slate-400 font-normal ml-1.5">
                                          (ครั้งนี้ +{item.requestDays} วัน)
                                        </span>
                                      )}
                                    </span>
                                  ) : (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span>
                                        ใช้ไปแล้ว <strong>{item.usedDays}</strong> / {item.quota} วัน
                                      </span>
                                      <span
                                        className={clsx(
                                          'font-bold px-2 py-0.5 rounded-md',
                                          item.isOverQuota
                                            ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                            : 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                        )}
                                      >
                                        {item.remainingBefore !== null && item.remainingBefore >= 0
                                          ? `คงเหลือ ${item.remainingBefore} วัน`
                                          : `เกินไปแล้ว ${Math.abs(item.remainingBefore || 0)} วัน`}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Missing schedule notice (still counted!) */}
                        {!isLoadingSchedule && calculation.missingScheduleDates.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200 text-xs flex items-start gap-2">
                            <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-bold block">
                                มีวันที่ยังไม่มีข้อมูลในตารางกะ ({calculation.missingScheduleDates.length} วัน) — ระบบนับเป็นวันลาให้แล้ว
                              </span>
                              <span className="text-[11px] text-sky-800 dark:text-sky-300">
                                วันที่:{' '}
                                {calculation.missingScheduleDates
                                  .slice(0, 8)
                                  .map(formatThaiDateShort)
                                  .join(', ')}
                                {calculation.missingScheduleDates.length > 8
                                  ? ` และอีก ${calculation.missingScheduleDates.length - 8} วัน`
                                  : ''}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Zero counted days error */}
                        {!isLoadingSchedule && calculation.dayCount === 0 && (
                          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2 font-semibold">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>ช่วงวันที่เลือกเป็นวันหยุด (OFF/นักขัตฤกษ์) ทั้งหมด ไม่พบวันทำงานที่จะนับเป็นวันลา</span>
                          </div>
                        )}

                        {/* Warning: Short notice (< 3 days) - ALLOWED to submit with badge */}
                        {!isLoadingSchedule && calculation.shortNotice && (
                          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-bold block">
                                แจ้งล่วงหน้าไม่ถึง {selectedTypeConfig.minNoticeDays} วัน
                              </span>
                              <span className="text-[11px] text-amber-800 dark:text-amber-300">
                                {selectedTypeConfig.label}ควรแจ้งล่วงหน้าอย่างน้อย {selectedTypeConfig.minNoticeDays} วัน คุณยังสามารถส่งคำขอได้ แต่ระบบจะติดป้ายเตือนให้ผู้อนุมัติเห็น
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Warning: Over quota - ALLOWED to submit with badge */}
                        {!isLoadingSchedule && quotaEval.overQuota && (
                          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-bold block text-rose-700 dark:text-rose-300">
                                จำนวนวันลาเกินโควต้าประจำปี ({selectedTypeConfig.annualQuota} วัน)
                              </span>
                              <span className="text-[11px] text-amber-800 dark:text-amber-300">
                                คุณยังสามารถส่งคำขอได้ แต่ระบบจะติดป้าย "เกินโควต้า" ให้ผู้อนุมัติพิจารณา
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Error: Overlap - BLOCKED */}
                        {overlappingLeave && (
                          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
                            <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-bold block">
                                ห้ามส่งช่วงวันที่ซ้ำกับใบลาเดิม
                              </span>
                              <span className="text-[11px]">
                                ซ้ำกับใบ{getLeaveTypeConfig(overlappingLeave.leaveType).label} วันที่{' '}
                                {formatThaiDateRange(overlappingLeave.startDate, overlappingLeave.endDate)} (สถานะ:{' '}
                                {LEAVE_STATUS_CONFIG[overlappingLeave.status].label})
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Reason */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        เหตุผลการลางาน <span className="text-rose-500">*</span>
                      </label>
                      <textarea
                        rows={3}
                        maxLength={1000}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="ระบุเหตุผลการลา เช่น ไม่สบายมีไข้, ธุระส่วนตัวที่อำเภอ, พักผ่อนประจำปี..."
                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                        required
                      />
                    </div>

                    {submitError && (
                      <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2 font-medium">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{submitError}</span>
                      </div>
                    )}

                    {/* Submit Button */}
                    <div className="pt-1">
                      <button
                        type="submit"
                        disabled={!canSubmit}
                        className={clsx(
                          'w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white transition flex items-center justify-center gap-2 shadow-md active:scale-98',
                          !canSubmit
                            ? 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed shadow-none'
                            : 'bg-teal-600 hover:bg-teal-700 shadow-teal-500/20 cursor-pointer'
                        )}
                      >
                        {isSubmitting ? (
                          <span>กำลังส่งคำขอลางาน...</span>
                        ) : overlappingLeave ? (
                          <>
                            <XCircle className="w-4 h-4" />
                            <span>ช่วงวันที่ซ้ำกับใบลาเดิม ไม่สามารถส่งได้</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-4 h-4" />
                            <span>
                              ส่งคำขอ{selectedTypeConfig.label} ({calculation.dayCount} วัน)
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: MY LEAVE HISTORY & QUOTA SUMMARY */}
          {activeTab === 'my' && (
            <div className="space-y-4">
              {howToLeaveBox}
              {/* Annual Quota Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {LEAVE_TYPE_ORDER.map((typeKey) => {
                  const cfg = LEAVE_TYPES[typeKey];
                  const used = usedDaysInSelectedYear[typeKey] || 0;
                  const remaining = cfg.annualQuota !== null ? cfg.annualQuota - used : null;
                  const isOver = remaining !== null && remaining < 0;

                  return (
                    <div
                      key={typeKey}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col justify-between"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                        <span className={clsx('w-2 h-2 rounded-full shrink-0', cfg.dotClass)} />
                        <span className="truncate">{cfg.shortLabel}</span>
                      </div>

                      {cfg.annualQuota === null ? (
                        <div className="mt-2">
                          <div className="text-base font-black text-slate-900 dark:text-white tabular-nums">
                            ใช้ไปแล้ว {used} วัน
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            ปี พ.ศ. {selectedYear + 543}
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2">
                          <div className="text-base font-black text-slate-900 dark:text-white tabular-nums">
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

              {actionNotice && (
                <div
                  className={clsx(
                    'p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2',
                    actionNotice.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                      : 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                  )}
                >
                  <span>{actionNotice.message}</span>
                  <button
                    type="button"
                    onClick={() => setActionNotice(null)}
                    className="p-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs overflow-x-auto max-w-full">
                  {(
                    [
                      { id: 'all', label: 'ทั้งหมด' },
                      { id: 'pending', label: 'รออนุมัติ' },
                      { id: 'approved', label: 'อนุมัติแล้ว' },
                      { id: 'rejected', label: 'ไม่อนุมัติ' },
                      { id: 'cancelled', label: 'ยกเลิกแล้ว' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
                      className={clsx(
                        'px-2.5 py-1 rounded-lg font-medium transition cursor-pointer whitespace-nowrap',
                        statusFilter === tab.id
                          ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 font-bold shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('new')}
                  className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>ยื่นใบลาใหม่</span>
                </button>
              </div>

              {/* Leave List */}
              {loading ? (
                <div className="py-12 text-center text-slate-400 text-sm">
                  กำลังโหลดประวัติการลา...
                </div>
              ) : loadError ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                    {loadError}
                  </p>
                  <button
                    type="button"
                    onClick={loadMyLeaves}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
                  >
                    ลองใหม่
                  </button>
                </div>
              ) : displayedRequests.length === 0 ? (
                <div className="py-12 text-center bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 space-y-2">
                  <CalendarOff className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
                  <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    ไม่พบประวัติการลาในปี พ.ศ. {selectedYear + 543}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {displayedRequests.map((req) => {
                    const typeCfg = getLeaveTypeConfig(req.leaveType);
                    const statusCfg = LEAVE_STATUS_CONFIG[req.status] || LEAVE_STATUS_CONFIG.pending;
                    const isConfirmingDelete = confirmDeleteId === req.id;

                    return (
                      <div
                        key={req.id}
                        className={clsx(
                          'p-4 rounded-2xl border transition',
                          req.status === 'pending'
                            ? 'bg-amber-50/30 dark:bg-amber-950/15 border-amber-200 dark:border-amber-800/70'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        )}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1.5 min-w-0 flex-1">
                            {/* Badges row */}
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={clsx(
                                  'px-2 py-0.5 rounded-md text-[11px] font-bold border inline-flex items-center gap-1',
                                  typeCfg.badgeClass
                                )}
                              >
                                <span className={clsx('w-1.5 h-1.5 rounded-full', typeCfg.dotClass)} />
                                {typeCfg.label}
                              </span>

                              <span
                                className={clsx(
                                  'px-2 py-0.5 rounded-full text-[11px] font-bold border',
                                  statusCfg.badgeClass
                                )}
                              >
                                {statusCfg.label}
                              </span>

                              {req.shortNotice && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                                  แจ้งล่วงหน้าไม่ถึง 3 วัน
                                </span>
                              )}

                              {req.overQuota && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                                  เกินโควต้าประจำปี
                                </span>
                              )}
                            </div>

                            {/* Date & Day Count */}
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700 dark:text-slate-200">
                              <span className="font-bold text-teal-700 dark:text-teal-400 flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5" />
                                {formatThaiDateRange(req.startDate, req.endDate)}
                              </span>
                              <span className="font-black px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white">
                                นับจริง {req.dayCount} วัน
                              </span>
                              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                ส่งเมื่อ{' '}
                                {req.createdAt
                                  ? format(new Date(req.createdAt), 'd MMM yyyy HH:mm', { locale: th })
                                  : '-'}
                              </span>
                            </div>

                            {/* Reason */}
                            <div className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-200/60 dark:border-slate-800">
                              <span className="text-[10px] font-semibold text-slate-400 block">
                                เหตุผลการลา:
                              </span>
                              <p className="mt-0.5 whitespace-pre-wrap break-words">{req.reason}</p>
                            </div>

                            {/* Review details */}
                            {req.status !== 'pending' && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>
                                  ดำเนินการโดย:{' '}
                                  <strong className="text-slate-700 dark:text-slate-200">
                                    {req.reviewedBy || 'HR'}
                                  </strong>
                                </span>
                                {req.reviewedAt && (
                                  <span>
                                    · {format(new Date(req.reviewedAt), 'd MMM yyyy HH:mm', { locale: th })}
                                  </span>
                                )}
                                {req.adminComment && (
                                  <span className="text-amber-700 dark:text-amber-300 font-medium">
                                    (เหตุผล/หมายเหตุ: {req.adminComment})
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Delete action (ONLY when pending) */}
                          {req.status === 'pending' && (
                            <div className="shrink-0 flex items-center gap-1.5 self-end sm:self-start">
                              {!isConfirmingDelete ? (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(req.id)}
                                  className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-800/80 transition flex items-center gap-1 cursor-pointer"
                                  title="ลบใบลาที่ยังรออนุมัติ"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>ลบใบลา</span>
                                </button>
                              ) : (
                                <div className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/60 px-2.5 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800">
                                  <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                                    ยืนยันลบ?
                                  </span>
                                  <button
                                    type="button"
                                    disabled={deletingId === req.id}
                                    onClick={() => handleDeletePending(req)}
                                    className="px-2 py-0.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    {deletingId === req.id ? 'กำลังลบ...' : 'ลบ'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-medium border border-slate-200 dark:border-slate-700 cursor-pointer"
                                  >
                                    ยกเลิก
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
