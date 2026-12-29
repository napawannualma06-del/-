import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  where,
} from 'firebase/firestore';
import { format } from 'date-fns';
import { clsx } from 'clsx';
import type ExcelJS from 'exceljs';
import { auth, db } from '../lib/firebase';
import { useStore } from '../store/useStore';
import { usePermissions } from '../lib/permissions';
import {
  HRPrivateData,
  HRProfile,
  PayrollItemDefinition,
  PayrollItemType,
  PayrollSalaryProration,
  PayrollSettingsDoc,
  PayrollSlip,
  PayrollSlipItem,
  TaxCertificateDoc,
} from '../types';
import {
  HR_PRIVATE_IDLE_TIMEOUT_MS,
  fetchHRPrivateEmployee,
  fetchHRProfiles,
  getDefaultHRProfile,
  getLocalTodayYMD,
  isResignedBefore,
  lockHrAdminEmailSession,
  maskEmailForDisplay,
  maskSensitiveNumber,
  reverifyGoogleSessionForUnlock,
  signInHrAdminEmail,
} from '../lib/hrService';
import {
  ApprovedOTHoursByType,
  SalaryProrationResult,
  areOTMultipliersComplete,
  calculatePayrollSlipValues,
  calculateSalaryProration,
  calculateYTDTotals,
  checkPayItemUsedInConfirmedSlips,
  fetchEmployeeCycleApprovedAdvance,
  fetchEmployeeCycleApprovedOT,
  fetchEmployeeYearConfirmedSlips,
  fetchPayrollSettings,
  fetchPayrollSlip,
  formatProrationLabel,
  formatStartDateThaiDayMonth,
  getDefaultPayDate,
  getDefaultPayrollSettings,
  getPayrollSlipDocId,
  getYearFromCycleKey,
  round2,
  savePayrollSettings,
  savePayrollSlip,
  unconfirmPayrollSlip,
} from '../lib/payrollService';
import { getAvailableOTCycles, getOTCycleFromDate, getOTCycleInfo } from '../lib/otUtils';
import { AnimalAvatar } from './AnimalAvatar';
import {
  PayslipDocument,
  PayslipYTDInfo,
  downloadBatchPayslipsPdf,
  downloadSinglePayslipPdf,
  formatPaidDateShort,
} from './PayslipDocument';
import {
  TaxCertificate50TawiData,
  TaxCertificate50TawiDocument,
  downloadBatch50TawiPdf,
  downloadSingle50TawiPdf,
  isValidThaiCitizenId,
} from './TaxCertificate50TawiDocument';

const TOOL_LOAD_ERROR_MESSAGE = 'โหลดเครื่องมือไม่สำเร็จ กรุณาลองใหม่';

async function loadExcelJS(): Promise<typeof ExcelJS> {
  try {
    const mod = await import('exceljs');
    return (mod.default || mod) as typeof ExcelJS;
  } catch (err) {
    console.error('Failed to load exceljs:', err);
    throw new Error(TOOL_LOAD_ERROR_MESSAGE);
  }
}

interface EmployeeRowComputedData {
  privateData: HRPrivateData;
  otHours: ApprovedOTHoursByType;
  approvedAdvance: number;
  slip: PayrollSlip | null;
}

/**
 * UI-only wrapper สำหรับตารางที่อาจเลื่อนแนวนอนได้:
 * ตรวจจับสถานะการเลื่อนซ้าย/ขวาเพื่อแสดงเงาจางที่ขอบตารางและขอบคอลัมน์ sticky
 */
function ScrollableTableContainer({
  children,
  className,
  scrollClassName,
  hasRightSticky = false,
}: {
  children: React.ReactNode;
  className?: string;
  scrollClassName?: string;
  hasRightSticky?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollState, setScrollState] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const canScrollLeft = el.scrollLeft > 2;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setScrollState((prev) =>
      prev.canScrollLeft === canScrollLeft && prev.canScrollRight === canScrollRight
        ? prev
        : { canScrollLeft, canScrollRight }
    );
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScrollState) : null;
    if (ro) {
      ro.observe(el);
      if (el.firstElementChild) {
        ro.observe(el.firstElementChild);
      }
    }
    window.addEventListener('resize', updateScrollState);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateScrollState);
    };
  }, [updateScrollState]);

  return (
    <div
      className={clsx('group/scroll relative', className)}
      data-can-scroll-left={scrollState.canScrollLeft ? 'true' : 'false'}
      data-can-scroll-right={scrollState.canScrollRight ? 'true' : 'false'}
    >
      <div
        ref={scrollRef}
        onScroll={updateScrollState}
        className={clsx(scrollClassName || 'overflow-x-auto')}
      >
        {children}
      </div>
      {scrollState.canScrollRight && (
        <div
          aria-hidden="true"
          className={clsx(
            'pointer-events-none absolute top-0 bottom-0 right-0 z-20 w-8 bg-gradient-to-l from-slate-900/15 via-slate-900/5 to-transparent dark:from-black/55 dark:via-black/20 dark:to-transparent transition-opacity',
            hasRightSticky && 'md:hidden'
          )}
        />
      )}
    </div>
  );
}

export function AdminPayrollDashboard() {
  const { user, registeredUsers } = useStore();
  const {
    viewHRPrivate,
    editHRPrivate,
    canAutoUnlockHRByGoogle,
    isHrAdminUnlocked,
    authEmail,
  } = usePermissions();

  // Cycle & Pay Date
  const availableCycles = useMemo(() => getAvailableOTCycles(), []);
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    return getOTCycleFromDate(todayStr).startDate.slice(0, 7);
  });

  const selectedCycleInfo = useMemo(() => {
    return (
      availableCycles.find((c) => c.cycleKey === selectedCycleKey) ||
      availableCycles[1] ||
      availableCycles[0]
    );
  }, [availableCycles, selectedCycleKey]);

  const [payDate, setPayDate] = useState<string>(() => getDefaultPayDate(selectedCycleKey));

  // Basic HR Profiles & Payroll Settings (system_settings)
  const [profiles, setProfiles] = useState<Record<string, HRProfile>>({});
  const [settings, setSettings] = useState<PayrollSettingsDoc>(() => getDefaultPayrollSettings());
  const [baseLoading, setBaseLoading] = useState<boolean>(true);
  const [baseLoadError, setBaseLoadError] = useState<boolean>(false);
  const [baseReloadCount, setBaseReloadCount] = useState<number>(0);

  // HR Confidential Unlock State (Firebase Email/Password Auth or Google HR/Super/Executive Role)
  const [isHrUnlocked, setIsHrUnlocked] = useState<boolean>(false);
  const [hrUnlockedEmail, setHrUnlockedEmail] = useState<string | null>(null);
  const [isGoogleHrManuallyLocked, setIsGoogleHrManuallyLocked] = useState<boolean>(false);
  const [showUnlockModal, setShowUnlockModal] = useState<boolean>(false);
  const lastHrActivityRef = useRef<number>(Date.now());

  // Employee Confidential & Cycle Payroll Data (loaded per employee when unlocked)
  const [rowDataMap, setRowDataMap] = useState<Record<string, EmployeeRowComputedData>>({});
  const [rowsLoading, setRowsLoading] = useState<boolean>(false);
  const [rowsLoadError, setRowsLoadError] = useState<string | null>(null);
  const [rowsReloadCount, setRowsReloadCount] = useState<number>(0);

  // UI State
  const [activeSubTab, setActiveSubTab] = useState<
    'slips' | 'summary_report' | 'tax_50tawi' | 'annual_summary'
  >('slips');
  const [summaryReloadTrigger, setSummaryReloadTrigger] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'not_created' | 'draft' | 'confirmed'>(
    'all'
  );
  const [showResignedEmployees, setShowResignedEmployees] = useState<boolean>(false);
  const todayYMD = getLocalTodayYMD();
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [activeEmployeeId, setActiveEmployeeId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [syncingDraftPayDates, setSyncingDraftPayDates] = useState<boolean>(false);
  const [confirmSyncDraftsState, setConfirmSyncDraftsState] = useState<{
    cycleKey: string;
    targetPayDate: string;
    targets: Array<{
      employeeId: string;
      employeeName: string;
      currentPayDate: string;
    }>;
  } | null>(null);

  // PDF Preview & Download States
  const [previewSlipData, setPreviewSlipData] = useState<{
    slip: PayrollSlip;
    employeeUsername?: string;
    employeeCode?: string;
    ytdTotals: PayslipYTDInfo;
  } | null>(null);
  const [loadingPreviewEmpId, setLoadingPreviewEmpId] = useState<string | null>(null);
  const [downloadingSingleEmpId, setDownloadingSingleEmpId] = useState<string | null>(null);
  const [downloadingBatchPdf, setDownloadingBatchPdf] = useState<boolean>(false);

  const [singlePrintJob, setSinglePrintJob] = useState<{
    slip: PayrollSlip;
    employeeUsername?: string;
    employeeCode?: string;
    fullName: string;
    ytdTotals: PayslipYTDInfo;
  } | null>(null);
  const singlePrintRef = useRef<HTMLDivElement | null>(null);

  const [batchPrintJobs, setBatchPrintJobs] = useState<
    Array<{
      slip: PayrollSlip;
      employeeUsername?: string;
      employeeCode?: string;
      ytdTotals: PayslipYTDInfo;
    }>
  >([]);
  const batchPrintContainerRef = useRef<HTMLDivElement | null>(null);

  // Sync Firebase Auth state for email/password provider OR Google role (hr, super, executive)
  useEffect(() => {
    if (isHrAdminUnlocked && authEmail) {
      setIsHrUnlocked(true);
      setHrUnlockedEmail(authEmail);
      lastHrActivityRef.current = Date.now();
    } else if (canAutoUnlockHRByGoogle && !isGoogleHrManuallyLocked && authEmail) {
      setIsHrUnlocked(true);
      setHrUnlockedEmail(authEmail);
      lastHrActivityRef.current = Date.now();
    } else {
      setIsHrUnlocked(false);
      setHrUnlockedEmail(null);
    }
  }, [isHrAdminUnlocked, canAutoUnlockHRByGoogle, isGoogleHrManuallyLocked, authEmail]);

  const handleRequestUnlockHr = useCallback(() => {
    setShowUnlockModal(true);
  }, []);

  const handleLockHrPrivate = useCallback(async (isAutoTimeout = false) => {
    await lockHrAdminEmailSession();
    setIsGoogleHrManuallyLocked(true);
    setIsHrUnlocked(false);
    setHrUnlockedEmail(null);
    setActiveEmployeeId(null);
    setConfirmSyncDraftsState(null);
    setPreviewSlipData(null);
    setSinglePrintJob(null);
    setBatchPrintJobs([]);
    setRowDataMap({});
    if (isAutoTimeout) {
      setStatusNotice({
        type: 'error',
        message: 'ล็อกข้อมูลสลิปเงินเดือนอัตโนมัติเนื่องจากไม่มีการใช้งานเกิน 1 ชั่วโมง',
      });
    } else {
      setStatusNotice({
        type: 'success',
        message: 'ล็อกข้อมูลลับสลิปเงินเดือนเรียบร้อยแล้ว',
      });
      setTimeout(() => setStatusNotice(null), 4000);
    }
  }, []);

  // Auto-lock after 1 hour of inactivity
  useEffect(() => {
    if (!isHrUnlocked) return;

    lastHrActivityRef.current = Date.now();
    const updateActivity = () => {
      lastHrActivityRef.current = Date.now();
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'click'];
    events.forEach((ev) => window.addEventListener(ev, updateActivity, { passive: true }));

    const timer = window.setInterval(() => {
      if (Date.now() - lastHrActivityRef.current >= HR_PRIVATE_IDLE_TIMEOUT_MS) {
        handleLockHrPrivate(true);
      }
    }, 15000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, updateActivity));
      window.clearInterval(timer);
    };
  }, [isHrUnlocked, handleLockHrPrivate]);

  // Load basic HR profiles & payroll_settings once on mount
  useEffect(() => {
    let isCancelled = false;

    async function loadBaseSettings() {
      setBaseLoading(true);
      setBaseLoadError(false);
      try {
        const [hrDoc, payrollCfg] = await Promise.all([
          fetchHRProfiles(),
          fetchPayrollSettings(),
        ]);
        if (isCancelled) return;
        setProfiles(hrDoc.profiles || {});
        setSettings(payrollCfg);
        const savedPayDate = payrollCfg.defaultPayDates?.[selectedCycleKey];
        if (savedPayDate) {
          setPayDate(savedPayDate);
        } else {
          setPayDate(getDefaultPayDate(selectedCycleKey));
        }
      } catch (err) {
        console.error('Error loading payroll base settings:', err);
        if (!isCancelled) {
          setBaseLoadError(true);
        }
      } finally {
        if (!isCancelled) {
          setBaseLoading(false);
        }
      }
    }

    loadBaseSettings();
    return () => {
      isCancelled = true;
    };
  }, [baseReloadCount]);

  // Update payDate default when cycle changes
  useEffect(() => {
    const saved = settings.defaultPayDates?.[selectedCycleKey];
    setPayDate(saved || getDefaultPayDate(selectedCycleKey));
    setConfirmSyncDraftsState(null);
  }, [selectedCycleKey, settings.defaultPayDates]);

  // Active employees excluding rejected and notEmployee
  const visibleEmployees = useMemo(() => {
    return (registeredUsers || [])
      .filter((u) => u.accountStatus !== 'rejected')
      .filter((u) => !profiles[u.uid]?.notEmployee)
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [registeredUsers, profiles]);

  // Load per-employee confidential salary, slip, approved OT, and approved advance for selectedCycleKey when unlocked
  useEffect(() => {
    if (!isHrUnlocked || baseLoading || baseLoadError) {
      setRowDataMap({});
      setRowsLoadError(null);
      setRowsLoading(false);
      return;
    }

    if (visibleEmployees.length === 0) {
      setRowDataMap({});
      setRowsLoadError(null);
      setRowsLoading(false);
      return;
    }

    let isCancelled = false;

    async function loadCycleEmployeeData() {
      setRowsLoading(true);
      setRowsLoadError(null);
      try {
        const entries = await Promise.all(
          visibleEmployees.map(async (emp) => {
            const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
            const fallbackName = p.fullName || emp.name;
            const [priv, slip, otHours, advTotal] = await Promise.all([
              fetchHRPrivateEmployee(emp.uid, fallbackName),
              fetchPayrollSlip(selectedCycleKey, emp.uid),
              fetchEmployeeCycleApprovedOT(emp.uid, selectedCycleKey),
              fetchEmployeeCycleApprovedAdvance(emp.uid, selectedCycleKey),
            ]);
            return [
              emp.uid,
              {
                privateData: priv,
                otHours,
                approvedAdvance: advTotal,
                slip,
              } as EmployeeRowComputedData,
            ] as const;
          })
        );

        if (isCancelled) return;
        const nextMap: Record<string, EmployeeRowComputedData> = {};
        entries.forEach(([uid, data]) => {
          nextMap[uid] = data;
        });
        setRowDataMap(nextMap);
      } catch (err: any) {
        console.error('Error loading payroll rows:', err);
        if (!isCancelled) {
          const code = err?.code || '';
          if (code === 'permission-denied' || String(err?.message || '').includes('permission')) {
            setRowsLoadError(
              'ไม่มีสิทธิ์เข้าถึงข้อมูลสลิปเงินเดือนและข้อมูลลับ HR (เฉพาะอีเมลแอดมินที่ได้รับอนุญาตเท่านั้น) ระบบปิดปุ่มบันทึกและยืนยัน'
            );
          } else {
            setRowsLoadError(
              'โหลดข้อมูลสลิปเงินเดือนไม่สำเร็จ กรุณากดโหลดใหม่ (ระบบปิดปุ่มบันทึกและยืนยันเพื่อป้องกันข้อมูลผิดพลาด)'
            );
          }
        }
      } finally {
        if (!isCancelled) {
          setRowsLoading(false);
        }
      }
    }

    loadCycleEmployeeData();
    return () => {
      isCancelled = true;
    };
  }, [
    isHrUnlocked,
    baseLoading,
    baseLoadError,
    visibleEmployees,
    profiles,
    selectedCycleKey,
    rowsReloadCount,
  ]);

  const multipliersReady = useMemo(() => areOTMultipliersComplete(settings), [settings]);

  // Compute display row values for each employee
  const computedRows = useMemo(() => {
    return visibleEmployees.map((emp) => {
      const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
      const rowData = rowDataMap[emp.uid];
      const slip = rowData?.slip || null;
      const priv = rowData?.privateData;
      const hasSalary = Boolean(priv && Number(priv.salary) > 0);
      const status: 'not_created' | 'draft' | 'confirmed' = slip ? slip.status : 'not_created';

      // If slip is already confirmed or saved as draft, we can show its stored values or live preview
      let salary = 0;
      let otTotal = 0;
      let totalEarnings = 0;
      let totalDeductions = 0;
      let netPay = 0;
      let canDisplayNumbers = false;
      let proration: PayrollSalaryProration | undefined = undefined;
      let prorationInfo: SalaryProrationResult | null = null;

      if (slip && slip.status === 'confirmed') {
        salary = slip.salary;
        otTotal = slip.otTotal;
        totalEarnings = slip.totalEarnings;
        totalDeductions = slip.totalDeductions;
        netPay = slip.netPay;
        proration = slip.proration;
        canDisplayNumbers = true;
      } else if (rowData && multipliersReady) {
        // Build default items from existing draft slip or 0
        const existingItemMap = new Map<string, PayrollSlipItem>();
        slip?.items?.forEach((it) => existingItemMap.set(it.id, it));

        const activeItems: PayrollSlipItem[] = settings.payItems
          .filter((def) => def.enabled || existingItemMap.has(def.id))
          .map((def) => {
            const prev = existingItemMap.get(def.id);
            return {
              id: def.id,
              name: def.name,
              nameEn: def.nameEn,
              type: def.type,
              amount: Number(prev?.amount) || 0,
              ...(prev?.paidDate ? { paidDate: prev.paidDate } : {}),
            };
          });

        const calc = calculatePayrollSlipValues({
          privateData: rowData.privateData,
          otHours: rowData.otHours,
          settings,
          approvedAdvanceAmount: rowData.approvedAdvance,
          withholdingTax: slip?.withholdingTax || 0,
          items: activeItems,
          startDate: p.startDate,
          cycleKey: selectedCycleKey,
          lastWorkingDate: p.lastWorkingDate,
        });

        salary = calc.salary;
        otTotal = calc.otTotal;
        totalEarnings = calc.totalEarnings;
        totalDeductions = calc.totalDeductions;
        netPay = calc.netPay;
        proration = calc.proration;
        prorationInfo = calc.prorationInfo;
        canDisplayNumbers = true;
      } else if (priv) {
        prorationInfo = calculateSalaryProration(
          Number(priv.salary) || 0,
          p.startDate,
          selectedCycleKey,
          p.lastWorkingDate
        );
        salary = prorationInfo.proratedSalary;
        proration = prorationInfo.isProrated ? prorationInfo.proration : undefined;
      }

      const isResignedBeforeCycle = isResignedBefore(p, selectedCycleInfo.startDate);
      const hasCycleActivity =
        Boolean(slip) ||
        (rowData ? rowData.otHours.totalHours > 0 || rowData.approvedAdvance > 0 : false);
      const shouldHideWhenResigned = Boolean(
        rowData && isResignedBeforeCycle && !hasCycleActivity
      );

      return {
        emp,
        profile: p,
        rowData,
        slip,
        status,
        hasSalary,
        salary,
        proration,
        prorationInfo,
        otTotal,
        totalEarnings,
        totalDeductions,
        netPay,
        canDisplayNumbers,
        shouldHideWhenResigned,
      };
    });
  }, [
    visibleEmployees,
    profiles,
    rowDataMap,
    multipliersReady,
    settings,
    selectedCycleKey,
    selectedCycleInfo.startDate,
  ]);

  const hiddenResignedCount = useMemo(
    () => computedRows.filter((r) => r.shouldHideWhenResigned).length,
    [computedRows]
  );

  const tableRows = useMemo(
    () =>
      showResignedEmployees
        ? computedRows
        : computedRows.filter((r) => !r.shouldHideWhenResigned),
    [computedRows, showResignedEmployees]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tableRows.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (r.emp.name || '').toLowerCase().includes(q) ||
        (r.emp.username || '').toLowerCase().includes(q) ||
        (r.profile.fullName || '').toLowerCase().includes(q) ||
        (r.profile.nickname || '').toLowerCase().includes(q) ||
        (r.profile.position || '').toLowerCase().includes(q)
      );
    });
  }, [tableRows, searchQuery, statusFilter]);

  const cycleSummary = useMemo(() => {
    let totalEmps = tableRows.length;
    let notCreatedCount = 0;
    let draftCount = 0;
    let confirmedCount = 0;
    let sumNetPay = 0;

    tableRows.forEach((r) => {
      if (r.status === 'confirmed') confirmedCount++;
      else if (r.status === 'draft') draftCount++;
      else notCreatedCount++;

      if (r.canDisplayNumbers) {
        sumNetPay = round2(sumNetPay + r.netPay);
      }
    });

    return {
      totalEmps,
      notCreatedCount,
      draftCount,
      confirmedCount,
      sumNetPay,
    };
  }, [tableRows]);

  // Save Payroll Settings Handler
  const handleSaveSettings = async (nextSettings: PayrollSettingsDoc) => {
    if (!editHRPrivate || !user || baseLoadError) return;
    const actorName = hrUnlockedEmail || user.name || user.username || 'Admin';
    const saved = await savePayrollSettings(nextSettings, actorName);
    setSettings(saved);
    setShowSettingsModal(false);
    setStatusNotice({
      type: 'success',
      message: 'บันทึกการตั้งค่าสลิปเงินเดือนและตัวคูณ OT เรียบร้อยแล้ว',
    });
    setTimeout(() => setStatusNotice(null), 4000);
  };

  const loadedSlipsMap = useMemo(() => {
    const m: Record<string, PayrollSlip | null> = {};
    Object.entries(rowDataMap).forEach(([uid, d]) => {
      m[uid] = d.slip;
    });
    return m;
  }, [rowDataMap]);

  const normalizedPayDate = (payDate || '').trim();
  const isPayDateValid = /^\d{4}-\d{2}-\d{2}$/.test(normalizedPayDate);

  // Detect saved slips in selected cycle whose payDate differs from top payDate input (from existing rowDataMap only)
  const mismatchedPayDateSlips = useMemo(() => {
    if (
      !isHrUnlocked ||
      baseLoading ||
      rowsLoading ||
      baseLoadError ||
      Boolean(rowsLoadError) ||
      !isPayDateValid
    ) {
      return [];
    }

    const empMap = new Map(visibleEmployees.map((emp) => [emp.uid, emp]));
    const results: Array<{
      employeeId: string;
      employeeName: string;
      slipPayDate: string;
      status: 'draft' | 'confirmed';
    }> = [];

    Object.entries(rowDataMap).forEach(([uid, data]) => {
      const slip = data?.slip;
      if (!slip) return;
      if (slip.cycleKey !== selectedCycleKey) return;
      if (slip.status !== 'draft' && slip.status !== 'confirmed') return;

      const slipDate = (slip.payDate || '').trim();
      if (slipDate === normalizedPayDate) return;

      const emp = empMap.get(uid);
      const profile = profiles[uid];
      const employeeName =
        profile?.fullName ||
        slip.snapshot?.fullName ||
        slip.employeeName ||
        emp?.name ||
        uid;

      results.push({
        employeeId: slip.employeeId || uid,
        employeeName,
        slipPayDate: slipDate,
        status: slip.status,
      });
    });

    results.sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'th'));
    return results;
  }, [
    isHrUnlocked,
    baseLoading,
    rowsLoading,
    baseLoadError,
    rowsLoadError,
    isPayDateValid,
    normalizedPayDate,
    rowDataMap,
    selectedCycleKey,
    visibleEmployees,
    profiles,
  ]);

  const mismatchedDraftSlips = useMemo(
    () => mismatchedPayDateSlips.filter((item) => item.status === 'draft'),
    [mismatchedPayDateSlips]
  );

  const mismatchedConfirmedSlips = useMemo(
    () => mismatchedPayDateSlips.filter((item) => item.status === 'confirmed'),
    [mismatchedPayDateSlips]
  );

  const handleRequestSyncDraftPayDates = () => {
    if (
      !editHRPrivate ||
      !isHrUnlocked ||
      baseLoading ||
      rowsLoading ||
      baseLoadError ||
      Boolean(rowsLoadError) ||
      syncingDraftPayDates ||
      !isPayDateValid ||
      mismatchedDraftSlips.length === 0
    ) {
      return;
    }

    setConfirmSyncDraftsState({
      cycleKey: selectedCycleKey,
      targetPayDate: normalizedPayDate,
      targets: mismatchedDraftSlips.map((item) => ({
        employeeId: item.employeeId,
        employeeName: item.employeeName,
        currentPayDate: item.slipPayDate,
      })),
    });
  };

  const handleConfirmSyncDraftPayDates = async () => {
    if (
      !confirmSyncDraftsState ||
      !editHRPrivate ||
      !isHrUnlocked ||
      syncingDraftPayDates
    ) {
      return;
    }

    const { cycleKey, targetPayDate, targets } = confirmSyncDraftsState;
    if (!targetPayDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetPayDate) || targets.length === 0) {
      setConfirmSyncDraftsState(null);
      return;
    }

    setSyncingDraftPayDates(true);
    let updatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    try {
      for (const target of targets) {
        const slipId = getPayrollSlipDocId(cycleKey, target.employeeId);
        const slipRef = doc(db, 'payroll_slips', slipId);
        try {
          const outcome = await runTransaction(db, async (transaction) => {
            const snap = await transaction.get(slipRef);
            if (!snap.exists()) {
              return 'skipped' as const;
            }
            const data = snap.data() as Partial<PayrollSlip>;
            if (data.status !== 'draft') {
              return 'skipped' as const;
            }
            if ((data.payDate || '').trim() === targetPayDate) {
              return 'skipped' as const;
            }
            transaction.update(slipRef, { payDate: targetPayDate });
            return 'updated' as const;
          });

          if (outcome === 'updated') {
            updatedCount += 1;
          } else {
            skippedCount += 1;
          }
        } catch (err) {
          console.error(`Error syncing draft payDate for payroll_slips/${slipId}:`, err);
          failedCount += 1;
        }
      }

      setConfirmSyncDraftsState(null);
      setRowsReloadCount((c) => c + 1);
      setSummaryReloadTrigger((c) => c + 1);
      setStatusNotice({
        type: failedCount > 0 ? 'error' : 'success',
        message: `ปรับวันจ่ายของสลิปร่างเป็นวันที่ ${targetPayDate} เสร็จสิ้น: ปรับสำเร็จ ${updatedCount} ใบ, ข้าม ${skippedCount} ใบ, ไม่สำเร็จ ${failedCount} ใบ`,
      });
    } finally {
      setSyncingDraftPayDates(false);
    }
  };

  // Execute offscreen single PDF generation when singlePrintJob mounts
  useEffect(() => {
    if (!singlePrintJob) return;
    let isCancelled = false;

    const timer = window.setTimeout(async () => {
      try {
        if (singlePrintRef.current && !isCancelled) {
          await downloadSinglePayslipPdf(
            singlePrintRef.current,
            singlePrintJob.fullName,
            singlePrintJob.slip.cycleKey
          );
        }
      } catch (err) {
        console.error('Error generating single payslip PDF:', err);
        if (!isCancelled) {
          setStatusNotice({
            type: 'error',
            message:
              err instanceof Error && err.message === TOOL_LOAD_ERROR_MESSAGE
                ? TOOL_LOAD_ERROR_MESSAGE
                : 'เกิดข้อผิดพลาดในการสร้างไฟล์ PDF กรุณาลองใหม่อีกครั้ง',
          });
        }
      } finally {
        if (!isCancelled) {
          setSinglePrintJob(null);
          setDownloadingSingleEmpId(null);
        }
      }
    }, 120);

    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [singlePrintJob]);

  // Execute offscreen batch PDF generation when batchPrintJobs mount
  useEffect(() => {
    if (batchPrintJobs.length === 0) return;
    let isCancelled = false;

    const timer = window.setTimeout(async () => {
      try {
        if (batchPrintContainerRef.current && !isCancelled) {
          const pageNodes = Array.from(
            batchPrintContainerRef.current.querySelectorAll<HTMLElement>('[data-payslip-page="true"]')
          );
          if (pageNodes.length > 0) {
            await downloadBatchPayslipsPdf(pageNodes, selectedCycleKey);
            setStatusNotice({
              type: 'success',
              message: `ดาวน์โหลดสลิปเงินเดือนทั้งรอบ (${pageNodes.length} คน) เรียบร้อยแล้ว`,
            });
            setTimeout(() => setStatusNotice(null), 4000);
          }
        }
      } catch (err) {
        console.error('Error generating batch payslip PDF:', err);
        if (!isCancelled) {
          setStatusNotice({
            type: 'error',
            message:
              err instanceof Error && err.message === TOOL_LOAD_ERROR_MESSAGE
                ? TOOL_LOAD_ERROR_MESSAGE
                : 'เกิดข้อผิดพลาดในการสร้างไฟล์ PDF รวมทั้งรอบ กรุณาลองใหม่อีกครั้ง',
          });
        }
      } finally {
        if (!isCancelled) {
          setBatchPrintJobs([]);
          setDownloadingBatchPdf(false);
        }
      }
    }, 180);

    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [batchPrintJobs, selectedCycleKey]);

  const fetchEmployeeTaxCertOpening = useCallback(
    async (
      year: number,
      employeeId: string
    ): Promise<{
      cert: TaxCertificateDoc | null;
      hasTaxCertDoc: boolean;
    }> => {
      try {
        const snap = await getDoc(doc(db, 'tax_certificates', `${year}_${employeeId}`));
        if (snap.exists()) {
          return {
            cert: snap.data() as TaxCertificateDoc,
            hasTaxCertDoc: true,
          };
        }
        return { cert: null, hasTaxCertDoc: false };
      } catch (err) {
        console.warn(`Could not fetch tax_certificates/${year}_${employeeId}:`, err);
        return { cert: null, hasTaxCertDoc: false };
      }
    },
    []
  );

  const handleOpenSlipPreview = async (
    slip: PayrollSlip,
    employeeUsername?: string
  ) => {
    if (!isHrUnlocked) return;
    setLoadingPreviewEmpId(slip.employeeId);
    try {
      const year = getYearFromCycleKey(slip.cycleKey);
      const [ytdSlips, { cert, hasTaxCertDoc }] = await Promise.all([
        fetchEmployeeYearConfirmedSlips(slip.employeeId, year),
        fetchEmployeeTaxCertOpening(year, slip.employeeId),
      ]);
      const ytd = calculateYTDTotals(
        ytdSlips,
        slip.cycleKey,
        {
          totalEarnings: slip.totalEarnings,
          withholdingTax: slip.withholdingTax,
          ssoAmount: slip.ssoAmount,
        },
        cert
      );
      if (!hasTaxCertDoc) {
        setStatusNotice({
          type: 'error',
          message: 'ยังไม่ได้กรอกยอดยกมา ยอดสะสมอาจไม่ครบ',
        });
      }
      setPreviewSlipData({
        slip,
        employeeUsername,
        employeeCode: profiles[slip.employeeId]?.employeeCode,
        ytdTotals: {
          ytdEarnings: ytd.ytdEarnings,
          ytdTax: ytd.ytdTax,
          ytdSso: ytd.ytdSso,
        },
      });
    } catch (err) {
      console.error('Error loading YTD for slip preview:', err);
      setStatusNotice({
        type: 'error',
        message: 'ไม่สามารถโหลดข้อมูลยอดสะสมเพื่อแสดงตัวอย่างสลิปได้ กรุณาลองใหม่อีกครั้ง',
      });
    } finally {
      setLoadingPreviewEmpId(null);
    }
  };

  const handleDownloadRowPdf = async (
    slip: PayrollSlip,
    employeeUsername: string | undefined,
    fallbackFullName: string
  ) => {
    if (!isHrUnlocked || slip.status !== 'confirmed' || downloadingSingleEmpId) return;
    setDownloadingSingleEmpId(slip.employeeId);
    try {
      const year = getYearFromCycleKey(slip.cycleKey);
      const [ytdSlips, { cert, hasTaxCertDoc }] = await Promise.all([
        fetchEmployeeYearConfirmedSlips(slip.employeeId, year),
        fetchEmployeeTaxCertOpening(year, slip.employeeId),
      ]);
      const ytd = calculateYTDTotals(
        ytdSlips,
        slip.cycleKey,
        {
          totalEarnings: slip.totalEarnings,
          withholdingTax: slip.withholdingTax,
          ssoAmount: slip.ssoAmount,
        },
        cert
      );
      if (!hasTaxCertDoc) {
        setStatusNotice({
          type: 'error',
          message: 'ยังไม่ได้กรอกยอดยกมา ยอดสะสมอาจไม่ครบ',
        });
      }
      const fullName =
        slip.snapshot?.fullName || slip.employeeName || fallbackFullName || slip.employeeId;
      setSinglePrintJob({
        slip,
        employeeUsername,
        employeeCode: profiles[slip.employeeId]?.employeeCode,
        fullName,
        ytdTotals: {
          ytdEarnings: ytd.ytdEarnings,
          ytdTax: ytd.ytdTax,
          ytdSso: ytd.ytdSso,
        },
      });
    } catch (err) {
      console.error('Error preparing single PDF download:', err);
      setDownloadingSingleEmpId(null);
      setStatusNotice({
        type: 'error',
        message: 'โหลดข้อมูลสำหรับสร้าง PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
      });
    }
  };

  const handleDownloadAllConfirmedInCycle = async () => {
    if (!isHrUnlocked || downloadingBatchPdf) return;
    const confirmedRows = computedRows.filter(
      (r) => r.slip && r.slip.status === 'confirmed'
    );
    if (confirmedRows.length === 0) return;

    setDownloadingBatchPdf(true);
    try {
      const year = getYearFromCycleKey(selectedCycleKey);
      const jobs = await Promise.all(
        confirmedRows.map(async (r) => {
          const slip = r.slip!;
          const [ytdSlips, { cert }] = await Promise.all([
            fetchEmployeeYearConfirmedSlips(slip.employeeId, year),
            fetchEmployeeTaxCertOpening(year, slip.employeeId),
          ]);
          const ytd = calculateYTDTotals(
            ytdSlips,
            slip.cycleKey,
            {
              totalEarnings: slip.totalEarnings,
              withholdingTax: slip.withholdingTax,
              ssoAmount: slip.ssoAmount,
            },
            cert
          );
          return {
            slip,
            employeeUsername: r.emp.username || r.emp.uid,
            employeeCode: r.profile.employeeCode,
            ytdTotals: {
              ytdEarnings: ytd.ytdEarnings,
              ytdTax: ytd.ytdTax,
              ytdSso: ytd.ytdSso,
            },
          };
        })
      );
      setBatchPrintJobs(jobs);
    } catch (err) {
      console.error('Error preparing batch cycle PDF:', err);
      setDownloadingBatchPdf(false);
      setStatusNotice({
        type: 'error',
        message: 'ไม่สามารถโหลดข้อมูลเพื่อสร้าง PDF ทั้งรอบได้ กรุณาลองใหม่อีกครั้ง',
      });
    }
  };

  if (!viewHRPrivate) return null;

  const activeRow = activeEmployeeId
    ? computedRows.find((r) => r.emp.uid === activeEmployeeId) || null
    : null;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Card: Sub-Tabs, Auth Lock/Unlock, Settings Button, Cycle & Pay Date Selector */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
          {/* Sub-Tabs: จัดการสลิปเงินเดือน vs รายงานสรุปรอบ vs 50 ทวิ vs สรุปรายปี */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveSubTab('slips')}
              className={clsx(
                'px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap',
                activeSubTab === 'slips'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              )}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>จัดการสลิปเงินเดือน</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('summary_report')}
              className={clsx(
                'px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap',
                activeSubTab === 'summary_report'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              )}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>รายงานสรุปรอบ</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('tax_50tawi')}
              className={clsx(
                'px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap',
                activeSubTab === 'tax_50tawi'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              )}
            >
              <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
              <span>50 ทวิ</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('annual_summary')}
              className={clsx(
                'px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap',
                activeSubTab === 'annual_summary'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              )}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>สรุปรายปี (ภงด.1/ประกันสังคม)</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Confidential HR Unlock / Lock Controls */}
            {!isHrUnlocked ? (
              <button
                type="button"
                onClick={handleRequestUnlockHr}
                className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
              >
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>ยืนยันตัวตนแอดมินเพื่อดูข้อมูลลับ</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  title={hrUnlockedEmail || undefined}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400"
                >
                  <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    ปลดล็อกแล้ว{!editHRPrivate ? ' (โหมดดูอย่างเดียว)' : ''}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => handleLockHrPrivate(false)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 transition cursor-pointer shadow-2xs"
                  title="ล็อกข้อมูลลับทันที (ล็อกอัตโนมัติเมื่อไม่มีการใช้งาน 1 ชั่วโมง)"
                >
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>ล็อกข้อมูลลับ</span>
                </button>
              </div>
            )}

            {editHRPrivate && (
              <button
                type="button"
                disabled={baseLoading || baseLoadError}
                onClick={() => setShowSettingsModal(true)}
                title="ตั้งค่าสลิป ตัวคูณ OT และรายการเงินได้/หัก"
                className={clsx(
                  'px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50',
                  !multipliersReady
                    ? 'border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                )}
              >
                <Settings className="w-3.5 h-3.5 text-indigo-500" />
                <span>ตั้งค่า</span>
              </button>
            )}
          </div>
        </div>

        {/* Warning if OT Multipliers are not complete */}
        {!baseLoading && !baseLoadError && !multipliersReady && (
          <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <div>
                <div className="font-bold">
                  ยังไม่ได้กรอกตัวคูณ OT ครบทั้ง 4 ประเภท — ระบบจะยังไม่คำนวณสลิปเงินเดือน
                </div>
                <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                  กรุณากดปุ่มตั้งค่าเพื่อระบุตัวคูณ OT (สีแดง, สีเขียว, สีฟ้า และไม่ระบุ) ให้ครบทั้ง 4 ค่าก่อนคำนวณและสร้างสลิป
                </div>
              </div>
            </div>
            {editHRPrivate && (
              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 cursor-pointer shadow-2xs"
              >
                กรอกตัวคูณ OT ตอนนี้
              </button>
            )}
          </div>
        )}

        {/* Cycle Selector, Pay Date Selector & Search/Filter */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="min-w-0">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              เลือกรอบเงินเดือน (26 ถึง 25)
            </label>
            <select
              value={selectedCycleKey}
              onChange={(e) => setSelectedCycleKey(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white cursor-pointer"
            >
              {availableCycles.map((c) => (
                <option key={c.cycleKey} value={c.cycleKey}>
                  {c.cycleLabel} ({c.periodLabel})
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              วันที่จ่ายเงินเดือน (Pay Date)
            </label>
            <input
              type="date"
              value={payDate}
              disabled={!editHRPrivate}
              onChange={(e) => setPayDate(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold text-slate-900 dark:text-white cursor-pointer disabled:opacity-60"
            />
          </div>

          {/* Search & Status Filter */}
          <div className="min-w-0">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              ค้นหาพนักงาน / กรองสถานะสลิป
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[140px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ชื่อ, ชื่อเล่น, ตำแหน่ง..."
                  className="w-full h-9 pl-8 pr-7 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="h-9 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
              >
                <option value="all">ทั้งหมด ({cycleSummary.totalEmps})</option>
                <option value="not_created">ยังไม่สร้าง ({cycleSummary.notCreatedCount})</option>
                <option value="draft">ร่าง ({cycleSummary.draftCount})</option>
                <option value="confirmed">ยืนยันแล้ว ({cycleSummary.confirmedCount})</option>
              </select>
              {hiddenResignedCount > 0 && (
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showResignedEmployees}
                    onChange={(e) => setShowResignedEmployees(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                  <span>แสดงคนลาออก ({hiddenResignedCount})</span>
                </label>
              )}
            </div>
          </div>
        </div>

        {/* Base Load Error */}
        {baseLoadError && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                โหลดการตั้งค่าสลิปเงินเดือนไม่สำเร็จ กรุณากดโหลดใหม่ (ระบบปิดปุ่มบันทึกและยืนยันชั่วคราว)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setBaseReloadCount((c) => c + 1)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>โหลดใหม่</span>
            </button>
          </div>
        )}

        {/* Rows Load Error */}
        {rowsLoadError && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{rowsLoadError}</span>
            </div>
            <button
              type="button"
              onClick={() => setRowsReloadCount((c) => c + 1)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>โหลดใหม่</span>
            </button>
          </div>
        )}

        {/* Status Notice */}
        {statusNotice && (
          <div
            className={clsx(
              'p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2',
              statusNotice.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
            )}
          >
            <div className="flex items-center gap-2">
              {statusNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Content: Locked State vs Unlocked Payroll Table / Cycle Summary Report */}
      {!isHrUnlocked ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-300 dark:border-amber-800 p-8 sm:p-12 text-center space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-950/80 border border-amber-300 dark:border-amber-700 flex items-center justify-center text-amber-600 dark:text-amber-400 mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              ข้อมูลสลิปเงินเดือนและฐานเงินเดือนถูกล็อกไว้
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              สลิปเงินเดือน (`payroll_slips`) และข้อมูลเงินเดือน (`hr_private`) เป็นความลับเฉพาะแอดมิน HR
              กรุณายืนยันตัวตนด้วยอีเมลแอดมินเพื่อดูตารางคำนวณ จัดการสลิปเงินเดือน และดูรายงานสรุปรอบ (ล็อกอัตโนมัติเมื่อไม่ใช้งาน 1 ชั่วโมง)
            </p>
          </div>
          <div>
            <button
              type="button"
              onClick={handleRequestUnlockHr}
              className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-md transition cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>ยืนยันตัวตนแอดมินเพื่อดูข้อมูลลับ</span>
            </button>
          </div>
        </div>
      ) : activeSubTab === 'summary_report' ? (
        <PayrollCycleSummaryReportSection
          selectedCycleKey={selectedCycleKey}
          onChangeCycleKey={setSelectedCycleKey}
          availableCycles={availableCycles}
          settings={settings}
          profiles={profiles}
          visibleEmployees={visibleEmployees}
          isHrUnlocked={isHrUnlocked}
          reloadTrigger={summaryReloadTrigger}
        />
      ) : activeSubTab === 'tax_50tawi' ? (
        <TaxCertificate50TawiSection
          settings={settings}
          profiles={profiles}
          registeredUsers={registeredUsers || []}
          isHrUnlocked={isHrUnlocked}
          readOnly={!editHRPrivate}
          actorName={hrUnlockedEmail || user?.name || user?.username || 'Admin'}
          onOpenSettings={() => setShowSettingsModal(true)}
          reloadTrigger={summaryReloadTrigger}
        />
      ) : activeSubTab === 'annual_summary' ? (
        <PayrollAnnualSummaryReportSection
          settings={settings}
          profiles={profiles}
          visibleEmployees={visibleEmployees}
          isHrUnlocked={isHrUnlocked}
          reloadTrigger={summaryReloadTrigger}
        />
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          {/* Summary Bar above table */}
          <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-slate-600 dark:text-slate-300">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                {settings.companyName || 'Thunder Cloud'}
              </span>
              <span className="text-slate-300 dark:text-slate-600">•</span>
              <span>
                รอบ: <strong className="text-slate-900 dark:text-white">{selectedCycleInfo.cycleLabel}</strong>
              </span>
              <span>•</span>
              <span>
                พนักงานทั้งหมด: <strong className="text-slate-900 dark:text-white">{cycleSummary.totalEmps} คน</strong>
              </span>
              <span>•</span>
              <span className="text-emerald-600 dark:text-emerald-400">
                ยืนยันแล้ว: <strong>{cycleSummary.confirmedCount}</strong>
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                ร่าง: <strong>{cycleSummary.draftCount}</strong>
              </span>
              <span className="text-slate-500">
                ยังไม่สร้าง: <strong>{cycleSummary.notCreatedCount}</strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {multipliersReady && (
                <div className="font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
                  รวมยอดจ่ายสุทธิรอบนี้:{' '}
                  <span className="text-sm font-black">
                    {cycleSummary.sumNetPay.toLocaleString('th-TH', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    บาท
                  </span>
                </div>
              )}

              <button
                type="button"
                disabled={
                  !isHrUnlocked ||
                  baseLoading ||
                  rowsLoading ||
                  Boolean(baseLoadError) ||
                  Boolean(rowsLoadError) ||
                  cycleSummary.confirmedCount === 0 ||
                  downloadingBatchPdf
                }
                onClick={handleDownloadAllConfirmedInCycle}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-50"
                title={
                  cycleSummary.confirmedCount === 0
                    ? 'ยังไม่มีสลิปที่ยืนยันแล้วในรอบนี้'
                    : `ดาวน์โหลดสลิปที่ยืนยันแล้วทั้งหมดในรอบนี้ (${cycleSummary.confirmedCount} คน)`
                }
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {downloadingBatchPdf
                    ? 'กำลังสร้างไฟล์ PDF ทั้งรอบ...'
                    : `ดาวน์โหลดทั้งรอบ (PDF ไฟล์เดียว 1 หน้าต่อคน)`}
                </span>
              </button>
            </div>
          </div>

          {/* Warning banner when saved slips in selected cycle have payDate mismatching top payDate */}
          {!baseLoading &&
            !rowsLoading &&
            !baseLoadError &&
            !rowsLoadError &&
            mismatchedPayDateSlips.length > 0 && (
              <div className="px-4 py-3.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <div className="font-bold leading-snug">
                        พบสลิปในรอบนี้จำนวน {mismatchedPayDateSlips.length} ใบ ที่มีวันจ่ายเงินเดือนไม่ตรงกับวันจ่ายด้านบน ({normalizedPayDate})
                      </div>
                      {mismatchedConfirmedSlips.length > 0 && (
                        <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                          สลิปที่ยืนยันแล้วต้องยกเลิกยืนยันก่อน จึงแก้วันจ่ายได้
                        </div>
                      )}
                    </div>
                  </div>

                  {mismatchedDraftSlips.length > 0 && editHRPrivate && isHrUnlocked && (
                    <button
                      type="button"
                      disabled={syncingDraftPayDates || !isPayDateValid}
                      onClick={handleRequestSyncDraftPayDates}
                      className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-2xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 self-start"
                    >
                      <Calendar className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {syncingDraftPayDates
                          ? 'กำลังปรับวันจ่ายสลิปร่าง...'
                          : 'ปรับวันจ่ายของสลิปร่างให้ตรง'}
                      </span>
                    </button>
                  )}
                </div>

                <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                  {mismatchedPayDateSlips.map((item) => (
                    <li
                      key={item.employeeId}
                      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] bg-white/75 dark:bg-slate-900/50 border border-amber-200/80 dark:border-amber-800/70 rounded-lg px-2.5 py-1.5"
                    >
                      <span className="font-bold text-slate-900 dark:text-white break-words">
                        {item.employeeName}
                      </span>
                      <span className="text-amber-800 dark:text-amber-300">
                        วันจ่ายในสลิป:{' '}
                        <span className="font-mono font-bold">
                          {item.slipPayDate || 'ไม่ระบุ'}
                        </span>
                      </span>
                      <span
                        className={clsx(
                          'inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border',
                          item.status === 'confirmed'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800'
                            : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700'
                        )}
                      >
                        {item.status === 'confirmed' ? 'ยืนยันแล้ว' : 'ร่าง'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

          {baseLoading || rowsLoading ? (
            <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
              กำลังโหลดข้อมูลสลิปเงินเดือนและคำนวณยอดรายบุคคล...
            </div>
          ) : baseLoadError || rowsLoadError ? (
            <div className="p-12 text-center space-y-3">
              <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
              <div className="text-sm font-bold text-rose-700 dark:text-rose-400">
                {rowsLoadError || 'โหลดข้อมูลไม่สำเร็จ กรุณากดโหลดใหม่'}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (baseLoadError) setBaseReloadCount((c) => c + 1);
                  setRowsReloadCount((c) => c + 1);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>โหลดใหม่</span>
              </button>
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
              ไม่พบรายชื่อพนักงานตามเงื่อนไขที่ค้นหา
            </div>
          ) : (
            <ScrollableTableContainer hasRightSticky>
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-bold">
                    <th className="sticky left-0 z-10 bg-slate-50 dark:bg-slate-800 px-3 py-3 text-left min-w-[140px] max-w-[165px] sm:min-w-[180px] sm:max-w-[230px] whitespace-nowrap group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                      ชื่อพนักงาน
                    </th>
                    <th className="px-2 py-3 text-right min-w-[84px] whitespace-nowrap">เงินเดือน</th>
                    <th className="px-2 py-3 text-right min-w-[78px] whitespace-nowrap">OT</th>
                    <th className="px-2 py-3 text-right min-w-[88px] whitespace-nowrap">รวมเงินได้</th>
                    <th className="px-2 py-3 text-right min-w-[80px] whitespace-nowrap">รวมหัก</th>
                    <th className="px-2 py-3 text-right min-w-[92px] whitespace-nowrap">สุทธิ</th>
                    <th className="px-2 py-3 text-center min-w-[90px] whitespace-nowrap">สถานะ</th>
                    <th className="md:sticky md:right-0 md:z-10 bg-slate-50 dark:bg-slate-800 px-3 py-3 text-right min-w-[215px] whitespace-nowrap group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                      จัดการ / PDF
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                  {filteredRows.map((row) => {
                    const {
                      emp,
                      profile,
                      rowData,
                      status,
                      hasSalary,
                      salary,
                      proration,
                      prorationInfo,
                      otTotal,
                      totalEarnings,
                      totalDeductions,
                      netPay,
                      canDisplayNumbers,
                    } = row;

                    const fmtMoney = (n: number) =>
                      n.toLocaleString('th-TH', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      });

                    const fmtProrationSalary = (n: number) =>
                      n.toLocaleString('th-TH', {
                        minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
                        maximumFractionDigits: 2,
                      });

                    return (
                      <tr
                        key={emp.uid}
                        onClick={() => setActiveEmployeeId(emp.uid)}
                        className="hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition cursor-pointer group"
                      >
                        {/* ชื่อพนักงาน */}
                        <td className="sticky left-0 z-10 bg-white dark:bg-slate-900 group-hover:bg-indigo-50 dark:group-hover:bg-slate-800 px-3 py-3 max-w-[165px] sm:max-w-[230px] transition-colors group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                          <div className="flex items-center gap-2">
                            <AnimalAvatar
                              avatarEmoji={emp.avatarEmoji}
                              identifier={emp.username || emp.uid}
                              name={emp.name}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition truncate flex items-center gap-1.5 flex-wrap">
                                <span className="truncate">{profile.fullName || emp.name}</span>
                                {profile.nickname && (
                                  <span className="text-[11px] font-normal text-slate-400 shrink-0">
                                    ({profile.nickname})
                                  </span>
                                )}
                                {isResignedBefore(profile, todayYMD) && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold shrink-0">
                                    ลาออกแล้ว
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {profile.position ? `${profile.position} • ` : ''}@{emp.username || emp.uid}
                              </div>
                              {!hasSalary && (
                                <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  <AlertCircle className="w-3 h-3 shrink-0" />
                                  <span>ยังไม่มีเงินเดือนในข้อมูลลับ (ห้ามยืนยัน)</span>
                                </div>
                              )}
                              {hasSalary && status !== 'confirmed' && prorationInfo?.startsAfterCycleEnd && (
                                <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  <AlertCircle className="w-3 h-3 shrink-0" />
                                  <span>เริ่มงานหลังจบรอบ (ห้ามยืนยัน)</span>
                                </div>
                              )}
                              {hasSalary &&
                                status !== 'confirmed' &&
                                prorationInfo?.endsBeforeCycleStart &&
                                totalEarnings <= 0 && (
                                  <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                    <AlertCircle className="w-3 h-3 shrink-0" />
                                    <span>ลาออกแล้วไม่มีเงินได้ (ห้ามยืนยัน)</span>
                                  </div>
                                )}
                            </div>
                          </div>
                        </td>

                        {/* เงินเดือน */}
                        <td className="px-2 py-3 text-right font-mono whitespace-nowrap">
                          {hasSalary ? (
                            <div className="inline-flex flex-col items-end">
                              <span
                                className={clsx(
                                  'font-bold',
                                  status !== 'confirmed' &&
                                    (prorationInfo?.startsAfterCycleEnd ||
                                      (prorationInfo?.endsBeforeCycleStart && totalEarnings <= 0))
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-800 dark:text-slate-200'
                                )}
                              >
                                {fmtMoney(salary)}
                              </span>
                              {proration &&
                                proration.fullSalary > 0 &&
                                (proration.startDate || proration.endDate) && (
                                  <span className="mt-0.5 text-[10px] leading-tight font-sans font-medium text-indigo-600 dark:text-indigo-400 whitespace-normal text-right max-w-[190px]">
                                    {formatProrationLabel(proration, formatStartDateThaiDayMonth)} ({fmtProrationSalary(proration.fullSalary)} ÷ 30 × {proration.paidDays})
                                  </span>
                                )}
                              {status !== 'confirmed' && prorationInfo?.startsAfterCycleEnd && (
                                <span className="mt-0.5 text-[10px] leading-tight font-sans font-bold text-rose-600 dark:text-rose-400 whitespace-normal text-right max-w-[190px]">
                                  เริ่มงาน {formatStartDateThaiDayMonth(prorationInfo.startDate)} หลังวันสุดท้ายของรอบ
                                </span>
                              )}
                              {status !== 'confirmed' && prorationInfo?.isMissingStartDate && (
                                <span className="mt-0.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 border border-amber-300/80 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[10px] leading-tight font-sans font-semibold whitespace-normal text-right max-w-[190px]">
                                  ยังไม่ได้ใส่วันเริ่มงาน (ระบบคิดเต็ม)
                                </span>
                              )}
                              {status !== 'confirmed' && prorationInfo?.isInvalidStartDate && (
                                <span className="mt-0.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 border border-amber-300/80 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[10px] leading-tight font-sans font-semibold whitespace-normal text-right max-w-[190px]">
                                  รูปแบบวันเริ่มงานไม่ถูกต้อง (ระบบคิดเต็ม)
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400 font-bold text-[11px]">
                              ยังไม่ระบุเงินเดือน
                            </span>
                          )}
                        </td>

                        {/* OT */}
                        <td className="px-2 py-3 text-right font-mono whitespace-nowrap">
                          {canDisplayNumbers ? (
                            <div>
                              <div className="font-semibold text-indigo-600 dark:text-indigo-400">
                                {fmtMoney(otTotal)}
                              </div>
                              {rowData && rowData.otHours.totalHours > 0 && (
                                <div className="text-[10px] text-slate-400">
                                  {rowData.otHours.totalHours} ชม.
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 text-[11px]">
                              รอตัวคูณ OT
                            </span>
                          )}
                        </td>

                        {/* รวมเงินได้ */}
                        <td className="px-2 py-3 text-right font-mono whitespace-nowrap">
                          {canDisplayNumbers ? (
                            <span className="font-bold text-emerald-700 dark:text-emerald-400">
                              {fmtMoney(totalEarnings)}
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>

                        {/* รวมหัก */}
                        <td className="px-2 py-3 text-right font-mono whitespace-nowrap">
                          {canDisplayNumbers ? (
                            <span className="font-bold text-rose-600 dark:text-rose-400">
                              {fmtMoney(totalDeductions)}
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>

                        {/* สุทธิ */}
                        <td className="px-2 py-3 text-right font-mono whitespace-nowrap">
                          {canDisplayNumbers ? (
                            <span className="font-black text-slate-900 dark:text-white text-xs sm:text-sm">
                              {fmtMoney(netPay)}
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>

                        {/* สถานะ */}
                        <td className="px-2 py-3 text-center whitespace-nowrap">
                          {status === 'confirmed' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800 whitespace-nowrap">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>ยืนยันแล้ว</span>
                            </span>
                          ) : status === 'draft' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800 whitespace-nowrap">
                              <Clock className="w-3 h-3 shrink-0" />
                              <span>ร่าง</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 whitespace-nowrap">
                              <span>ยังไม่สร้าง</span>
                            </span>
                          )}
                        </td>

                        {/* ปุ่มจัดการ / ดูตัวอย่าง / ดาวน์โหลด PDF ท้ายแถว */}
                        <td
                          className="md:sticky md:right-0 md:z-10 bg-white dark:bg-slate-900 group-hover:bg-indigo-50 dark:group-hover:bg-slate-800 px-3 py-3 text-right whitespace-nowrap transition-colors group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.7)]"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5 flex-nowrap whitespace-nowrap">
                            {row.slip && (
                              <button
                                type="button"
                                disabled={!isHrUnlocked || loadingPreviewEmpId === emp.uid}
                                onClick={() =>
                                  handleOpenSlipPreview(row.slip!, emp.username || emp.uid)
                                }
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-40"
                                title="ดูตัวอย่างสลิป"
                              >
                                <Eye className="w-3 h-3 shrink-0" />
                                <span>ดูตัวอย่าง</span>
                              </button>
                            )}

                            {(status === 'not_created' || status === 'draft') && (
                              <button
                                type="button"
                                onClick={() => setActiveEmployeeId(emp.uid)}
                                className={clsx(
                                  'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition cursor-pointer',
                                  !editHRPrivate
                                    ? 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                                    : status === 'not_created'
                                      ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs'
                                      : 'bg-amber-600 hover:bg-amber-700 text-white shadow-2xs'
                                )}
                              >
                                <span>
                                  {!editHRPrivate
                                    ? 'เปิดดู'
                                    : status === 'not_created'
                                      ? 'ทำสลิป'
                                      : 'ทำต่อ'}
                                </span>
                              </button>
                            )}

                            {status === 'confirmed' && row.slip && (
                              <button
                                type="button"
                                disabled={!isHrUnlocked || downloadingSingleEmpId !== null}
                                onClick={() =>
                                  row.slip &&
                                  handleDownloadRowPdf(
                                    row.slip,
                                    emp.username || emp.uid,
                                    profile.fullName || emp.name
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 shadow-2xs transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                title="ดาวน์โหลดสลิปเงินเดือนเป็นไฟล์ PDF"
                              >
                                <Download className="w-3 h-3 shrink-0" />
                                <span>
                                  {downloadingSingleEmpId === emp.uid
                                    ? 'กำลังโหลด...'
                                    : 'ดาวน์โหลด PDF'}
                                </span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollableTableContainer>
          )}
        </div>
      )}

      {/* MODAL 1: Payroll Settings Modal (Company Name, 4 OT Multipliers, PayItems CRUD & Reorder) */}
      {showSettingsModal && editHRPrivate && (
        <PayrollSettingsModal
          initialSettings={settings}
          loadedSlipsMap={loadedSlipsMap}
          disabledSave={baseLoadError || baseLoading}
          onClose={() => setShowSettingsModal(false)}
          onSave={handleSaveSettings}
        />
      )}

      {/* MODAL 2: Employee Payroll Slip Detail & Live Calculator Modal */}
      {activeRow && isHrUnlocked && (
        <EmployeePayrollSlipModal
          employee={activeRow.emp}
          profile={activeRow.profile}
          cycleKey={selectedCycleKey}
          cycleLabel={selectedCycleInfo.cycleLabel}
          periodLabel={selectedCycleInfo.periodLabel}
          defaultPayDate={payDate}
          settings={settings}
          multipliersReady={multipliersReady}
          initialRowData={activeRow.rowData}
          actorName={hrUnlockedEmail || user?.name || user?.username || 'Admin'}
          isHrUnlocked={isHrUnlocked}
          readOnly={!editHRPrivate}
          downloadingPdf={downloadingSingleEmpId === activeRow.emp.uid}
          onPreviewSlip={(slip, ytd) => {
            if (!isHrUnlocked) return;
            setPreviewSlipData({
              slip,
              employeeUsername: activeRow.emp.username || activeRow.emp.uid,
              employeeCode: activeRow.profile.employeeCode,
              ytdTotals: ytd,
            });
          }}
          onDownloadSlipPdf={(slip, ytd) => {
            if (!isHrUnlocked || slip.status !== 'confirmed' || downloadingSingleEmpId) return;
            const fullName =
              slip.snapshot?.fullName ||
              slip.employeeName ||
              activeRow.profile.fullName ||
              activeRow.emp.name ||
              slip.employeeId;
            setDownloadingSingleEmpId(slip.employeeId);
            setSinglePrintJob({
              slip,
              employeeUsername: activeRow.emp.username || activeRow.emp.uid,
              employeeCode: activeRow.profile.employeeCode,
              fullName,
              ytdTotals: ytd,
            });
          }}
          onOpenSettings={() => {
            setActiveEmployeeId(null);
            setShowSettingsModal(true);
          }}
          onClose={() => setActiveEmployeeId(null)}
          onSavedSlip={async (savedSlip, newlyUsedItemIds) => {
            // Update local rowDataMap immediately
            setRowDataMap((prev) => {
              const cur = prev[activeRow.emp.uid];
              if (!cur) return prev;
              return {
                ...prev,
                [activeRow.emp.uid]: {
                  ...cur,
                  slip: savedSlip,
                },
              };
            });

            // If confirmed and has used payItems, persist usedPayItemIds in payroll_settings
            if (savedSlip.status === 'confirmed' && newlyUsedItemIds.length > 0) {
              const mergedUsed = Array.from(
                new Set([...(settings.usedPayItemIds || []), ...newlyUsedItemIds])
              );
              if (mergedUsed.length !== (settings.usedPayItemIds || []).length) {
                try {
                  const nextSettings = await savePayrollSettings(
                    {
                      ...settings,
                      usedPayItemIds: mergedUsed,
                    },
                    hrUnlockedEmail || user?.name || 'Admin'
                  );
                  setSettings(nextSettings);
                } catch (e) {
                  console.warn('Could not update usedPayItemIds in payroll_settings:', e);
                }
              }
            }

            setSummaryReloadTrigger((c) => c + 1);
            setStatusNotice({
              type: 'success',
              message:
                savedSlip.status === 'confirmed'
                  ? `ยืนยันสลิปเงินเดือนของ "${activeRow.profile.fullName || activeRow.emp.name}" เรียบร้อยแล้ว`
                  : `บันทึกร่างสลิปเงินเดือนของ "${activeRow.profile.fullName || activeRow.emp.name}" เรียบร้อยแล้ว`,
            });
            setTimeout(() => setStatusNotice(null), 4000);
          }}
        />
      )}

      {/* MODAL 3: HR Admin Email & Password / Google Re-Verification Modal */}
      {showUnlockModal && (
        <PayrollAdminUnlockModal
          googleLoginEmail={
            canAutoUnlockHRByGoogle && user?.authMethod === 'google' && user?.email
              ? user.email.trim().toLowerCase()
              : null
          }
          onClose={() => setShowUnlockModal(false)}
          onSuccess={(email) => {
            setIsGoogleHrManuallyLocked(false);
            setIsHrUnlocked(true);
            setHrUnlockedEmail(email);
            lastHrActivityRef.current = Date.now();
            setShowUnlockModal(false);
            setStatusNotice({
              type: 'success',
              message: `ยืนยันตัวตนสำเร็จ (${email}) สามารถดูและจัดการสลิปเงินเดือนได้แล้ว`,
            });
            setTimeout(() => setStatusNotice(null), 4000);
          }}
        />
      )}

      {/* MODAL 4: Full Bilingual Payslip Preview Modal */}
      {previewSlipData && isHrUnlocked && (
        <PayslipPreviewModal
          companyName={settings.companyName || 'Thunder Cloud'}
          logoDataUrl={settings.logoDataUrl || ''}
          legalCompanyName={settings.legalCompanyName || ''}
          companyTaxId={settings.companyTaxId || ''}
          companyAddress={settings.companyAddress || ''}
          signerName={settings.signerName || ''}
          signatureDataUrl={settings.signatureDataUrl || ''}
          slip={previewSlipData.slip}
          employeeUsername={previewSlipData.employeeUsername}
          employeeCode={previewSlipData.employeeCode}
          ytdTotals={previewSlipData.ytdTotals}
          isHrUnlocked={isHrUnlocked}
          onClose={() => setPreviewSlipData(null)}
        />
      )}

      {/* MODAL 5: Confirm Sync Draft Slip Pay Dates Modal */}
      {confirmSyncDraftsState && editHRPrivate && isHrUnlocked && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
          onClick={() => {
            if (!syncingDraftPayDates) {
              setConfirmSyncDraftsState(null);
            }
          }}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold text-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>ยืนยันการปรับวันจ่ายของสลิปร่าง</span>
              </div>
              <button
                type="button"
                disabled={syncingDraftPayDates}
                onClick={() => setConfirmSyncDraftsState(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 dark:text-slate-200">
              <p className="leading-relaxed">
                ต้องการปรับวันจ่ายเงินเดือนของสลิปสถานะ{' '}
                <strong className="text-amber-700 dark:text-amber-300">ร่าง</strong> จำนวน{' '}
                <strong className="text-slate-900 dark:text-white">
                  {confirmSyncDraftsState.targets.length} ใบ
                </strong>{' '}
                เป็นวันที่{' '}
                <strong className="font-mono text-indigo-700 dark:text-indigo-300">
                  {confirmSyncDraftsState.targetPayDate}
                </strong>{' '}
                ใช่หรือไม่?
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                ระบบจะตรวจสอบสถานะล่าสุดของสลิปแต่ละใบก่อนบันทึก และอัปเดตเฉพาะช่องวันจ่ายเงินเดือน (payDate) หากสลิปใดถูกยืนยันไปแล้วจะข้ามโดยอัตโนมัติ
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={syncingDraftPayDates}
                onClick={() => setConfirmSyncDraftsState(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={syncingDraftPayDates}
                onClick={handleConfirmSyncDraftPayDates}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {syncingDraftPayDates ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังปรับวันจ่าย...</span>
                  </>
                ) : (
                  <>
                    <Calendar className="w-3.5 h-3.5" />
                    <span>ยืนยันปรับวันจ่าย</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offscreen Render Container for Single PDF Download */}
      {singlePrintJob && isHrUnlocked && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: '0px',
            zIndex: -100,
            pointerEvents: 'none',
          }}
        >
          <PayslipDocument
            ref={singlePrintRef}
            companyName={settings.companyName || 'Thunder Cloud'}
            logoDataUrl={settings.logoDataUrl || ''}
            legalCompanyName={settings.legalCompanyName || ''}
            companyTaxId={settings.companyTaxId || ''}
            companyAddress={settings.companyAddress || ''}
            signerName={settings.signerName || ''}
            signatureDataUrl={settings.signatureDataUrl || ''}
            slip={singlePrintJob.slip}
            employeeUsername={singlePrintJob.employeeUsername}
            employeeCode={singlePrintJob.employeeCode}
            ytdTotals={singlePrintJob.ytdTotals}
          />
        </div>
      )}

      {/* Offscreen Render Container for Batch Cycle PDF Download (1 Page Per Confirmed Employee) */}
      {batchPrintJobs.length > 0 && isHrUnlocked && (
        <div
          ref={batchPrintContainerRef}
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: '0px',
            zIndex: -100,
            pointerEvents: 'none',
          }}
        >
          {batchPrintJobs.map((job) => (
            <div key={job.slip.id} data-payslip-page="true">
              <PayslipDocument
                companyName={settings.companyName || 'Thunder Cloud'}
                logoDataUrl={settings.logoDataUrl || ''}
                legalCompanyName={settings.legalCompanyName || ''}
                companyTaxId={settings.companyTaxId || ''}
                companyAddress={settings.companyAddress || ''}
                signerName={settings.signerName || ''}
                signatureDataUrl={settings.signatureDataUrl || ''}
                slip={job.slip}
                employeeUsername={job.employeeUsername}
                employeeCode={job.employeeCode}
                ytdTotals={job.ytdTotals}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ===============================================================
// Sub-Modal 1: Payroll Settings Modal
// ===============================================================

function PayrollSettingsModal({
  initialSettings,
  loadedSlipsMap,
  disabledSave,
  onClose,
  onSave,
}: {
  initialSettings: PayrollSettingsDoc;
  loadedSlipsMap: Record<string, PayrollSlip | null>;
  disabledSave: boolean;
  onClose: () => void;
  onSave: (settings: PayrollSettingsDoc) => Promise<void>;
}) {
  const [companyName, setCompanyName] = useState(initialSettings.companyName || 'Thunder Cloud');
  const [employeeCodePrefix, setEmployeeCodePrefix] = useState(
    initialSettings.employeeCodePrefix || 'TDE'
  );
  const [logoDataUrl, setLogoDataUrl] = useState<string>(initialSettings.logoDataUrl || '');
  const [logoSizeBytes, setLogoSizeBytes] = useState<number>(0);
  const [logoWarning, setLogoWarning] = useState<string | null>(null);
  const [processingLogo, setProcessingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // ข้อมูลสำหรับ 50 ทวิ
  const [legalCompanyName, setLegalCompanyName] = useState<string>(
    initialSettings.legalCompanyName || ''
  );
  const [companyAddress, setCompanyAddress] = useState<string>(
    initialSettings.companyAddress || ''
  );
  const [companyTaxId, setCompanyTaxId] = useState<string>(
    initialSettings.companyTaxId || ''
  );
  const [ssoEmployerAccount, setSsoEmployerAccount] = useState<string>(
    initialSettings.ssoEmployerAccount || ''
  );
  const [signerName, setSignerName] = useState<string>(
    initialSettings.signerName || ''
  );
  const [signatureDataUrl, setSignatureDataUrl] = useState<string>(
    initialSettings.signatureDataUrl || ''
  );
  const [signatureSizeBytes, setSignatureSizeBytes] = useState<number>(0);
  const [signatureWarning, setSignatureWarning] = useState<string | null>(null);
  const [processingSignature, setProcessingSignature] = useState(false);
  const signatureInputRef = useRef<HTMLInputElement | null>(null);

  const [multRed, setMultRed] = useState<string>(
    initialSettings.otMultiplierHolidayInHours !== null &&
      initialSettings.otMultiplierHolidayInHours !== undefined
      ? String(initialSettings.otMultiplierHolidayInHours)
      : ''
  );
  const [multGreen, setMultGreen] = useState<string>(
    initialSettings.otMultiplierHolidayAfterHours !== null &&
      initialSettings.otMultiplierHolidayAfterHours !== undefined
      ? String(initialSettings.otMultiplierHolidayAfterHours)
      : ''
  );
  const [multBlue, setMultBlue] = useState<string>(
    initialSettings.otMultiplierWorkday !== null &&
      initialSettings.otMultiplierWorkday !== undefined
      ? String(initialSettings.otMultiplierWorkday)
      : ''
  );
  const [multGray, setMultGray] = useState<string>(
    initialSettings.otMultiplierUnspecified !== null &&
      initialSettings.otMultiplierUnspecified !== undefined
      ? String(initialSettings.otMultiplierUnspecified)
      : ''
  );

  const [payItems, setPayItems] = useState<PayrollItemDefinition[]>(() =>
    initialSettings.payItems.map((it) => ({ ...it }))
  );
  const [usedPayItemIds, setUsedPayItemIds] = useState<string[]>(
    () => initialSettings.usedPayItemIds || []
  );

  // Add new item state
  const [newNameTh, setNewNameTh] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [newType, setNewType] = useState<PayrollItemType>('earning');

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const computeDataUrlByteSize = (dataUrl: string): number => {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return new Blob([dataUrl]).size;
    const base64 = dataUrl.slice(commaIdx + 1);
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLogoWarning(null);
    setErrorMsg(null);

    const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
    const isJpg =
      file.type === 'image/jpeg' ||
      file.type === 'image/jpg' ||
      /\.(jpe?g)$/i.test(file.name);

    if (!isPng && !isJpg) {
      setLogoWarning('รองรับเฉพาะไฟล์รูปภาพ PNG หรือ JPG เท่านั้น');
      if (logoInputRef.current) logoInputRef.current.value = '';
      return;
    }

    setProcessingLogo(true);
    try {
      const resizedDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
        reader.onload = () => {
          const srcDataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!srcDataUrl) {
            reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
            return;
          }
          const img = new Image();
          img.onerror = () => reject(new Error('ไฟล์รูปภาพไม่ถูกต้อง'));
          img.onload = () => {
            const origW = img.naturalWidth || img.width;
            const origH = img.naturalHeight || img.height;
            if (!origW || !origH) {
              reject(new Error('ขนาดรูปภาพไม่ถูกต้อง'));
              return;
            }

            // ย่อรูปในเครื่องให้ด้านยาวไม่เกิน 400 พิกเซล โดยรักษาสัดส่วนเดิม
            const maxSide = 400;
            const longest = Math.max(origW, origH);
            const scale = longest > maxSide ? maxSide / longest : 1;
            const targetW = Math.max(1, Math.round(origW * scale));
            const targetH = Math.max(1, Math.round(origH * scale));

            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('ไม่สามารถสร้าง Canvas สำหรับย่อรูปได้'));
              return;
            }

            // เก็บความโปร่งใสของ PNG ไว้ (clearRect โปร่งใสก่อนวาด)
            ctx.clearRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);

            if (isPng) {
              resolve(canvas.toDataURL('image/png'));
            } else {
              resolve(canvas.toDataURL('image/jpeg', 0.9));
            }
          };
          img.src = srcDataUrl;
        };
        reader.readAsDataURL(file);
      });

      const byteSize = computeDataUrlByteSize(resizedDataUrl);
      const maxBytes = 300 * 1024; // 300 KB
      setLogoDataUrl(resizedDataUrl);
      setLogoSizeBytes(byteSize);

      if (byteSize > maxBytes) {
        const sizeKb = (byteSize / 1024).toFixed(1);
        setLogoWarning(
          `ไฟล์โลโก้หลังย่อมีขนาด ${sizeKb} KB ซึ่งเกินกำหนด 300 KB กรุณาเลือกไฟล์ใหม่ที่มีขนาดเล็กลง หรือกดลบโลโก้ก่อนบันทึก`
        );
      } else {
        setLogoWarning(null);
      }
    } catch (err: any) {
      console.error('Error resizing company logo:', err);
      setLogoWarning(err?.message || 'เกิดข้อผิดพลาดในการย่อรูปโลโก้');
    } finally {
      setProcessingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleRemoveLogo = () => {
    setLogoDataUrl('');
    setLogoSizeBytes(0);
    setLogoWarning(null);
    setErrorMsg(null);
    if (logoInputRef.current) logoInputRef.current.value = '';
  };

  const handleSignatureFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSignatureWarning(null);
    setErrorMsg(null);

    const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
    const isJpg =
      file.type === 'image/jpeg' ||
      file.type === 'image/jpg' ||
      /\.(jpe?g)$/i.test(file.name);

    if (!isPng && !isJpg) {
      setSignatureWarning('รองรับเฉพาะไฟล์รูปภาพ PNG หรือ JPG เท่านั้น');
      if (signatureInputRef.current) signatureInputRef.current.value = '';
      return;
    }

    setProcessingSignature(true);
    try {
      const resizedDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปลายเซ็นได้'));
        reader.onload = () => {
          const srcDataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!srcDataUrl) {
            reject(new Error('ไม่สามารถอ่านไฟล์รูปลายเซ็นได้'));
            return;
          }
          const img = new Image();
          img.onerror = () => reject(new Error('ไฟล์รูปลายเซ็นไม่ถูกต้อง'));
          img.onload = () => {
            const origW = img.naturalWidth || img.width;
            const origH = img.naturalHeight || img.height;
            if (!origW || !origH) {
              reject(new Error('ขนาดรูปลายเซ็นไม่ถูกต้อง'));
              return;
            }

            // ย่อรูปในเครื่องให้ด้านยาวไม่เกิน 400 พิกเซล โดยรักษาสัดส่วนเดิม
            const maxSide = 400;
            const longest = Math.max(origW, origH);
            const scale = longest > maxSide ? maxSide / longest : 1;
            const targetW = Math.max(1, Math.round(origW * scale));
            const targetH = Math.max(1, Math.round(origH * scale));

            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('ไม่สามารถสร้าง Canvas สำหรับย่อรูปได้'));
              return;
            }

            // เก็บความโปร่งใสของ PNG ไว้
            ctx.clearRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);

            if (isPng) {
              resolve(canvas.toDataURL('image/png'));
            } else {
              resolve(canvas.toDataURL('image/jpeg', 0.9));
            }
          };
          img.src = srcDataUrl;
        };
        reader.readAsDataURL(file);
      });

      const byteSize = computeDataUrlByteSize(resizedDataUrl);
      const maxBytes = 300 * 1024; // 300 KB
      setSignatureDataUrl(resizedDataUrl);
      setSignatureSizeBytes(byteSize);

      if (byteSize > maxBytes) {
        const sizeKb = (byteSize / 1024).toFixed(1);
        setSignatureWarning(
          `ไฟล์รูปลายเซ็นหลังย่อมีขนาด ${sizeKb} KB ซึ่งเกินกำหนด 300 KB กรุณาเลือกไฟล์ใหม่ที่มีขนาดเล็กลง หรือกดลบลายเซ็นก่อนบันทึก`
        );
      } else {
        setSignatureWarning(null);
      }
    } catch (err: any) {
      console.error('Error resizing signature image:', err);
      setSignatureWarning(err?.message || 'เกิดข้อผิดพลาดในการย่อรูปลายเซ็น');
    } finally {
      setProcessingSignature(false);
      if (signatureInputRef.current) signatureInputRef.current.value = '';
    }
  };

  const handleRemoveSignature = () => {
    setSignatureDataUrl('');
    setSignatureSizeBytes(0);
    setSignatureWarning(null);
    setErrorMsg(null);
    if (signatureInputRef.current) signatureInputRef.current.value = '';
  };

  const handleAddItem = () => {
    const trimmed = newNameTh.trim();
    if (!trimmed) {
      setErrorMsg('กรุณาระบุชื่อรายการ (ภาษาไทย)');
      return;
    }
    setErrorMsg(null);
    const id = `${newType}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setPayItems((prev) => [
      ...prev,
      {
        id,
        name: trimmed,
        nameEn: newNameEn.trim(),
        type: newType,
        enabled: true,
      },
    ]);
    setNewNameTh('');
    setNewNameEn('');
  };

  const handleMoveItem = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= payItems.length) return;
    setPayItems((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIdx];
      copy[targetIdx] = temp;
      return copy;
    });
  };

  const handleDeleteOrDisableItem = async (item: PayrollItemDefinition) => {
    setNotice(null);
    setErrorMsg(null);
    const isUsed = await checkPayItemUsedInConfirmedSlips(
      item.id,
      { ...initialSettings, usedPayItemIds },
      loadedSlipsMap
    );

    if (isUsed) {
      // ห้ามลบจริง ให้เปลี่ยนเป็นปิดใช้งานแทน เพื่อให้สลิปเก่ายังแสดงถูก
      setPayItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, enabled: false } : it))
      );
      setUsedPayItemIds((prev) => Array.from(new Set([...prev, item.id])));
      setNotice(
        `รายการ "${item.name}" เคยถูกใช้ในสลิปที่ยืนยันแล้ว ระบบจึงเปลี่ยนเป็น "ปิดใช้งาน" แทนการลบจริง เพื่อให้สลิปเก่ายังแสดงผลได้ถูกต้อง`
      );
    } else {
      setPayItems((prev) => prev.filter((it) => it.id !== item.id));
    }
  };

  const parseMultiplierInput = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? round2(n) : null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabledSave || saving || processingLogo || processingSignature) return;

    // ตรวจสอบขนาดไฟล์โลโก้หลังย่อ ถ้าเกิน 300 KB ให้ขึ้นเตือนและไม่บันทึก
    if (logoDataUrl) {
      const currentBytes = computeDataUrlByteSize(logoDataUrl);
      if (currentBytes > 300 * 1024) {
        const sizeKb = (currentBytes / 1024).toFixed(1);
        const msg = `ไม่สามารถบันทึกได้: โลโก้บริษัทหลังย่อมีขนาด ${sizeKb} KB เกินกำหนด 300 KB กรุณาเปลี่ยนรูปใหม่หรือลบโลโก้ออก`;
        setLogoWarning(msg);
        setErrorMsg(msg);
        return;
      }
    }

    // ตรวจสอบขนาดไฟล์รูปลายเซ็นหลังย่อ ถ้าเกิน 300 KB ให้ขึ้นเตือนและไม่บันทึก
    if (signatureDataUrl) {
      const sigBytes = computeDataUrlByteSize(signatureDataUrl);
      if (sigBytes > 300 * 1024) {
        const sizeKb = (sigBytes / 1024).toFixed(1);
        const msg = `ไม่สามารถบันทึกได้: รูปลายเซ็นหลังย่อมีขนาด ${sizeKb} KB เกินกำหนด 300 KB กรุณาเปลี่ยนรูปใหม่หรือลบลายเซ็นออก`;
        setSignatureWarning(msg);
        setErrorMsg(msg);
        return;
      }
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const nextDoc: PayrollSettingsDoc = {
        ...initialSettings,
        companyName: companyName.trim() || 'Thunder Cloud',
        employeeCodePrefix: employeeCodePrefix.trim() || 'TDE',
        logoDataUrl: logoDataUrl || '',
        legalCompanyName: legalCompanyName.trim(),
        companyAddress: companyAddress.trim(),
        companyTaxId: companyTaxId.replace(/\D/g, '').slice(0, 13),
        ssoEmployerAccount: ssoEmployerAccount.trim(),
        signerName: signerName.trim(),
        signatureDataUrl: signatureDataUrl || '',
        otMultiplierHolidayInHours: parseMultiplierInput(multRed),
        otMultiplierHolidayAfterHours: parseMultiplierInput(multGreen),
        otMultiplierWorkday: parseMultiplierInput(multBlue),
        otMultiplierUnspecified: parseMultiplierInput(multGray),
        payItems: payItems.filter((it) => it.name.trim() !== ''),
        usedPayItemIds,
      };
      await onSave(nextDoc);
    } catch (err) {
      console.error('Error saving payroll settings:', err);
      setErrorMsg('เกิดข้อผิดพลาดในการบันทึกการตั้งค่า กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400">
              <Settings className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                ตั้งค่าระบบสลิปเงินเดือน (`system_settings/payroll_settings`)
              </h3>
              <p className="text-[11px] text-slate-400">
                กำหนดชื่อบริษัท โลโก้บริษัท ตัวคูณ OT ทั้ง 4 ประเภท และจัดการรายการเงินได้ / รายการหัก
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* 1. Company Name, Employee Code Prefix & Company Logo */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-2">
                <label className="block font-bold text-slate-800 dark:text-slate-200">
                  1. ชื่อบริษัท (แสดงบนสลิปเงินเดือน)
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Thunder Cloud"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold"
                />
              </div>

              <div className="space-y-2">
                <label className="block font-bold text-slate-800 dark:text-slate-200">
                  รหัสนำหน้าพนักงาน (`employeeCodePrefix`)
                </label>
                <input
                  type="text"
                  value={employeeCodePrefix}
                  onChange={(e) => setEmployeeCodePrefix(e.target.value)}
                  placeholder="TDE"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* ช่องโลโก้บริษัท */}
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <label className="block font-bold text-slate-800 dark:text-slate-200">
                    โลโก้บริษัท (แสดงมุมบนซ้ายของสลิปเงินเดือน)
                  </label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    รองรับไฟล์ PNG หรือ JPG (ย่ออัตโนมัติให้ด้านยาวไม่เกิน 400px รักษาความโปร่งใสของ PNG และขนาดหลังย่อต้องไม่เกิน 300 KB)
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={processingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    {processingLogo ? 'กำลังย่อรูป...' : logoDataUrl ? 'เปลี่ยนโลโก้' : 'อัปโหลดโลโก้ (PNG / JPG)'}
                  </button>

                  {logoDataUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveLogo}
                      className="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-300 font-bold flex items-center gap-1 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>ลบโลโก้</span>
                    </button>
                  )}
                </div>
              </div>

              {logoDataUrl ? (
                <div className="flex items-center gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <div className="px-3 py-2 rounded-lg bg-slate-100/80 dark:bg-slate-800/80 border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center">
                    <img
                      src={logoDataUrl}
                      alt="ตัวอย่างโลโก้บริษัท"
                      style={{
                        height: '56px',
                        width: 'auto',
                        maxWidth: '180px',
                        objectFit: 'contain',
                        display: 'block',
                      }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      ตัวอย่างโลโก้ที่จะแสดงบนสลิปเงินเดือน (ความสูงประมาณ 56px)
                    </div>
                    <div className="text-slate-400">
                      ขนาดข้อมูลหลังย่อ:{' '}
                      {((logoSizeBytes || computeDataUrlByteSize(logoDataUrl)) / 1024).toFixed(1)} KB / สูงสุด 300 KB
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-400 italic">
                  ยังไม่ได้ตั้งค่าโลโก้บริษัท (สลิปเงินเดือนจะแสดงตามรูปแบบเดิม)
                </div>
              )}

              {logoWarning && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{logoWarning}</span>
                </div>
              )}
            </div>
          </div>

          {/* 2. OT Multipliers (4 values) */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 space-y-3">
            <div>
              <div className="font-bold text-slate-800 dark:text-slate-200">
                2. ตัวคูณ OT ทั้ง 4 ประเภท (แอดมินต้องกรอกให้ครบทั้ง 4 ค่าจึงจะคำนวณสลิปได้)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                สูตรค่า OT แต่ละประเภท = ชั่วโมง OT ที่อนุมัติแล้ว × ค่าแรงต่อชั่วโมง (salary ÷ 30 ÷ 8) × ตัวคูณ
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* แดง: holiday_in_hours */}
              <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/50 dark:bg-rose-950/30">
                <label className="block font-bold text-rose-800 dark:text-rose-300 mb-1">
                  OT วันหยุด ในเวลางาน (สีแดง)
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-rose-600 dark:text-rose-400 font-bold">×</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={multRed}
                    onChange={(e) => setMultRed(e.target.value)}
                    placeholder="ระบุตัวคูณ เช่น 1 หรือ 2"
                    className="w-full px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* เขียว: holiday_after_hours */}
              <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/30">
                <label className="block font-bold text-emerald-800 dark:text-emerald-300 mb-1">
                  OT วันหยุด หลังเวลางาน (สีเขียว)
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">×</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={multGreen}
                    onChange={(e) => setMultGreen(e.target.value)}
                    placeholder="ระบุตัวคูณ เช่น 3"
                    className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* ฟ้า: workday */}
              <div className="p-3 rounded-xl border border-sky-200 dark:border-sky-900/70 bg-sky-50/50 dark:bg-sky-950/30">
                <label className="block font-bold text-sky-800 dark:text-sky-300 mb-1">
                  OT วันทำงานปกติ (สีฟ้า)
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-sky-600 dark:text-sky-400 font-bold">×</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={multBlue}
                    onChange={(e) => setMultBlue(e.target.value)}
                    placeholder="ระบุตัวคูณ เช่น 1.5"
                    className="w-full px-3 py-1.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* เทา: unspecified */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  OT ไม่ระบุประเภท (สีเทา)
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500 font-bold">×</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={multGray}
                    onChange={(e) => setMultGray(e.target.value)}
                    placeholder="ระบุตัวคูณ เช่น 1.5"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3. Pay Items Management */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 space-y-3">
            <div>
              <div className="font-bold text-slate-800 dark:text-slate-200">
                3. รายการเงินได้ (Earnings) และ รายการหัก (Deductions)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                เพิ่ม แก้ไข ลบ เปิด/ปิดใช้งาน และจัดเรียงลำดับได้ (รายการที่เคยใช้ในสลิปที่ยืนยันแล้วจะเปลี่ยนเป็นปิดใช้งานแทนการลบจริง)
              </p>
            </div>

            {notice && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>{notice}</span>
              </div>
            )}

            {/* Add new pay item bar */}
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
              <div className="sm:col-span-4">
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                  ชื่อรายการ (ไทย) *
                </label>
                <input
                  type="text"
                  value={newNameTh}
                  onChange={(e) => setNewNameTh(e.target.value)}
                  placeholder="เช่น ค่าตำแหน่ง, ค่าเดินทาง"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                  ชื่อภาษาอังกฤษ (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  value={newNameEn}
                  onChange={(e) => setNewNameEn(e.target.value)}
                  placeholder="e.g. Position Allowance"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                  ประเภท
                </label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as PayrollItemType)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold cursor-pointer"
                >
                  <option value="earning">เงินได้ (+)</option>
                  <option value="deduction">รายการหัก (-)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="w-full px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มรายการ</span>
                </button>
              </div>
            </div>

            {/* Pay items list */}
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {payItems.map((item, idx) => (
                <div
                  key={item.id}
                  className={clsx(
                    'p-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition',
                    item.enabled
                      ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                      : 'bg-slate-100/70 dark:bg-slate-800/40 border-slate-200/60 dark:border-slate-800 opacity-70'
                  )}
                >
                  <div className="flex items-center gap-2 flex-1 min-w-0 flex-wrap sm:flex-nowrap">
                    <span
                      className={clsx(
                        'px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0',
                        item.type === 'earning'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                      )}
                    >
                      {item.type === 'earning' ? 'เงินได้' : 'รายการหัก'}
                    </span>

                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) =>
                        setPayItems((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, name: e.target.value } : it))
                        )
                      }
                      placeholder="ชื่อภาษาไทย"
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-bold text-slate-900 dark:text-white min-w-[140px] flex-1"
                    />

                    <input
                      type="text"
                      value={item.nameEn || ''}
                      onChange={(e) =>
                        setPayItems((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, nameEn: e.target.value } : it))
                        )
                      }
                      placeholder="ชื่ออังกฤษ (ไม่บังคับ)"
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-slate-600 dark:text-slate-300 min-w-[120px] flex-1"
                    />

                    <select
                      value={item.type}
                      onChange={(e) =>
                        setPayItems((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, type: e.target.value as PayrollItemType } : it
                          )
                        )
                      }
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold cursor-pointer"
                    >
                      <option value="earning">เงินได้</option>
                      <option value="deduction">รายการหัก</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 justify-end">
                    <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer text-[11px] font-semibold">
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(e) =>
                          setPayItems((prev) =>
                            prev.map((it, i) =>
                              i === idx ? { ...it, enabled: e.target.checked } : it
                            )
                          )
                        }
                        className="rounded text-indigo-600 w-3.5 h-3.5 cursor-pointer"
                      />
                      <span>{item.enabled ? 'เปิดใช้' : 'ปิดใช้'}</span>
                    </label>

                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMoveItem(idx, -1)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                      title="เลื่อนขึ้น"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={idx === payItems.length - 1}
                      onClick={() => handleMoveItem(idx, 1)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                      title="เลื่อนลง"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteOrDisableItem(item)}
                      className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                      title="ลบรายการ (หากเคยใช้ในสลิปที่ยืนยันแล้วจะเปลี่ยนเป็นปิดใช้งานแทน)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 4. ข้อมูลสำหรับ 50 ทวิ */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 space-y-3">
            <div>
              <div className="font-bold text-slate-800 dark:text-slate-200">
                ข้อมูลสำหรับ 50 ทวิ (หนังสือรับรองการหักภาษี ณ ที่จ่าย)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                ข้อมูลผู้มีหน้าที่หักภาษี ณ ที่จ่าย สำหรับออกเอกสาร 50 ทวิ (แยกจากชื่อบริษัทบนสลิปเงินเดือน)
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                  ชื่อนิติบุคคลตามกฎหมาย (`legalCompanyName`)
                </label>
                <input
                  type="text"
                  value={legalCompanyName}
                  onChange={(e) => setLegalCompanyName(e.target.value)}
                  placeholder="เช่น บริษัท ธันเดอร์ คลาวด์ จำกัด"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                  ที่อยู่บริษัท (`companyAddress`)
                </label>
                <textarea
                  rows={2}
                  value={companyAddress}
                  onChange={(e) => setCompanyAddress(e.target.value)}
                  placeholder="เลขที่ อาคาร ชั้น ซอย ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                  เลขผู้เสียภาษี 13 หลัก (`companyTaxId`)
                </label>
                <input
                  type="text"
                  maxLength={17}
                  value={companyTaxId}
                  onChange={(e) => setCompanyTaxId(e.target.value.replace(/\D/g, '').slice(0, 13))}
                  placeholder="ระบุเลข 13 หลัก"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono font-bold"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                  เลขบัญชีนายจ้างประกันสังคม (`ssoEmployerAccount`)
                </label>
                <input
                  type="text"
                  value={ssoEmployerAccount}
                  onChange={(e) => setSsoEmployerAccount(e.target.value)}
                  placeholder="เช่น 10-1234567-8"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                  ชื่อผู้ลงนาม (`signerName`)
                </label>
                <input
                  type="text"
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                  placeholder="ชื่อ-นามสกุล ผู้มีหน้าที่หักภาษี ณ ที่จ่าย"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold"
                />
              </div>
            </div>

            {/* รูปลายเซ็น (ไม่บังคับ) */}
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <label className="block font-bold text-slate-800 dark:text-slate-200">
                    รูปลายเซ็น (`signatureDataUrl` - ไม่บังคับ)
                  </label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    รองรับไฟล์ PNG หรือ JPG (ย่ออัตโนมัติให้ด้านยาวไม่เกิน 400px รักษาความโปร่งใสของ PNG และขนาดหลังย่อต้องไม่เกิน 300 KB)
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    ref={signatureInputRef}
                    type="file"
                    accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                    onChange={handleSignatureFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={processingSignature}
                    onClick={() => signatureInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    {processingSignature
                      ? 'กำลังย่อรูป...'
                      : signatureDataUrl
                      ? 'เปลี่ยนรูปลายเซ็น'
                      : 'อัปโหลดรูปลายเซ็น (PNG / JPG)'}
                  </button>

                  {signatureDataUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveSignature}
                      className="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-300 font-bold flex items-center gap-1 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>ลบลายเซ็น</span>
                    </button>
                  )}
                </div>
              </div>

              {signatureDataUrl ? (
                <div className="flex items-center gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <div className="px-3 py-2 rounded-lg bg-slate-100/80 dark:bg-slate-800/80 border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center">
                    <img
                      src={signatureDataUrl}
                      alt="ตัวอย่างรูปลายเซ็น"
                      style={{
                        height: '44px',
                        width: 'auto',
                        maxWidth: '160px',
                        objectFit: 'contain',
                        display: 'block',
                      }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      ตัวอย่างลายเซ็นที่จะแสดงในช่องลงชื่อ 50 ทวิ
                    </div>
                    <div className="text-slate-400">
                      ขนาดข้อมูลหลังย่อ:{' '}
                      {((signatureSizeBytes || computeDataUrlByteSize(signatureDataUrl)) / 1024).toFixed(1)} KB / สูงสุด 300 KB
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-400 italic">
                  ไม่ได้อัปโหลดรูปลายเซ็น (เอกสาร 50 ทวิ จะแสดงชื่อตัวพิมพ์ของผู้ลงนามแทน)
                </div>
              )}

              {signatureWarning && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{signatureWarning}</span>
                </div>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={disabledSave || saving}
              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ===============================================================
// Sub-Modal 2: Employee Payroll Slip Detail & Live Calculator Modal
// ===============================================================

function EmployeePayrollSlipModal({
  employee,
  profile,
  cycleKey,
  cycleLabel,
  periodLabel,
  defaultPayDate,
  settings,
  multipliersReady,
  initialRowData,
  actorName,
  isHrUnlocked,
  readOnly = false,
  downloadingPdf,
  onPreviewSlip,
  onDownloadSlipPdf,
  onOpenSettings,
  onClose,
  onSavedSlip,
}: {
  employee: { uid: string; name: string; username?: string; avatarEmoji?: string };
  profile: HRProfile;
  cycleKey: string;
  cycleLabel: string;
  periodLabel: string;
  defaultPayDate: string;
  settings: PayrollSettingsDoc;
  multipliersReady: boolean;
  initialRowData?: EmployeeRowComputedData;
  actorName: string;
  isHrUnlocked: boolean;
  readOnly?: boolean;
  downloadingPdf: boolean;
  onPreviewSlip: (slip: PayrollSlip, ytd: PayslipYTDInfo) => void;
  onDownloadSlipPdf: (slip: PayrollSlip, ytd: PayslipYTDInfo) => void;
  onOpenSettings: () => void;
  onClose: () => void;
  onSavedSlip: (savedSlip: PayrollSlip, usedItemIds: string[]) => Promise<void>;
}) {
  const year = useMemo(() => getYearFromCycleKey(cycleKey), [cycleKey]);

  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState<number>(0);

  const [privateData, setPrivateData] = useState<HRPrivateData | null>(
    initialRowData?.privateData || null
  );
  const [otHours, setOtHours] = useState<ApprovedOTHoursByType>(
    initialRowData?.otHours || {
      holiday_in_hours: 0,
      holiday_after_hours: 0,
      workday: 0,
      unspecified: 0,
      totalHours: 0,
    }
  );
  const [approvedAdvance, setApprovedAdvance] = useState<number>(
    initialRowData?.approvedAdvance || 0
  );
  const [existingSlip, setExistingSlip] = useState<PayrollSlip | null>(
    initialRowData?.slip || null
  );
  const [yearConfirmedSlips, setYearConfirmedSlips] = useState<PayrollSlip[]>([]);
  const [taxCertOpening, setTaxCertOpening] = useState<TaxCertificateDoc | null>(null);
  const [hasTaxCertDoc, setHasTaxCertDoc] = useState<boolean>(true);

  // Form inputs (live calculation while typing)
  const [payDate, setPayDate] = useState<string>(
    initialRowData?.slip?.payDate || defaultPayDate || getDefaultPayDate(cycleKey)
  );
  const [withholdingTaxStr, setWithholdingTaxStr] = useState<string>(
    initialRowData?.slip?.withholdingTax ? String(initialRowData.slip.withholdingTax) : '0'
  );
  const [itemAmounts, setItemAmounts] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    initialRowData?.slip?.items?.forEach((it) => {
      map[it.id] = String(it.amount ?? 0);
    });
    return map;
  });
  const [itemPaidDates, setItemPaidDates] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    initialRowData?.slip?.items?.forEach((it) => {
      if (it.paidDate) {
        map[it.id] = it.paidDate;
      }
    });
    return map;
  });
  const [remark, setRemark] = useState<string>(initialRowData?.slip?.remark || '');
  const [leavePersonalStr, setLeavePersonalStr] = useState<string>(
    initialRowData?.slip?.leaveDays?.personal !== undefined
      ? String(initialRowData.slip.leaveDays.personal)
      : ''
  );
  const [leaveSickStr, setLeaveSickStr] = useState<string>(
    initialRowData?.slip?.leaveDays?.sick !== undefined
      ? String(initialRowData.slip.leaveDays.sick)
      : ''
  );
  const [leaveVacationStr, setLeaveVacationStr] = useState<string>(
    initialRowData?.slip?.leaveDays?.vacation !== undefined
      ? String(initialRowData.slip.leaveDays.vacation)
      : ''
  );
  const [leaveOtherStr, setLeaveOtherStr] = useState<string>(
    initialRowData?.slip?.leaveDays?.other !== undefined
      ? String(initialRowData.slip.leaveDays.other)
      : ''
  );

  // Bank account masking toggle
  const [showFullBankAccount, setShowFullBankAccount] = useState<boolean>(false);

  // Unconfirm state
  const [showUnconfirmBox, setShowUnconfirmBox] = useState<boolean>(false);
  const [unconfirmReason, setUnconfirmReason] = useState<string>('');
  const [savingAction, setSavingAction] = useState<'draft' | 'confirmed' | 'unconfirm' | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);

  // Load fresh employee slip data & YTD confirmed slips on modal open
  useEffect(() => {
    let isCancelled = false;

    async function loadDetail() {
      setLoading(true);
      setLoadError(null);
      try {
        const fallbackName = profile.fullName || employee.name;
        const loadTaxCertPromise = (async () => {
          try {
            const snap = await getDoc(doc(db, 'tax_certificates', `${year}_${employee.uid}`));
            if (snap.exists()) {
              return { cert: snap.data() as TaxCertificateDoc, exists: true };
            }
            return { cert: null, exists: false };
          } catch (e) {
            console.warn(`Could not fetch tax_certificates/${year}_${employee.uid}:`, e);
            return { cert: null, exists: false };
          }
        })();

        const [priv, slip, ot, adv, ytdSlips, taxCertResult] = await Promise.all([
          fetchHRPrivateEmployee(employee.uid, fallbackName),
          fetchPayrollSlip(cycleKey, employee.uid),
          fetchEmployeeCycleApprovedOT(employee.uid, cycleKey),
          fetchEmployeeCycleApprovedAdvance(employee.uid, cycleKey),
          fetchEmployeeYearConfirmedSlips(employee.uid, year),
          loadTaxCertPromise,
        ]);

        if (isCancelled) return;
        setPrivateData(priv);
        setExistingSlip(slip);
        setOtHours(ot);
        setApprovedAdvance(adv);
        setYearConfirmedSlips(ytdSlips);
        setTaxCertOpening(taxCertResult.cert);
        setHasTaxCertDoc(taxCertResult.exists);

        if (slip) {
          setPayDate(slip.payDate || defaultPayDate || getDefaultPayDate(cycleKey));
          setWithholdingTaxStr(String(slip.withholdingTax ?? 0));
          const map: Record<string, string> = {};
          const dateMap: Record<string, string> = {};
          slip.items?.forEach((it) => {
            map[it.id] = String(it.amount ?? 0);
            if (it.paidDate) {
              dateMap[it.id] = it.paidDate;
            }
          });
          setItemAmounts(map);
          setItemPaidDates(dateMap);
          setRemark(slip.remark || '');
          setLeavePersonalStr(
            slip.leaveDays?.personal !== undefined ? String(slip.leaveDays.personal) : ''
          );
          setLeaveSickStr(
            slip.leaveDays?.sick !== undefined ? String(slip.leaveDays.sick) : ''
          );
          setLeaveVacationStr(
            slip.leaveDays?.vacation !== undefined ? String(slip.leaveDays.vacation) : ''
          );
          setLeaveOtherStr(
            slip.leaveDays?.other !== undefined ? String(slip.leaveDays.other) : ''
          );
        } else {
          setLeavePersonalStr('');
          setLeaveSickStr('');
          setLeaveVacationStr('');
          setLeaveOtherStr('');
        }
      } catch (err) {
        console.error('Error loading employee slip modal data:', err);
        if (!isCancelled) {
          setLoadError(
            'โหลดข้อมูลสลิปของพนักงานไม่สำเร็จ กรุณากดโหลดใหม่ (ระบบปิดปุ่มบันทึกและยืนยันเพื่อป้องกันข้อมูลทับหาย)'
          );
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadDetail();
    return () => {
      isCancelled = true;
    };
  }, [employee.uid, employee.name, profile.fullName, cycleKey, year, defaultPayDate, reloadCount]);

  const isConfirmed = existingSlip?.status === 'confirmed';
  const hasSalary = Boolean(privateData && Number(privateData.salary) > 0);

  // Merge active payItems with any historical items stored on this slip
  const effectivePayItems = useMemo(() => {
    const list: PayrollItemDefinition[] = [];
    const seen = new Set<string>();

    settings.payItems.forEach((def) => {
      if (def.enabled || (existingSlip?.items?.some((i) => i.id === def.id && i.amount > 0))) {
        list.push(def);
        seen.add(def.id);
      }
    });

    existingSlip?.items?.forEach((oldItem) => {
      if (!seen.has(oldItem.id)) {
        list.push({
          id: oldItem.id,
          name: oldItem.name,
          nameEn: oldItem.nameEn,
          type: oldItem.type,
          enabled: false,
        });
        seen.add(oldItem.id);
      }
    });

    return list;
  }, [settings.payItems, existingSlip]);

  // Live calculation while typing
  const liveCalc = useMemo(() => {
    if (!privateData) return null;

    const slipItems: PayrollSlipItem[] = effectivePayItems.map((def) => {
      const rawPaidDate = def.type === 'earning' ? (itemPaidDates[def.id] || '').trim() : '';
      return {
        id: def.id,
        name: def.name,
        nameEn: def.nameEn,
        type: def.type,
        amount: round2(Math.max(0, parseFloat(itemAmounts[def.id] || '0') || 0)),
        ...(rawPaidDate ? { paidDate: rawPaidDate } : {}),
      };
    });

    return calculatePayrollSlipValues({
      privateData,
      otHours,
      settings,
      approvedAdvanceAmount: approvedAdvance,
      withholdingTax: round2(Math.max(0, parseFloat(withholdingTaxStr || '0') || 0)),
      items: slipItems,
      startDate: profile.startDate,
      cycleKey,
      lastWorkingDate: profile.lastWorkingDate,
    });
  }, [
    privateData,
    otHours,
    settings,
    approvedAdvance,
    withholdingTaxStr,
    effectivePayItems,
    itemAmounts,
    itemPaidDates,
    profile.startDate,
    profile.lastWorkingDate,
    cycleKey,
  ]);

  const startsAfterCycleEnd =
    !isConfirmed && Boolean(liveCalc?.prorationInfo?.startsAfterCycleEnd);
  const endsBeforeCycleStart =
    !isConfirmed && Boolean(liveCalc?.prorationInfo?.endsBeforeCycleStart);
  const blockConfirmReason = liveCalc?.prorationInfo?.blockConfirmReason;
  const isResignedZeroEarningsBlocked =
    endsBeforeCycleStart && (liveCalc?.totalEarnings ?? 0) <= 0;
  const isProrationConfirmBlocked = startsAfterCycleEnd || isResignedZeroEarningsBlocked;
  const isMissingStartDate =
    !isConfirmed && Boolean(liveCalc?.prorationInfo?.isMissingStartDate);
  const isInvalidStartDate =
    !isConfirmed && Boolean(liveCalc?.prorationInfo?.isInvalidStartDate);

  // Displayed values: if confirmed, show the locked confirmed values; otherwise show liveCalc
  const displayedValues = useMemo(() => {
    if (isConfirmed && existingSlip) {
      return {
        salary: existingSlip.salary,
        proration: existingSlip.proration,
        hourlyRate: existingSlip.hourlyRate,
        otLines: existingSlip.otLines,
        otTotal: existingSlip.otTotal,
        ssoAmount: existingSlip.ssoAmount,
        advanceAmount: existingSlip.advanceAmount,
        withholdingTax: existingSlip.withholdingTax,
        items: existingSlip.items || [],
        totalEarnings: existingSlip.totalEarnings,
        totalDeductions: existingSlip.totalDeductions,
        netPay: existingSlip.netPay,
      };
    }
    return liveCalc;
  }, [isConfirmed, existingSlip, liveCalc]);

  // YTD Totals (including opening balance + confirmed slips before this cycle + this cycle's slip!)
  const ytdTotals = useMemo(() => {
    if (!displayedValues) {
      return { ytdEarnings: 0, ytdTax: 0, ytdSso: 0, previousConfirmedCount: 0 };
    }
    return calculateYTDTotals(
      yearConfirmedSlips,
      cycleKey,
      {
        totalEarnings: displayedValues.totalEarnings,
        withholdingTax: displayedValues.withholdingTax,
        ssoAmount: displayedValues.ssoAmount,
      },
      taxCertOpening
    );
  }, [yearConfirmedSlips, cycleKey, displayedValues, taxCertOpening]);

  // YTD Totals computed strictly from stored existingSlip in payroll_slips (no recalculation when printing/previewing)
  const storedSlipYtdTotals = useMemo<PayslipYTDInfo>(() => {
    if (!existingSlip) {
      return { ytdEarnings: 0, ytdTax: 0, ytdSso: 0 };
    }
    const ytd = calculateYTDTotals(
      yearConfirmedSlips,
      existingSlip.cycleKey,
      {
        totalEarnings: existingSlip.totalEarnings,
        withholdingTax: existingSlip.withholdingTax,
        ssoAmount: existingSlip.ssoAmount,
      },
      taxCertOpening
    );
    return {
      ytdEarnings: ytd.ytdEarnings,
      ytdTax: ytd.ytdTax,
      ytdSso: ytd.ytdSso,
    };
  }, [yearConfirmedSlips, existingSlip, taxCertOpening]);

  const handleSave = async (targetStatus: 'draft' | 'confirmed') => {
    if (readOnly || loading || loadError || !liveCalc || !privateData || !multipliersReady) return;
    if (targetStatus === 'confirmed' && !hasSalary) {
      setActionError('ไม่สามารถยืนยันสลิปได้ เนื่องจากพนักงานยังไม่มีข้อมูลเงินเดือนในข้อมูลลับ HR');
      return;
    }
    if (targetStatus === 'confirmed' && liveCalc.prorationInfo.startsAfterCycleEnd) {
      setActionError(
        liveCalc.prorationInfo.blockConfirmReason ||
          'ไม่สามารถยืนยันสลิปรอบนี้ได้ เนื่องจากวันเริ่มงานของพนักงานอยู่หลังวันสุดท้ายของรอบเงินเดือน'
      );
      return;
    }
    if (
      targetStatus === 'confirmed' &&
      liveCalc.prorationInfo.endsBeforeCycleStart &&
      liveCalc.totalEarnings <= 0
    ) {
      setActionError(
        liveCalc.prorationInfo.blockConfirmReason ||
          'ไม่สามารถยืนยันสลิปรอบนี้ได้ เนื่องจากพนักงานลาออกแล้วและไม่มีเงินได้ในรอบนี้'
      );
      return;
    }

    const parseLeaveVal = (raw: string): number | undefined => {
      const trimmed = (raw || '').trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0) return undefined;
      return round2(n);
    };

    const hasNegativeLeave = [
      leavePersonalStr,
      leaveSickStr,
      leaveVacationStr,
      leaveOtherStr,
    ].some((raw) => {
      const trimmed = (raw || '').trim();
      return trimmed !== '' && Number(trimmed) < 0;
    });

    if (hasNegativeLeave) {
      setActionError('จำนวนวันลาห้ามติดลบ กรุณาตรวจสอบช่องรายการลา');
      return;
    }

    const leaveDaysObj: Record<string, number> = {};
    const pVal = parseLeaveVal(leavePersonalStr);
    const sVal = parseLeaveVal(leaveSickStr);
    const vVal = parseLeaveVal(leaveVacationStr);
    const oVal = parseLeaveVal(leaveOtherStr);
    if (pVal !== undefined) leaveDaysObj.personal = pVal;
    if (sVal !== undefined) leaveDaysObj.sick = sVal;
    if (vVal !== undefined) leaveDaysObj.vacation = vVal;
    if (oVal !== undefined) leaveDaysObj.other = oVal;

    setSavingAction(targetStatus);
    setActionError(null);
    try {
      const snapshot = {
        fullName: profile.fullName || employee.name,
        nickname: profile.nickname || '',
        position: profile.position || '',
        bankName: privateData.bankName || '',
        accountNumber: privateData.accountNumber || '',
        accountName: privateData.accountName || profile.fullName || employee.name,
      };

      const savedBase = await savePayrollSlip({
        employeeId: employee.uid,
        cycleKey,
        payDate: payDate || getDefaultPayDate(cycleKey),
        status: targetStatus,
        calc: liveCalc,
        remark,
        snapshot,
        actorName,
        existingSlip,
      });

      const docId = savedBase.id || `${cycleKey}_${employee.uid}`;
      const finalSaved: PayrollSlip = {
        ...savedBase,
        ...(Object.keys(leaveDaysObj).length > 0 ? { leaveDays: leaveDaysObj } : {}),
      };

      if (Object.keys(leaveDaysObj).length > 0) {
        await setDoc(
          doc(db, 'payroll_slips', docId),
          { leaveDays: leaveDaysObj },
          { merge: true }
        );
      }

      const usedItemIds = liveCalc.items
        .filter((it) => it.amount > 0)
        .map((it) => it.id);

      setExistingSlip(finalSaved);
      await onSavedSlip(finalSaved, usedItemIds);
    } catch (err) {
      console.error('Error saving payroll slip:', err);
      const errMsg = err instanceof Error ? err.message : '';
      setActionError(
        errMsg.startsWith('ไม่สามารถยืนยันสลิป')
          ? errMsg
          : 'บันทึกสลิปเงินเดือนไม่สำเร็จ กรุณาตรวจสอบสิทธิ์หรือลองใหม่อีกครั้ง'
      );
    } finally {
      setSavingAction(null);
    }
  };

  const handleUnconfirm = async () => {
    if (readOnly) return;
    if (!existingSlip || !unconfirmReason.trim()) {
      setActionError('กรุณาระบุเหตุผลในการยกเลิกการยืนยันสลิป');
      return;
    }

    setSavingAction('unconfirm');
    setActionError(null);
    try {
      const updated = await unconfirmPayrollSlip({
        slip: existingSlip,
        reason: unconfirmReason.trim(),
        actorName,
      });
      setExistingSlip(updated);
      setShowUnconfirmBox(false);
      setUnconfirmReason('');
      await onSavedSlip(updated, []);
    } catch (err) {
      console.error('Error unconfirming payroll slip:', err);
      setActionError('ไม่สามารถยกเลิกการยืนยันสลิปได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSavingAction(null);
    }
  };

  const fmtMoney = (n: number) =>
    (Number(n) || 0).toLocaleString('th-TH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const displaySnapshot = isConfirmed && existingSlip?.snapshot
    ? existingSlip.snapshot
    : {
        fullName: profile.fullName || employee.name,
        nickname: profile.nickname || '',
        position: profile.position || '-',
        bankName: privateData?.bankName || '-',
        accountNumber: privateData?.accountNumber || '',
        accountName: privateData?.accountName || profile.fullName || employee.name,
      };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl p-5 space-y-4 max-h-[93vh] overflow-y-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <AnimalAvatar
              avatarEmoji={employee.avatarEmoji}
              identifier={employee.username || employee.uid}
              name={employee.name}
              size="md"
            />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  สลิปเงินเดือน: {displaySnapshot.fullName}
                </h3>
                {isResignedBefore(profile, getLocalTodayYMD()) && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                    ลาออกแล้ว
                  </span>
                )}
                {isConfirmed ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>ยืนยันแล้ว (ล็อกการแก้ไข)</span>
                  </span>
                ) : existingSlip?.status === 'draft' ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800">
                    ฉบับร่าง (Draft)
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                    ยังไม่สร้างสลิป
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {settings.companyName || 'Thunder Cloud'} • {cycleLabel} ({periodLabel})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
            <button
              type="button"
              disabled={!isHrUnlocked || !existingSlip || loading || Boolean(loadError)}
              onClick={() => existingSlip && onPreviewSlip(existingSlip, storedSlipYtdTotals)}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                existingSlip
                  ? existingSlip.status === 'draft'
                    ? 'ดูตัวอย่างสลิปฉบับร่าง (แสดงลายน้ำ ร่าง - ยังไม่ยืนยัน)'
                    : 'ดูตัวอย่างสลิปเงินเดือนหน้าตาจริง'
                  : 'กรุณากดบันทึกร่างหรือยืนยันสลิปก่อนดูตัวอย่างสลิป'
              }
            >
              <Eye className="w-3.5 h-3.5 text-indigo-500" />
              <span>ดูตัวอย่างสลิป</span>
            </button>

            <button
              type="button"
              disabled={
                !isHrUnlocked ||
                !isConfirmed ||
                !existingSlip ||
                downloadingPdf ||
                loading ||
                Boolean(loadError)
              }
              onClick={() => existingSlip && onDownloadSlipPdf(existingSlip, storedSlipYtdTotals)}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                isConfirmed
                  ? 'ดาวน์โหลดสลิปเงินเดือนเป็นไฟล์ PDF'
                  : existingSlip?.status === 'draft'
                  ? 'สลิปที่ยังเป็นร่างไม่สามารถดาวน์โหลด PDF ได้ กรุณายืนยันสลิปก่อน'
                  : 'ยังไม่ได้สร้างและยืนยันสลิป'
              }
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadingPdf ? 'กำลังสร้าง PDF...' : 'ดาวน์โหลด PDF'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Load Error Banner */}
        {loadError && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => setReloadCount((c) => c + 1)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>โหลดใหม่</span>
            </button>
          </div>
        )}

        {/* Missing OT Multipliers Warning */}
        {!multipliersReady && (
          <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>
                ยังไม่ได้ตั้งค่าตัวคูณ OT ครบทั้ง 4 ประเภท กรุณาตั้งค่าตัวคูณ OT ก่อนคำนวณและบันทึกสลิป
              </span>
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0 cursor-pointer"
              >
                ไปที่ตั้งค่าตัวคูณ OT
              </button>
            )}
          </div>
        )}

        {/* Missing Salary Warning */}
        {!loading && !loadError && !hasSalary && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              คำเตือน: พนักงานคนนี้ยังไม่มีข้อมูลเงินเดือนในข้อมูลลับ HR (salary = 0) กรุณาระบุเงินเดือนในหน้า HR ก่อน ระบบไม่อนุญาตให้กดยืนยันสลิป
            </span>
          </div>
        )}

        {/* Starts After Cycle End Warning */}
        {!loading && !loadError && hasSalary && startsAfterCycleEnd && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {blockConfirmReason ||
                'ไม่สามารถยืนยันสลิปรอบนี้ได้ เนื่องจากวันเริ่มงานของพนักงานอยู่หลังวันสุดท้ายของรอบเงินเดือน (เงินเดือนรอบนี้ = 0 บาท)'}
            </span>
          </div>
        )}

        {/* Resigned Before Cycle & Zero Earnings Warning */}
        {!loading && !loadError && hasSalary && isResignedZeroEarningsBlocked && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {blockConfirmReason ||
                'พนักงานลาออกแล้ว และไม่มีเงินได้ในรอบนี้'}
            </span>
          </div>
        )}

        {/* Missing / Invalid Start Date Yellow Warning */}
        {!loading && !loadError && hasSalary && (isMissingStartDate || isInvalidStartDate) && (
          <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {isMissingStartDate
                ? 'คำเตือน: พนักงานคนนี้ยังไม่ได้ใส่วันเริ่มงานในข้อมูล HR ระบบจึงคิดเงินเดือนเต็มเดือน หากเริ่มงานกลางรอบกรุณาระบุวันเริ่มงานในหน้า HR ก่อน'
                : 'คำเตือน: รูปแบบวันเริ่มงานในข้อมูล HR ไม่ถูกต้อง ระบบจึงคิดเงินเดือนเต็มเดือน กรุณาตรวจสอบวันเริ่มงานในหน้า HR'}
            </span>
          </div>
        )}

        {loading ? (
          <div className="p-12 text-center text-slate-400 text-xs">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
            กำลังโหลดข้อมูลเงินเดือน OT และยอดสะสมทั้งปี...
          </div>
        ) : displayedValues ? (
          <div className="space-y-4 text-xs">
            {/* Employee & Bank Snapshot Info + Pay Date */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
              <div>
                <div className="text-[10px] font-semibold text-slate-400">ชื่อ-นามสกุล / ตำแหน่ง</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {displaySnapshot.fullName}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  ตำแหน่ง: {displaySnapshot.position || '-'}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-semibold text-slate-400 flex items-center justify-between">
                  <span>บัญชีธนาคารรับเงินเดือน</span>
                  {displaySnapshot.accountNumber && (
                    <button
                      type="button"
                      onClick={() => setShowFullBankAccount((v) => !v)}
                      className="text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      {showFullBankAccount ? (
                        <>
                          <EyeOff className="w-3 h-3" />
                          <span>ซ่อนเลข</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3 h-3" />
                          <span>ดูเลขเต็ม</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {displaySnapshot.bankName || '-'}
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  เลขบัญชี:{' '}
                  {displaySnapshot.accountNumber
                    ? showFullBankAccount
                      ? displaySnapshot.accountNumber
                      : maskSensitiveNumber(displaySnapshot.accountNumber)
                    : '-'}
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                  วันที่จ่ายเงิน (Pay Date)
                </label>
                <input
                  type="date"
                  disabled={isConfirmed}
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white disabled:opacity-60"
                />
              </div>
            </div>

            {/* Two-Column Breakdown: Earnings (Left) vs Deductions (Right) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* LEFT: EARNINGS */}
              <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/20 dark:bg-emerald-950/15 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-emerald-200/70 dark:border-emerald-900/50">
                  <span className="font-extrabold text-emerald-800 dark:text-emerald-300 text-sm">
                    รายการเงินได้ (Earnings)
                  </span>
                  <span className="text-[11px] font-semibold text-slate-500">
                    ค่าแรง/ชม.: {fmtMoney(displayedValues.hourlyRate)} บาท ({displayedValues.proration ? 'เงินเดือนเต็ม' : 'เงินเดือน'} ÷ 30 ÷ 8)
                  </span>
                </div>

                {/* Base Salary (Read-only calculated from hr_private) */}
                <div className="flex items-start justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800/70">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800 dark:text-slate-200">
                      เงินเดือนพื้นฐาน (Salary)
                    </div>
                    <div className="text-[10px] text-slate-400">ดึงจากข้อมูลลับ HR (แก้ไขไม่ได้ในหน้านี้)</div>
                    {displayedValues.proration &&
                      displayedValues.proration.fullSalary > 0 &&
                      (displayedValues.proration.startDate || displayedValues.proration.endDate) && (
                        <div className="mt-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                          {formatProrationLabel(
                            displayedValues.proration,
                            formatStartDateThaiDayMonth
                          )}{' '}
                          (
                          {displayedValues.proration.fullSalary.toLocaleString('th-TH', {
                            minimumFractionDigits: Number.isInteger(
                              displayedValues.proration.fullSalary
                            )
                              ? 0
                              : 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          ÷ 30 × {displayedValues.proration.paidDays})
                        </div>
                      )}
                    {startsAfterCycleEnd && liveCalc?.prorationInfo && (
                      <div className="mt-1 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                        เริ่มงาน {formatStartDateThaiDayMonth(liveCalc.prorationInfo.startDate)} หลังวันสุดท้ายของรอบ (คิดเงินเดือน 0.00 บาท)
                      </div>
                    )}
                    {isMissingStartDate && (
                      <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 border border-amber-300/80 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                        ยังไม่ได้ใส่วันเริ่มงาน — ระบบคิดเต็มเดือน
                      </div>
                    )}
                    {isInvalidStartDate && (
                      <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 border border-amber-300/80 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                        รูปแบบวันเริ่มงานไม่ถูกต้อง — ระบบคิดเต็มเดือน
                      </div>
                    )}
                  </div>
                  <div
                    className={clsx(
                      'font-mono font-bold text-sm shrink-0',
                      isProrationConfirmBlocked
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-900 dark:text-white'
                    )}
                  >
                    {fmtMoney(displayedValues.salary)}
                  </div>
                </div>

                {/* OT 4 Types Breakdown (Read-only calculated) */}
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between font-bold text-slate-800 dark:text-slate-200">
                    <span>ค่าล่วงเวลา (OT อนุมัติแล้วในรอบนี้)</span>
                    <span className="font-mono text-indigo-600 dark:text-indigo-400">
                      รวม {fmtMoney(displayedValues.otTotal)} บาท
                    </span>
                  </div>

                  <div className="space-y-1.5 text-[11px] tabular-nums">
                    {/* แดง */}
                    <div className="flex items-center justify-between text-rose-700 dark:text-rose-300">
                      <span>
                        • OT วันหยุด ในเวลางาน (แดง): {displayedValues.otLines.holiday_in_hours.hours} ชม. ×{' '}
                        {fmtMoney(displayedValues.hourlyRate)} ×{' '}
                        {displayedValues.otLines.holiday_in_hours.multiplier}
                      </span>
                      <span className="font-mono font-bold">
                        {fmtMoney(displayedValues.otLines.holiday_in_hours.amount)}
                      </span>
                    </div>

                    {/* เขียว */}
                    <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-300">
                      <span>
                        • OT วันหยุด หลังเวลางาน (เขียว): {displayedValues.otLines.holiday_after_hours.hours} ชม. ×{' '}
                        {fmtMoney(displayedValues.hourlyRate)} ×{' '}
                        {displayedValues.otLines.holiday_after_hours.multiplier}
                      </span>
                      <span className="font-mono font-bold">
                        {fmtMoney(displayedValues.otLines.holiday_after_hours.amount)}
                      </span>
                    </div>

                    {/* ฟ้า */}
                    <div className="flex items-center justify-between text-sky-700 dark:text-sky-300">
                      <span>
                        • OT วันทำงานปกติ (ฟ้า): {displayedValues.otLines.workday.hours} ชม. ×{' '}
                        {fmtMoney(displayedValues.hourlyRate)} ×{' '}
                        {displayedValues.otLines.workday.multiplier}
                      </span>
                      <span className="font-mono font-bold">
                        {fmtMoney(displayedValues.otLines.workday.amount)}
                      </span>
                    </div>

                    {/* เทา */}
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>
                        • OT ไม่ระบุประเภท (เทา): {displayedValues.otLines.unspecified.hours} ชม. ×{' '}
                        {fmtMoney(displayedValues.hourlyRate)} ×{' '}
                        {displayedValues.otLines.unspecified.multiplier}
                      </span>
                      <span className="font-mono font-bold">
                        {fmtMoney(displayedValues.otLines.unspecified.amount)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Editable Earning PayItems */}
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    รายการเงินได้เพิ่มเติม (กรอกจำนวนเงิน และวันที่โอนถ้าจ่ายแยกวัน)
                  </div>
                  {effectivePayItems
                    .filter((it) => it.type === 'earning')
                    .map((item) => {
                      const confirmedItem = existingSlip?.items?.find((i) => i.id === item.id);
                      const confirmedVal = confirmedItem?.amount ?? 0;
                      const confirmedPaidDateLabel = formatPaidDateShort(confirmedItem?.paidDate);
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-1.5 border-b border-emerald-100/60 dark:border-emerald-900/30 last:border-b-0"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {item.name}
                            </span>
                            {item.nameEn && (
                              <span className="ml-1.5 text-[10px] text-slate-400">
                                ({item.nameEn})
                              </span>
                            )}
                          </div>
                          {isConfirmed ? (
                            <div className="flex items-center justify-end gap-2">
                              {confirmedPaidDateLabel && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  ({confirmedPaidDateLabel})
                                </span>
                              )}
                              <span className="font-mono font-bold text-slate-900 dark:text-white">
                                {fmtMoney(confirmedVal)}
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-2 flex-wrap sm:flex-nowrap">
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  วันที่โอน
                                </span>
                                <input
                                  type="date"
                                  disabled={readOnly}
                                  value={itemPaidDates[item.id] ?? ''}
                                  onChange={(e) =>
                                    setItemPaidDates((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.value,
                                    }))
                                  }
                                  title="วันที่โอน (เว้นว่างได้)"
                                  className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                                />
                              </div>
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                disabled={readOnly}
                                value={itemAmounts[item.id] ?? ''}
                                onChange={(e) =>
                                  setItemAmounts((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="0.00"
                                className="w-28 sm:w-32 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-slate-900 dark:text-white"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>

                {/* Total Earnings Footer */}
                <div className="pt-2 border-t border-emerald-200 dark:border-emerald-900/60 flex items-center justify-between font-extrabold text-emerald-800 dark:text-emerald-300 text-sm">
                  <span>รวมเงินได้ทั้งหมด (Total Earnings)</span>
                  <span className="font-mono">{fmtMoney(displayedValues.totalEarnings)} บาท</span>
                </div>
              </div>

              {/* RIGHT: DEDUCTIONS */}
              <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/20 dark:bg-rose-950/15 space-y-3 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-rose-200/70 dark:border-rose-900/50">
                    <span className="font-extrabold text-rose-800 dark:text-rose-300 text-sm">
                      รายการหัก (Deductions)
                    </span>
                    <span className="text-[11px] text-slate-500">คำนวณอัตโนมัติ + กรอกเพิ่มเติม</span>
                  </div>

                  {/* SSO Deduction (Read-only calculated from hr_private) */}
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/70">
                    <div>
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        ประกันสังคม (SSO)
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {privateData?.ssoStatus === 'not_enrolled'
                          ? 'สถานะ: ไม่เข้าประกันสังคม (0 บาท)'
                          : `คำนวณจาก min(salary × ${privateData?.ssoRatePercent ?? 5}% ÷ 100, ${privateData?.ssoCapAmount ?? 875})`}
                      </div>
                    </div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white text-sm">
                      {fmtMoney(displayedValues.ssoAmount)}
                    </div>
                  </div>

                  {/* Approved Advance in this Cycle (Read-only calculated) */}
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/70">
                    <div>
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        เบิกเงินล่วงหน้า (Advance อนุมัติแล้วในรอบนี้)
                      </div>
                      <div className="text-[10px] text-slate-400">
                        ดึงยอดที่อนุมัติแล้วในรอบ {cycleKey} อัตโนมัติ
                      </div>
                    </div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white text-sm">
                      {fmtMoney(displayedValues.advanceAmount)}
                    </div>
                  </div>

                  {/* Withholding Tax (Admin input) */}
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800/70">
                    <div>
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        ภาษีหัก ณ ที่จ่าย (Withholding Tax)
                      </div>
                      <div className="text-[10px] text-slate-400">แอดมินกรอกเอง</div>
                    </div>
                    {isConfirmed ? (
                      <span className="font-mono font-bold text-slate-900 dark:text-white text-sm">
                        {fmtMoney(displayedValues.withholdingTax)}
                      </span>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={withholdingTaxStr}
                        onChange={(e) => setWithholdingTaxStr(e.target.value)}
                        placeholder="0.00"
                        className="w-32 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-slate-900 dark:text-white"
                      />
                    )}
                  </div>

                  {/* Editable Deduction PayItems */}
                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                      รายการหักอื่นๆ (กรอกจำนวนเงิน)
                    </div>
                    {effectivePayItems
                      .filter((it) => it.type === 'deduction')
                      .map((item) => {
                        const confirmedVal =
                          existingSlip?.items?.find((i) => i.id === item.id)?.amount ?? 0;
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 py-1"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {item.name}
                              </span>
                              {item.nameEn && (
                                <span className="ml-1.5 text-[10px] text-slate-400">
                                  ({item.nameEn})
                                </span>
                              )}
                            </div>
                            {isConfirmed ? (
                              <span className="font-mono font-bold text-slate-900 dark:text-white">
                                {fmtMoney(confirmedVal)}
                              </span>
                            ) : (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={itemAmounts[item.id] ?? ''}
                                onChange={(e) =>
                                  setItemAmounts((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="0.00"
                                className="w-32 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-slate-900 dark:text-white"
                              />
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>

                {/* Total Deductions Footer */}
                <div className="pt-2 border-t border-rose-200 dark:border-rose-900/60 flex items-center justify-between font-extrabold text-rose-800 dark:text-rose-300 text-sm">
                  <span>รวมรายการหักทั้งหมด (Total Deductions)</span>
                  <span className="font-mono">{fmtMoney(displayedValues.totalDeductions)} บาท</span>
                </div>
              </div>
            </div>

            {/* Net Pay & YTD Totals Summary Banner */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
              {/* Net Pay Card */}
              <div className="lg:col-span-5 p-4 rounded-xl bg-indigo-600 text-white flex flex-col justify-between shadow-sm">
                <div className="text-xs font-semibold text-indigo-100">
                  เงินได้สุทธิ (Net Pay = รวมเงินได้ − รวมรายการหัก)
                </div>
                <div className="text-2xl sm:text-3xl font-black font-mono tracking-tight mt-1">
                  {fmtMoney(displayedValues.netPay)} <span className="text-sm font-bold">บาท</span>
                </div>
                <div className="text-[11px] text-indigo-200 mt-1">
                  {fmtMoney(displayedValues.totalEarnings)} − {fmtMoney(displayedValues.totalDeductions)} บาท
                </div>
              </div>

              {/* YTD Accumulated Totals Card */}
              <div className="lg:col-span-7 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    ยอดสะสมทั้งปี ค.ศ. {year} (ยอดยกมา + สลิปยืนยันก่อนหน้า + สลิปรอบนี้)
                  </span>
                  <span className="text-[10px] text-slate-400">
                    สลิปยืนยันก่อนหน้า {ytdTotals.previousConfirmedCount} งวด + งวดนี้
                  </span>
                </div>

                {!hasTaxCertDoc && (
                  <div className="mt-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>ยังไม่ได้กรอกยอดยกมา ยอดสะสมอาจไม่ครบ</span>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2.5 mt-2 tabular-nums">
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">เงินได้สะสมทั้งปี</div>
                    <div className="font-mono font-extrabold text-emerald-700 dark:text-emerald-400 text-xs sm:text-sm mt-0.5">
                      {fmtMoney(ytdTotals.ytdEarnings)}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">ภาษีหัก ณ ที่จ่ายสะสม</div>
                    <div className="font-mono font-extrabold text-rose-600 dark:text-rose-400 text-xs sm:text-sm mt-0.5">
                      {fmtMoney(ytdTotals.ytdTax)}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">ประกันสังคมสะสม</div>
                    <div className="font-mono font-extrabold text-amber-700 dark:text-amber-400 text-xs sm:text-sm mt-0.5">
                      {fmtMoney(ytdTotals.ytdSso)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Leave Days Box: รายการลา (วัน) */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  รายการลา (วัน)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  ข้อมูลแสดงในสลิปอย่างเดียว ไม่นำไปคำนวณเงิน (รองรับทศนิยม เช่น 0.5 เว้นว่างได้)
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    ลากิจ
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={isConfirmed || readOnly}
                    value={leavePersonalStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.startsWith('-')) return;
                      setLeavePersonalStr(val);
                    }}
                    placeholder="-"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-slate-900 dark:text-white disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    ลาป่วย
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={isConfirmed || readOnly}
                    value={leaveSickStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.startsWith('-')) return;
                      setLeaveSickStr(val);
                    }}
                    placeholder="-"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-slate-900 dark:text-white disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    ลาพักร้อน
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={isConfirmed || readOnly}
                    value={leaveVacationStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.startsWith('-')) return;
                      setLeaveVacationStr(val);
                    }}
                    placeholder="-"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-slate-900 dark:text-white disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    ลาอื่นๆ
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={isConfirmed || readOnly}
                    value={leaveOtherStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.startsWith('-')) return;
                      setLeaveOtherStr(val);
                    }}
                    placeholder="-"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-slate-900 dark:text-white disabled:opacity-60"
                  />
                </div>
              </div>
            </div>

            {/* Remark Field */}
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                หมายเหตุสลิปเงินเดือน (Remark)
              </label>
              <textarea
                rows={2}
                disabled={isConfirmed}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="ระบุหมายเหตุเพิ่มเติมในสลิป (ถ้ามี)..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>

            {/* Previous Unconfirm Info if any */}
            {existingSlip?.unconfirmReason && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
                <strong>ประวัติการยกเลิกยืนยันล่าสุด:</strong> เหตุผล "{existingSlip.unconfirmReason}" โดย{' '}
                {existingSlip.unconfirmedBy || '-'}
              </div>
            )}

            {/* Unconfirm Box when slip is confirmed */}
            {isConfirmed && showUnconfirmBox && (
              <div className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 space-y-2.5">
                <div className="font-bold text-rose-800 dark:text-rose-200">
                  ระบุเหตุผลที่ต้องการยกเลิกการยืนยันสลิป (จำเป็นต้องกรอก)
                </div>
                <input
                  type="text"
                  value={unconfirmReason}
                  onChange={(e) => setUnconfirmReason(e.target.value)}
                  placeholder="เช่น แก้ไขยอดค่าคอมมิชชั่น หรือปรับปรุงตัวเลขภาษี..."
                  className="w-full px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowUnconfirmBox(false);
                      setUnconfirmReason('');
                    }}
                    className="px-3 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/60"
                  >
                    ปิด
                  </button>
                  <button
                    type="button"
                    disabled={savingAction !== null || !unconfirmReason.trim()}
                    onClick={handleUnconfirm}
                    className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ยืนยันการปลดล็อกสลิป</span>
                  </button>
                </div>
              </div>
            )}

            {actionError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {/* Footer Action Buttons */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-slate-400">
                {isConfirmed && existingSlip?.confirmedAt
                  ? `ยืนยันเมื่อ ${format(new Date(existingSlip.confirmedAt), 'dd/MM/yyyy HH:mm')} โดย ${existingSlip.confirmedBy || '-'}`
                  : existingSlip?.updatedAt
                  ? `อัปเดตล่าสุดเมื่อ ${format(new Date(existingSlip.updatedAt), 'dd/MM/yyyy HH:mm')} โดย ${existingSlip.updatedBy || '-'}`
                  : 'ยังไม่ได้บันทึกสลิปงวดนี้'}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  ปิดหน้าต่าง
                </button>

                <button
                  type="button"
                  disabled={!isHrUnlocked || !existingSlip || loading || Boolean(loadError)}
                  onClick={() => existingSlip && onPreviewSlip(existingSlip, storedSlipYtdTotals)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  title={
                    existingSlip
                      ? existingSlip.status === 'draft'
                        ? 'ดูตัวอย่างสลิปฉบับร่าง (แสดงลายน้ำ ร่าง - ยังไม่ยืนยัน)'
                        : 'ดูตัวอย่างสลิปเงินเดือนหน้าตาจริง'
                      : 'กรุณากดบันทึกร่างหรือยืนยันสลิปก่อนดูตัวอย่างสลิป'
                  }
                >
                  <Eye className="w-3.5 h-3.5 text-indigo-500" />
                  <span>ดูตัวอย่างสลิป</span>
                </button>

                <button
                  type="button"
                  disabled={
                    !isHrUnlocked ||
                    !isConfirmed ||
                    !existingSlip ||
                    downloadingPdf ||
                    loading ||
                    Boolean(loadError)
                  }
                  onClick={() => existingSlip && onDownloadSlipPdf(existingSlip, storedSlipYtdTotals)}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  title={
                    isConfirmed
                      ? 'ดาวน์โหลดสลิปเงินเดือนเป็นไฟล์ PDF'
                      : existingSlip?.status === 'draft'
                      ? 'สลิปที่ยังเป็นร่างไม่สามารถดาวน์โหลด PDF ได้ กรุณายืนยันสลิปก่อน'
                      : 'ยังไม่ได้สร้างและยืนยันสลิป'
                  }
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{downloadingPdf ? 'กำลังสร้าง PDF...' : 'ดาวน์โหลด PDF'}</span>
                </button>

                {readOnly ? (
                  <span className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold border border-slate-200 dark:border-slate-700">
                    โหมดดูอย่างเดียว (ผู้บริหาร)
                  </span>
                ) : isConfirmed ? (
                  !showUnconfirmBox && (
                    <button
                      type="button"
                      disabled={Boolean(loadError) || loading}
                      onClick={() => setShowUnconfirmBox(true)}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 shadow-sm flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>ยกเลิกการยืนยัน (เพื่อแก้ไข)</span>
                    </button>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={
                        Boolean(loadError) ||
                        loading ||
                        !multipliersReady ||
                        savingAction !== null
                      }
                      onClick={() => handleSave('draft')}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-slate-800 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {savingAction === 'draft' ? 'กำลังบันทึกร่าง...' : 'บันทึกร่าง'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={
                        Boolean(loadError) ||
                        loading ||
                        !multipliersReady ||
                        !hasSalary ||
                        isProrationConfirmBlocked ||
                        savingAction !== null
                      }
                      onClick={() => handleSave('confirmed')}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-md flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                      title={
                        !hasSalary
                          ? 'ไม่สามารถยืนยันได้เนื่องจากพนักงานยังไม่มีเงินเดือนในข้อมูลลับ HR'
                          : isProrationConfirmBlocked
                            ? blockConfirmReason ||
                              'ไม่สามารถยืนยันได้เนื่องจากเงื่อนไขวันเริ่มงาน/วันลาออกของพนักงาน'
                            : 'ยืนยันสลิปเงินเดือน'
                      }
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>
                        {savingAction === 'confirmed' ? 'กำลังยืนยันสลิป...' : 'ยืนยันสลิป'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ===============================================================
// Sub-Modal 3: Admin Email & Password Verification Modal
// ===============================================================

function PayrollAdminUnlockModal({
  googleLoginEmail,
  onClose,
  onSuccess,
}: {
  googleLoginEmail?: string | null;
  onClose: () => void;
  onSuccess: (email: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleReverify = async () => {
    if (!googleLoginEmail) return;
    setGoogleSubmitting(true);
    setErrorMsg(null);
    try {
      const verifiedEmail = await reverifyGoogleSessionForUnlock(googleLoginEmail);
      onSuccess(verifiedEmail || googleLoginEmail);
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการยืนยันด้วย Google');
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErrorMsg('กรุณากรอกอีเมลและรหัสผ่านให้ครบถ้วน');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const fbUser = await signInHrAdminEmail(email.trim(), password);
      setPassword('');
      onSuccess(fbUser.email || email.trim());
    } catch (err: any) {
      console.error('Payroll Admin email verification failed:', err);
      setPassword('');
      const code = err?.code || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setErrorMsg('อีเมลหรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
      } else if (code === 'auth/too-many-requests') {
        setErrorMsg('มีการลองผิดหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่');
      } else {
        setErrorMsg('ไม่สามารถยืนยันตัวตนได้ กรุณาตรวจสอบอีเมลและรหัสผ่าน');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-amber-300 dark:border-amber-800 w-full max-w-md p-5 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-400">
              <KeyRound className="w-4 h-4" />
            </span>
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                ยืนยันตัวตนแอดมินเพื่อดูข้อมูลลับสลิปเงินเดือน
              </h4>
              <p className="text-[11px] text-slate-400">
                เข้าสู่ระบบด้วยอีเมลแอดมินที่ได้รับสิทธิ์ (ไม่จำรหัสผ่านในเครื่อง)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setPassword('');
              onClose();
            }}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {googleLoginEmail && (
          <div className="space-y-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={handleGoogleReverify}
              disabled={googleSubmitting || submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Unlock className="w-4 h-4" />
              <span>
                {googleSubmitting
                  ? 'กำลังยืนยันด้วย Google...'
                  : `ยืนยันด้วย Google (${maskEmailForDisplay(googleLoginEmail)})`}
              </span>
            </button>
            <div className="text-center text-[10px] text-slate-400 font-semibold">
              หรือ ยืนยันด้วยอีเมลแอดมิน + รหัสผ่าน (สำรอง)
            </div>
          </div>
        )}

        <form onSubmit={handleUnlock} className="space-y-3.5 text-xs" autoComplete="off">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              อีเมลแอดมิน HR
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ระบุอีเมลแอดมิน"
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              รหัสผ่าน
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="ระบุรหัสผ่าน"
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="text-[11px] text-slate-400 leading-relaxed">
            ระบบจะล็อกข้อมูลลับอัตโนมัติเมื่อไม่มีการใช้งานเกิน 1 ชั่วโมง หรือเมื่อกดปุ่ม "ล็อกข้อมูลลับ"
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setPassword('');
                onClose();
              }}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 shadow-md flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{submitting ? 'กำลังยืนยันตัวตน...' : 'ยืนยันตัวตน'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ===============================================================
// Sub-Modal 4: Full Bilingual Payslip Preview & PDF Download Modal
// ===============================================================

function PayslipPreviewModal({
  companyName,
  logoDataUrl,
  legalCompanyName,
  companyTaxId,
  companyAddress,
  signerName,
  signatureDataUrl,
  slip,
  employeeUsername,
  employeeCode,
  ytdTotals,
  isHrUnlocked,
  onClose,
}: {
  companyName: string;
  logoDataUrl?: string;
  legalCompanyName?: string;
  companyTaxId?: string;
  companyAddress?: string;
  signerName?: string;
  signatureDataUrl?: string;
  slip: PayrollSlip;
  employeeUsername?: string;
  employeeCode?: string;
  ytdTotals: PayslipYTDInfo;
  isHrUnlocked: boolean;
  onClose: () => void;
}) {
  const docRef = useRef<HTMLDivElement | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const isConfirmed = slip.status === 'confirmed';
  const fullName = slip.snapshot?.fullName || slip.employeeName || slip.employeeId;

  const handleDownloadPdf = async () => {
    if (!isHrUnlocked || !isConfirmed || downloading || !docRef.current) return;
    setDownloading(true);
    setPdfError(null);
    try {
      await downloadSinglePayslipPdf(docRef.current, fullName, slip.cycleKey);
    } catch (err) {
      console.error('Error downloading PDF from preview modal:', err);
      setPdfError(
        err instanceof Error && err.message === TOOL_LOAD_ERROR_MESSAGE
          ? TOOL_LOAD_ERROR_MESSAGE
          : 'ไม่สามารถสร้างไฟล์ PDF ได้ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150">
      <div className="bg-slate-100 dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-300 dark:border-slate-700 w-full max-w-[1190px] max-h-[95vh] flex flex-col overflow-hidden">
        {/* Top Control Bar */}
        <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
              ตัวอย่างสลิปเงินเดือน: {fullName} ({slip.cycleKey})
            </span>
            {isConfirmed ? (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                <span>ยืนยันแล้ว</span>
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800">
                ฉบับร่าง (แสดงลายน้ำ — ยังดาวน์โหลด PDF ไม่ได้)
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isHrUnlocked || !isConfirmed || downloading}
              onClick={handleDownloadPdf}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                isConfirmed
                  ? `ดาวน์โหลดไฟล์ สลิปเงินเดือน_${fullName}_${slip.cycleKey}.pdf`
                  : 'สลิปสถานะร่างยังไม่สามารถดาวน์โหลดเป็น PDF ได้ กรุณายืนยันสลิปก่อน'
              }
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloading ? 'กำลังสร้างไฟล์ PDF...' : 'ดาวน์โหลด PDF'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span>ปิด</span>
            </button>
          </div>
        </div>

        {pdfError && (
          <div className="mx-4 mt-3 p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{pdfError}</span>
          </div>
        )}

        {/* Payslip Document Canvas Area */}
        <div className="p-4 sm:p-6 overflow-auto flex-1 flex justify-center items-start bg-slate-200/70 dark:bg-slate-950/70">
          <div className="shadow-xl border border-slate-300 bg-white shrink-0">
            <PayslipDocument
              ref={docRef}
              companyName={companyName}
              logoDataUrl={logoDataUrl}
              legalCompanyName={legalCompanyName}
              companyTaxId={companyTaxId}
              companyAddress={companyAddress}
              signerName={signerName}
              signatureDataUrl={signatureDataUrl}
              slip={slip}
              employeeUsername={employeeUsername}
              employeeCode={employeeCode}
              ytdTotals={ytdTotals}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

// ===============================================================
// Sub-Tab 2: Payroll Cycle Summary Report (รายงานสรุปเงินเดือนรายรอบ)
// ===============================================================

const THAI_FULL_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

function getCycleThaiMonthYearText(cycleKey: string): string {
  const parts = (cycleKey || '').split('-').map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    return cycleKey;
  }
  const [yearAD, month] = parts;
  const monthIdx = Math.min(11, Math.max(0, month - 1));
  const yearBE = yearAD + 543;
  return `${THAI_FULL_MONTHS[monthIdx]} ${yearBE}`;
}

function getCycleThaiPeriodRangeText(cycleKey: string): string {
  const parts = (cycleKey || '').split('-').map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    return cycleKey;
  }
  const [targetYearAD, targetMonth] = parts;
  let prevYearAD = targetYearAD;
  let prevMonth = targetMonth - 1;
  if (prevMonth === 0) {
    prevMonth = 12;
    prevYearAD = targetYearAD - 1;
  }

  const prevMonthName = THAI_FULL_MONTHS[Math.min(11, Math.max(0, prevMonth - 1))];
  const targetMonthName = THAI_FULL_MONTHS[Math.min(11, Math.max(0, targetMonth - 1))];
  const prevYearBE = prevYearAD + 543;
  const targetYearBE = targetYearAD + 543;

  return `26 ${prevMonthName} ${prevYearBE} - 25 ${targetMonthName} ${targetYearBE}`;
}

function formatReportMoney(val: number): string {
  const num = Number(val);
  const safe = Number.isFinite(num) ? num : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

interface SummaryReportRow {
  seq: number;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  salary: number;
  otRegular: number; // เขียว + ฟ้า + ไม่ระบุ
  otHolidayRed: number; // แดง
  otTotalInSlip: number;
  earningAmounts: Record<string, number>;
  totalEarnings: number;
  ssoAmount: number;
  deductionAmounts: Record<string, number>;
  withholdingTax: number;
  advanceAmount: number;
  netPay: number;
  accountNumber: string;
  bankName: string;
  validationErrors: string[];
  isValid: boolean;
}

function PayrollCycleSummaryReportSection({
  selectedCycleKey,
  onChangeCycleKey,
  availableCycles,
  settings,
  profiles,
  visibleEmployees,
  isHrUnlocked,
  reloadTrigger,
}: {
  selectedCycleKey: string;
  onChangeCycleKey: (cycleKey: string) => void;
  availableCycles: Array<{ cycleKey: string; cycleLabel: string; periodLabel: string }>;
  settings: PayrollSettingsDoc;
  profiles: Record<string, HRProfile>;
  visibleEmployees: Array<{ uid: string; name: string; username?: string }>;
  isHrUnlocked: boolean;
  reloadTrigger: number;
}) {
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [localReloadCount, setLocalReloadCount] = useState<number>(0);
  const [cycleSlips, setCycleSlips] = useState<PayrollSlip[]>([]);
  const [showDownloadWarningModal, setShowDownloadWarningModal] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // ดึง payroll_slips ด้วย where('cycleKey', '==', selectedCycleKey) ครั้งเดียว ห้ามดึงทั้ง collection
  // และต้องยืนยันตัวตนด้วยอีเมลแอดมินแล้วเท่านั้น (isHrUnlocked === true)
  useEffect(() => {
    if (!isHrUnlocked) {
      setCycleSlips([]);
      setLoadError(null);
      setLoading(false);
      return;
    }

    let isCancelled = false;

    async function loadCycleSlipsOnce() {
      setLoading(true);
      setLoadError(null);
      try {
        const q = query(
          collection(db, 'payroll_slips'),
          where('cycleKey', '==', selectedCycleKey)
        );
        const snap = await getDocs(q);
        if (isCancelled) return;

        const list: PayrollSlip[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data() as PayrollSlip;
          list.push({
            ...data,
            id: docSnap.id,
          });
        });

        setCycleSlips(list);
      } catch (err: any) {
        console.error(`Error fetching payroll_slips for cycle ${selectedCycleKey}:`, err);
        if (!isCancelled) {
          setLoadError('ไม่สามารถดึงข้อมูลสลิปเงินเดือนของรอบที่เลือกได้ กรุณากดโหลดใหม่');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadCycleSlipsOnce();
    return () => {
      isCancelled = true;
    };
  }, [isHrUnlocked, selectedCycleKey, reloadTrigger, localReloadCount]);

  // นับเฉพาะสลิปที่มี status === 'confirmed'
  const confirmedSlips = useMemo(() => {
    return cycleSlips
      .filter((s) => s.status === 'confirmed')
      .sort((a, b) => {
        const nameA = (a.snapshot?.fullName || a.employeeName || a.employeeId || '').trim();
        const nameB = (b.snapshot?.fullName || b.employeeName || b.employeeId || '').trim();
        return nameA.localeCompare(nameB, 'th');
      });
  }, [cycleSlips]);

  // ตรวจสอบรายชื่อพนักงานที่ยังไม่มีสลิปยืนยันในรอบนั้น (เทียบกับรายชื่อใน hr_profiles และพนักงานปัจจุบัน)
  const missingEmployeesList = useMemo(() => {
    const confirmedEmpIds = new Set(confirmedSlips.map((s) => s.employeeId));
    const draftEmpIds = new Set(
      cycleSlips.filter((s) => s.status === 'draft').map((s) => s.employeeId)
    );

    const activeEmpMap = new Map<string, string>();

    // 1. จาก hr_profiles ที่ไม่ได้ทำเครื่องหมาย notEmployee
    Object.entries(profiles).forEach(([empId, prof]) => {
      if (prof && !prof.notEmployee) {
        const displayName = (prof.fullName || prof.nickname || empId).trim();
        if (displayName) {
          activeEmpMap.set(empId, displayName);
        }
      }
    });

    // 2. จากรายชื่อพนักงานในระบบที่ไม่ได้ถูกปฏิเสธและไม่ได้เป็น notEmployee
    visibleEmployees.forEach((emp) => {
      if (!profiles[emp.uid]?.notEmployee) {
        const p = profiles[emp.uid];
        const displayName = (p?.fullName || emp.name || emp.username || emp.uid).trim();
        activeEmpMap.set(emp.uid, displayName);
      }
    });

    const cycleParts = (selectedCycleKey || '').split('-').map(Number);
    const cycleStartDate =
      cycleParts.length === 2 && !cycleParts.some(isNaN)
        ? getOTCycleInfo(cycleParts[0], cycleParts[1]).startDate
        : '';

    const missing: Array<{ employeeId: string; name: string; isDraft: boolean }> = [];
    activeEmpMap.forEach((name, empId) => {
      if (confirmedEmpIds.has(empId)) return;
      const isDraft = draftEmpIds.has(empId);
      if (!isDraft && cycleStartDate && isResignedBefore(profiles[empId], cycleStartDate)) {
        return;
      }
      missing.push({
        employeeId: empId,
        name,
        isDraft,
      });
    });

    return missing.sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [confirmedSlips, cycleSlips, profiles, visibleEmployees, selectedCycleKey]);

  // สร้างคอลัมน์รายการเงินได้ (earning) และรายการหัก (deduction) เรียงตามลำดับในตั้งค่า
  // รายการที่ปิดใช้งานแล้วแต่ยังมีในสลิปของรอบนั้น ต้องยังแสดงคอลัมน์
  const { earningColumns, deductionColumns } = useMemo(() => {
    const usedInCycleIds = new Set<string>();
    const cycleItemMetaMap = new Map<string, { id: string; name: string; type: PayrollItemType }>();

    confirmedSlips.forEach((slip) => {
      (slip.items || []).forEach((it) => {
        if (!it || !it.id) return;
        // หากมีอยู่ในสลิปของรอบนั้น
        usedInCycleIds.add(it.id);
        if (!cycleItemMetaMap.has(it.id)) {
          cycleItemMetaMap.set(it.id, {
            id: it.id,
            name: it.name || it.id,
            type: it.type === 'deduction' ? 'deduction' : 'earning',
          });
        }
      });
    });

    const earnCols: Array<{ id: string; name: string }> = [];
    const deductCols: Array<{ id: string; name: string }> = [];
    const seenIds = new Set<string>();

    // 1. เรียงตามลำดับใน settings.payItems
    (settings.payItems || []).forEach((def) => {
      if (def.enabled || usedInCycleIds.has(def.id)) {
        seenIds.add(def.id);
        if (def.type === 'earning') {
          earnCols.push({ id: def.id, name: def.name });
        } else {
          deductCols.push({ id: def.id, name: def.name });
        }
      }
    });

    // 2. กรณีมีรายการที่อยู่ในสลิปของรอบนั้นแต่ไม่อยู่ใน settings.payItems แล้ว
    cycleItemMetaMap.forEach((meta) => {
      if (!seenIds.has(meta.id)) {
        seenIds.add(meta.id);
        if (meta.type === 'earning') {
          earnCols.push({ id: meta.id, name: meta.name });
        } else {
          deductCols.push({ id: meta.id, name: meta.name });
        }
      }
    });

    return {
      earningColumns: earnCols,
      deductionColumns: deductCols,
    };
  }, [settings.payItems, confirmedSlips]);

  // สร้างข้อมูลแต่ละแถวจากตัวเลขที่บันทึกไว้ในสลิปเท่านั้น (ห้ามคำนวณใหม่) + ตรวจความถูกต้อง 3 ข้อ
  const reportRows = useMemo<SummaryReportRow[]>(() => {
    return confirmedSlips.map((slip, idx) => {
      const hrProf = profiles[slip.employeeId] as (HRProfile & { employeeCode?: string }) | undefined;
      // รหัสพนักงาน: ถ้าใน hr_profiles มีช่องรหัสพนักงานให้ใช้ ถ้าไม่มีให้เว้นว่าง
      const employeeCode =
        hrProf && typeof hrProf.employeeCode === 'string' && hrProf.employeeCode.trim()
          ? hrProf.employeeCode.trim()
          : '';

      // ชื่อ ธนาคาร เลขบัญชี ใช้ snapshot ในสลิป
      const fullName = (
        slip.snapshot?.fullName ||
        slip.employeeName ||
        hrProf?.fullName ||
        slip.employeeId ||
        ''
      ).trim();
      const accountNumber = (slip.snapshot?.accountNumber ?? slip.accountNumber ?? '').trim();
      const bankName = (slip.snapshot?.bankName ?? slip.bankName ?? '').trim();

      const salary = round2(Number(slip.salary) || 0);

      // ค่าล่วงเวลา OT = ยอด OT ใน otLines ประเภทเขียว + ฟ้า + ไม่ระบุ
      const amtGreen = Number(slip.otLines?.holiday_after_hours?.amount) || 0;
      const amtBlue = Number(slip.otLines?.workday?.amount) || 0;
      const amtUnspecified = Number(slip.otLines?.unspecified?.amount) || 0;
      const otRegular = round2(amtGreen + amtBlue + amtUnspecified);

      // เงินได้อื่นๆ ทำงานวันหยุด = ยอด OT ใน otLines ประเภทแดง
      const otHolidayRed = round2(Number(slip.otLines?.holiday_in_hours?.amount) || 0);

      const otTotalInSlip = round2(Number(slip.otTotal) || 0);

      // รายการเงินได้แต่ละคอลัมน์ (รายการที่คนนั้นไม่มี = 0)
      const earningAmounts: Record<string, number> = {};
      earningColumns.forEach((col) => {
        earningAmounts[col.id] = 0;
      });
      // รายการหักแต่ละคอลัมน์ (รายการที่คนนั้นไม่มี = 0)
      const deductionAmounts: Record<string, number> = {};
      deductionColumns.forEach((col) => {
        deductionAmounts[col.id] = 0;
      });

      (slip.items || []).forEach((it) => {
        if (!it || !it.id) return;
        const amt = round2(Number(it.amount) || 0);
        if (it.type === 'earning') {
          earningAmounts[it.id] = round2((earningAmounts[it.id] || 0) + amt);
        } else if (it.type === 'deduction') {
          deductionAmounts[it.id] = round2((deductionAmounts[it.id] || 0) + amt);
        }
      });

      const totalEarnings = round2(Number(slip.totalEarnings) || 0);
      const ssoAmount = round2(Number(slip.ssoAmount) || 0);
      const withholdingTax = round2(Number(slip.withholdingTax) || 0);
      const advanceAmount = round2(Number(slip.advanceAmount) || 0);
      const netPay = round2(Number(slip.netPay) || 0);

      // ตรวจความถูกต้อง 3 ข้อ (ยอมให้ต่างกันไม่เกิน 0.01)
      const validationErrors: string[] = [];

      // ข้อ 4.1: ช่อง OT + ช่องทำงานวันหยุด ต้องเท่ากับ otTotal ในสลิป
      const sumOtCols = round2(otRegular + otHolidayRed);
      if (Math.abs(sumOtCols - otTotalInSlip) > 0.01) {
        validationErrors.push(
          `ค่าล่วงเวลา OT + ทำงานวันหยุด (${formatReportMoney(sumOtCols)}) ไม่ตรงกับ otTotal ในสลิป (${formatReportMoney(otTotalInSlip)})`
        );
      }

      // ข้อ 4.2: เงินเดือน + OT + ทำงานวันหยุด + รายการเงินได้ทั้งหมด ต้องเท่ากับ totalEarnings
      const sumAllEarningItems = round2(
        earningColumns.reduce((acc, col) => acc + (earningAmounts[col.id] || 0), 0)
      );
      const expectedTotalEarnings = round2(salary + otRegular + otHolidayRed + sumAllEarningItems);
      if (Math.abs(expectedTotalEarnings - totalEarnings) > 0.01) {
        validationErrors.push(
          `เงินเดือน + OT + ทำงานวันหยุด + รายการเงินได้ (${formatReportMoney(expectedTotalEarnings)}) ไม่ตรงกับ รวมเงินได้ ยื่น ภงด.1 (${formatReportMoney(totalEarnings)})`
        );
      }

      // ข้อ 4.3: รวมเงินได้ − (ประกันสังคม + รายการหักทั้งหมด + หัก ณ ที่จ่าย + เบิกล่วงหน้า) ต้องเท่ากับ netPay
      const sumAllDeductionItems = round2(
        deductionColumns.reduce((acc, col) => acc + (deductionAmounts[col.id] || 0), 0)
      );
      const expectedDeductions = round2(
        ssoAmount + sumAllDeductionItems + withholdingTax + advanceAmount
      );
      const expectedNetPay = round2(totalEarnings - expectedDeductions);
      if (Math.abs(expectedNetPay - netPay) > 0.01) {
        validationErrors.push(
          `รวมเงินได้ − (ประกันสังคม + รายการหัก + หัก ณ ที่จ่าย + เบิกล่วงหน้า) (${formatReportMoney(expectedNetPay)}) ไม่ตรงกับ ยอดจ่ายพนักงาน (${formatReportMoney(netPay)})`
        );
      }

      return {
        seq: idx + 1,
        employeeId: slip.employeeId,
        employeeCode,
        fullName,
        salary,
        otRegular,
        otHolidayRed,
        otTotalInSlip,
        earningAmounts,
        totalEarnings,
        ssoAmount,
        deductionAmounts,
        withholdingTax,
        advanceAmount,
        netPay,
        accountNumber,
        bankName,
        validationErrors,
        isValid: validationErrors.length === 0,
      };
    });
  }, [confirmedSlips, profiles, earningColumns, deductionColumns]);

  // คำนวณแถวสุดท้าย "รวม" รวมทุกคอลัมน์ตัวเลข
  const totalsRow = useMemo(() => {
    let salary = 0;
    let otRegular = 0;
    let otHolidayRed = 0;
    const earningTotals: Record<string, number> = {};
    earningColumns.forEach((c) => {
      earningTotals[c.id] = 0;
    });
    let totalEarnings = 0;
    let ssoAmount = 0;
    const deductionTotals: Record<string, number> = {};
    deductionColumns.forEach((c) => {
      deductionTotals[c.id] = 0;
    });
    let withholdingTax = 0;
    let advanceAmount = 0;
    let netPay = 0;

    reportRows.forEach((r) => {
      salary = round2(salary + r.salary);
      otRegular = round2(otRegular + r.otRegular);
      otHolidayRed = round2(otHolidayRed + r.otHolidayRed);
      earningColumns.forEach((c) => {
        earningTotals[c.id] = round2(earningTotals[c.id] + (r.earningAmounts[c.id] || 0));
      });
      totalEarnings = round2(totalEarnings + r.totalEarnings);
      ssoAmount = round2(ssoAmount + r.ssoAmount);
      deductionColumns.forEach((c) => {
        deductionTotals[c.id] = round2(deductionTotals[c.id] + (r.deductionAmounts[c.id] || 0));
      });
      withholdingTax = round2(withholdingTax + r.withholdingTax);
      advanceAmount = round2(advanceAmount + r.advanceAmount);
      netPay = round2(netPay + r.netPay);
    });

    return {
      salary,
      otRegular,
      otHolidayRed,
      earningTotals,
      totalEarnings,
      ssoAmount,
      deductionTotals,
      withholdingTax,
      advanceAmount,
      netPay,
    };
  }, [reportRows, earningColumns, deductionColumns]);

  const invalidRows = useMemo(() => reportRows.filter((r) => !r.isValid), [reportRows]);

  // สร้างและดาวน์โหลดไฟล์ Excel (.xlsx จริง ด้วย ExcelJS พร้อมจัดรูปแบบสวยงาม)
  const executeExportExcel = async () => {
    setExportError(null);
    let ExcelJSMod: typeof ExcelJS;
    try {
      ExcelJSMod = await loadExcelJS();
    } catch {
      setShowDownloadWarningModal(false);
      setExportError(TOOL_LOAD_ERROR_MESSAGE);
      return;
    }

    try {
    const companyName = (settings.companyName || 'Thunder Cloud').trim();
    const monthYearThai = getCycleThaiMonthYearText(selectedCycleKey);
    const periodRangeThai = getCycleThaiPeriodRangeText(selectedCycleKey);

    const headers: string[] = [
      'ลำดับที่',
      'รหัสพนักงาน',
      'ชื่อ-สกุล',
      'เงินเดือน/ค่าจ้าง',
      'ค่าล่วงเวลา OT',
      'เงินได้อื่นๆ ทำงานวันหยุด',
      ...earningColumns.map((c) => c.name),
      'รวมเงินได้ ยื่น ภงด.1',
      'ประกันสังคม',
      ...deductionColumns.map((c) => c.name),
      'หัก ณ ที่จ่าย',
      'เงินเบิกล่วงหน้า',
      'ยอดจ่ายพนักงาน',
      'เลขบัญชี',
      'ธนาคาร',
    ];

    const totalCols = headers.length;
    // ตำแหน่งคอลัมน์แบบ 1-based ของ ExcelJS
    const totalEarningsColNum = 7 + earningColumns.length; // คอลัมน์ "รวมเงินได้ ยื่น ภงด.1"
    const netPayColNum = totalCols - 2; // คอลัมน์ "ยอดจ่ายพนักงาน"
    const accountColNum = totalCols - 1; // คอลัมน์ "เลขบัญชี"
    const bankColNum = totalCols; // คอลัมน์ "ธนาคาร"
    const numericStartColNum = 4; // คอลัมน์ "เงินเดือน/ค่าจ้าง"
    const numericEndColNum = netPayColNum; // ถึงคอลัมน์ "ยอดจ่ายพนักงาน"

    const workbook = new ExcelJSMod.Workbook();
    const ws = workbook.addWorksheet('สรุปเงินเดือน', {
      views: [{ state: 'frozen', xSplit: 3, ySplit: 6 }],
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: {
          left: 0.25,
          right: 0.25,
          top: 0.5,
          bottom: 0.5,
          header: 0.3,
          footer: 0.3,
        },
      },
    });

    // ตั้งความกว้างคอลัมน์: ลำดับที่ 8, รหัสพนักงาน 12, ชื่อ-สกุล 30, ตัวเลขเงิน 15, เลขบัญชี 18, ธนาคาร 18
    ws.columns = headers.map((_, idx) => {
      const colNum = idx + 1;
      if (colNum === 1) return { width: 8 };
      if (colNum === 2) return { width: 12 };
      if (colNum === 3) return { width: 30 };
      if (colNum === accountColNum) return { width: 18 };
      if (colNum === bankColNum) return { width: 18 };
      return { width: 15 };
    });

    // แถว 1: หัวรายงาน
    const row1 = ws.getRow(1);
    row1.getCell(1).value = `รายงานเงินเดือนรวมเงินได้/ค่าจ้างรายพนักงาน รอบเดือน ${monthYearThai}`;
    ws.mergeCells(1, 1, 1, totalCols);
    row1.height = 30;
    row1.getCell(1).font = { name: 'Tahoma', size: 16, bold: true };
    row1.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

    // แถว 2: เว้นว่าง
    ws.getRow(2).values = [];

    // แถว 3: ชื่อบริษัท | companyName (รวมเซลล์ B ถึง E)
    const row3 = ws.getRow(3);
    row3.getCell(1).value = 'ชื่อบริษัท';
    row3.getCell(2).value = companyName;
    ws.mergeCells(3, 2, 3, 5);
    row3.getCell(1).font = { name: 'Tahoma', size: 12, bold: true };
    row3.getCell(2).font = { name: 'Tahoma', size: 12, bold: true };
    row3.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };
    row3.getCell(2).alignment = { vertical: 'middle', horizontal: 'left' };

    // แถว 4: ช่วงเวลา : | 26 <เดือน> <ปี พ.ศ.> - 25 <เดือน> <ปี พ.ศ.> (รวมเซลล์ B ถึง E)
    const row4 = ws.getRow(4);
    row4.getCell(1).value = 'ช่วงเวลา :';
    row4.getCell(2).value = periodRangeThai;
    ws.mergeCells(4, 2, 4, 5);
    row4.getCell(1).font = { name: 'Tahoma', size: 12, bold: true };
    row4.getCell(2).font = { name: 'Tahoma', size: 12, bold: true };
    row4.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };
    row4.getCell(2).alignment = { vertical: 'middle', horizontal: 'left' };

    // แถว 5: เว้นว่าง
    ws.getRow(5).values = [];

    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      right: { style: 'thin', color: { argb: 'FFBFBFBF' } },
    };

    const moneyNumFmt = '#,##0.00;-#,##0.00;"-"';

    // แถว 6: หัวตาราง (พื้นสีฟ้า #23AEE7 ตัวอักษรขาว ตัวหนา ขนาด 11 จัดกลาง ตัดคำ สูง 36 เส้นขอบบางทุกช่อง)
    const headerRow = ws.getRow(6);
    headerRow.height = 36;
    headers.forEach((hText, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = hText;
      cell.font = {
        name: 'Tahoma',
        size: 11,
        bold: true,
        color: { argb: 'FFFFFFFF' },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF23AEE7' },
      };
      cell.alignment = {
        horizontal: 'center',
        vertical: 'middle',
        wrapText: true,
      };
      cell.border = thinBorder;
    });

    // แถว 7 เป็นต้นไป: แถวข้อมูลพนักงาน
    reportRows.forEach((r, rowIdx) => {
      const excelRowNum = 7 + rowIdx;
      const row = ws.getRow(excelRowNum);

      const rowValues: Array<string | number> = [
        r.seq,
        String(r.employeeCode ?? ''),
        r.fullName,
        round2(r.salary),
        round2(r.otRegular),
        round2(r.otHolidayRed),
        ...earningColumns.map((c) => round2(r.earningAmounts[c.id] || 0)),
        round2(r.totalEarnings),
        round2(r.ssoAmount),
        ...deductionColumns.map((c) => round2(r.deductionAmounts[c.id] || 0)),
        round2(r.withholdingTax),
        round2(r.advanceAmount),
        round2(r.netPay),
        String(r.accountNumber ?? ''), // เลขบัญชีเก็บเป็นข้อความเต็ม
        String(r.bankName ?? ''),
      ];

      rowValues.forEach((val, colIdx) => {
        const colNum = colIdx + 1;
        const cell = row.getCell(colNum);
        cell.value = val;
        cell.border = thinBorder;

        const isHighlightSummaryCol =
          colNum === totalEarningsColNum || colNum === netPayColNum;

        cell.font = {
          name: 'Tahoma',
          size: 11,
          bold: isHighlightSummaryCol,
        };

        // สีพื้นหลัง:
        // - ถ้าแถวนั้นตรวจยอดไม่ผ่าน: พื้นสีแดงอ่อน #FDE2E2 ทั้งแถว
        // - ถ้าเป็นคอลัมน์ "รวมเงินได้ ยื่น ภงด.1" หรือ "ยอดจ่ายพนักงาน": พื้นสีเหลืองอ่อน #FFF4CC
        // - แถวปกติสลับสีพื้นแถวเว้นแถวเป็น #F2F9FD
        if (!r.isValid) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFDE2E2' },
          };
        } else if (isHighlightSummaryCol) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFFF4CC' },
          };
        } else if (rowIdx % 2 === 1) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF2F9FD' },
          };
        }

        // การจัดตำแหน่งและรูปแบบตัวเลข/ข้อความ
        if (colNum === 1) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (colNum === 2) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
          cell.numFmt = '@';
        } else if (colNum === 3 || colNum === bankColNum) {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
          cell.numFmt = '@';
        } else if (colNum === accountColNum) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
          cell.numFmt = '@';
        } else if (colNum >= numericStartColNum && colNum <= numericEndColNum) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = moneyNumFmt;
        }
      });
    });

    // แถวรวมท้ายตาราง
    const totalExcelRowNum = 7 + reportRows.length;
    const totalRow = ws.getRow(totalExcelRowNum);

    const totalRowValues: Array<string | number> = [
      'รวม',
      '',
      '',
      round2(totalsRow.salary),
      round2(totalsRow.otRegular),
      round2(totalsRow.otHolidayRed),
      ...earningColumns.map((c) => round2(totalsRow.earningTotals[c.id] || 0)),
      round2(totalsRow.totalEarnings),
      round2(totalsRow.ssoAmount),
      ...deductionColumns.map((c) => round2(totalsRow.deductionTotals[c.id] || 0)),
      round2(totalsRow.withholdingTax),
      round2(totalsRow.advanceAmount),
      round2(totalsRow.netPay),
      '',
      '',
    ];

    totalRowValues.forEach((val, colIdx) => {
      const colNum = colIdx + 1;
      const cell = totalRow.getCell(colNum);
      cell.value = val;
      cell.font = {
        name: 'Tahoma',
        size: 11,
        bold: true,
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE7E6E6' },
      };
      cell.border = {
        top: { style: 'double', color: { argb: 'FF595959' } },
        left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        right: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      };

      if (colNum >= 1 && colNum <= 3) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else if (colNum >= numericStartColNum && colNum <= numericEndColNum) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = moneyNumFmt;
      } else {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      }
    });

    // รวมเซลล์คำว่า "รวม" ตั้งแต่ลำดับที่ถึงชื่อ-สกุล (คอลัมน์ 1 ถึง 3)
    ws.mergeCells(totalExcelRowNum, 1, totalExcelRowNum, 3);

    // สร้าง Buffer และดาวน์โหลดเป็น Blob ชื่อไฟล์เหมือนเดิม
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const safeCompany = companyName.replace(/[\\/:*?"<>|]/g, '_');
    const fileName = `รายงานเงินเดือน_${safeCompany}_${selectedCycleKey}.xlsx`;
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setShowDownloadWarningModal(false);
    } catch (err) {
      console.error('Error exporting cycle summary Excel:', err);
      setShowDownloadWarningModal(false);
      setExportError(TOOL_LOAD_ERROR_MESSAGE);
    }
  };

  const handleClickDownloadExcel = () => {
    if (reportRows.length === 0) return;
    if (invalidRows.length > 0) {
      setShowDownloadWarningModal(true);
      return;
    }
    void executeExportExcel();
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden space-y-4 p-4 sm:p-5">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              รายงานเงินเดือนรวมเงินได้/ค่าจ้างรายพนักงาน รอบเดือน{' '}
              {getCycleThaiMonthYearText(selectedCycleKey)}
            </span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            บริษัท: <strong>{settings.companyName || 'Thunder Cloud'}</strong> • ช่วงเวลา:{' '}
            <strong>{getCycleThaiPeriodRangeText(selectedCycleKey)}</strong> (แสดงเฉพาะสลิปที่ยืนยันแล้ว)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedCycleKey}
            onChange={(e) => onChangeCycleKey(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white cursor-pointer"
          >
            {availableCycles.map((c) => (
              <option key={c.cycleKey} value={c.cycleKey}>
                {c.cycleLabel} ({c.periodLabel})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={loading}
            onClick={() => setLocalReloadCount((c) => c + 1)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
            <span>รีเฟรช</span>
          </button>

          <button
            type="button"
            disabled={loading || Boolean(loadError) || reportRows.length === 0}
            onClick={handleClickDownloadExcel}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5" />
            <span>ดาวน์โหลด Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {exportError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{exportError}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportError(null)}
            className="p-1 rounded-lg hover:bg-rose-200/50 dark:hover:bg-rose-900/50 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Yellow Warning Box: Missing Employees without Confirmed Slip */}
      {!loading && !loadError && missingEmployeesList.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-1.5">
          <div className="font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              แจ้งเตือน: มีพนักงานที่ยังไม่มีสลิปยืนยัน (confirmed) ในรอบนี้ จำนวน{' '}
              {missingEmployeesList.length} คน (ยังไม่รวมในตารางสรุปด้านล่าง)
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 pl-6">
            {missingEmployeesList.map((m) => (
              <span
                key={m.employeeId}
                className="px-2.5 py-0.5 rounded-lg bg-amber-100/90 dark:bg-amber-900/70 border border-amber-300 dark:border-amber-700 font-semibold text-[11px]"
              >
                {m.name} {m.isDraft ? '(สถานะร่าง)' : '(ยังไม่ได้สร้างสลิป)'}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Red Validation Alert Box if any row has mismatched totals */}
      {!loading && !loadError && invalidRows.length > 0 && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs space-y-1.5">
          <div className="font-bold flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>
              พบข้อมูลยอดเงินในสลิปไม่ตรงตามสูตรตรวจสอบ จำนวน {invalidRows.length} แถว (แถวที่ไฮไลต์สีแดง):
            </span>
          </div>
          <ul className="list-disc pl-8 space-y-1 text-[11px] font-semibold">
            {invalidRows.map((r) => (
              <li key={r.employeeId}>
                <strong>{r.fullName}:</strong> {r.validationErrors.join(' | ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Main Report Content */}
      {loading ? (
        <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
          กำลังโหลดรายงานสรุปเงินเดือนประจำรอบ...
        </div>
      ) : loadError ? (
        <div className="p-10 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
          <div className="text-sm font-bold text-rose-700 dark:text-rose-400">{loadError}</div>
          <button
            type="button"
            onClick={() => setLocalReloadCount((c) => c + 1)}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>โหลดใหม่</span>
          </button>
        </div>
      ) : reportRows.length === 0 ? (
        <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
          ยังไม่มีสลิปเงินเดือนที่ยืนยันแล้ว (confirmed) ในรอบ {selectedCycleKey}
        </div>
      ) : (
        <ScrollableTableContainer className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold border-b border-slate-200 dark:border-slate-700 leading-tight">
                <th className="px-1.5 py-2.5 text-center border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  ลำดับ
                </th>
                <th className="px-2 py-2.5 text-left border-r border-slate-200 dark:border-slate-700">
                  รหัสพนักงาน
                </th>
                <th className="sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 px-2 py-2.5 text-left border-r border-slate-200 dark:border-slate-700 min-w-[130px] max-w-[170px] group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                  ชื่อ-สกุล
                </th>
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700">
                  เงินเดือน/ค่าจ้าง
                </th>
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700">
                  ค่าล่วงเวลา OT
                </th>
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700">
                  เงินได้อื่นๆ ทำงานวันหยุด
                </th>
                {earningColumns.map((col) => (
                  <th
                    key={col.id}
                    className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700 text-emerald-800 dark:text-emerald-300"
                  >
                    {col.name}
                  </th>
                ))}
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200">
                  รวมเงินได้ ยื่น ภงด.1
                </th>
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700">
                  ประกันสังคม
                </th>
                {deductionColumns.map((col) => (
                  <th
                    key={col.id}
                    className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700 text-rose-800 dark:text-rose-300"
                  >
                    {col.name}
                  </th>
                ))}
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700">
                  หัก ณ ที่จ่าย
                </th>
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700">
                  เงินเบิกล่วงหน้า
                </th>
                <th className="px-2 py-2.5 text-right border-r border-slate-200 dark:border-slate-700 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200">
                  ยอดจ่ายพนักงาน
                </th>
                <th className="px-2 py-2.5 text-left border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  เลขบัญชี
                </th>
                <th className="px-2 py-2.5 text-left whitespace-nowrap">ธนาคาร</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {reportRows.map((row) => (
                <tr
                  key={row.employeeId}
                  className={clsx(
                    'transition group',
                    !row.isValid
                      ? 'bg-rose-100/90 dark:bg-rose-950/60 text-rose-950 dark:text-rose-100 hover:bg-rose-200/70'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  )}
                >
                  <td className="px-1.5 py-2 text-center font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {row.seq}
                  </td>
                  <td className="px-2 py-2 text-left font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {row.employeeCode}
                  </td>
                  <td
                    className={clsx(
                      'sticky left-0 z-10 px-2 py-2 text-left font-bold border-r border-slate-100 dark:border-slate-800 min-w-[130px] max-w-[170px] transition-colors group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]',
                      !row.isValid
                        ? 'bg-rose-100 dark:bg-rose-950 group-hover:bg-rose-200 dark:group-hover:bg-rose-900'
                        : 'bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800'
                    )}
                  >
                    <div className="truncate" title={row.fullName}>
                      {row.fullName}
                    </div>
                    {!row.isValid && (
                      <div className="mt-1 text-[10px] font-semibold text-rose-700 dark:text-rose-300 whitespace-normal max-w-xs">
                        {row.validationErrors.map((errText, i) => (
                          <div key={i}>• {errText}</div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {formatReportMoney(row.salary)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {formatReportMoney(row.otRegular)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {formatReportMoney(row.otHolidayRed)}
                  </td>
                  {earningColumns.map((col) => (
                    <td
                      key={col.id}
                      className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap"
                    >
                      {formatReportMoney(row.earningAmounts[col.id] || 0)}
                    </td>
                  ))}
                  <td className="px-2 py-2 text-right font-mono font-bold border-r border-slate-100 dark:border-slate-800 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                    {formatReportMoney(row.totalEarnings)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {formatReportMoney(row.ssoAmount)}
                  </td>
                  {deductionColumns.map((col) => (
                    <td
                      key={col.id}
                      className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap"
                    >
                      {formatReportMoney(row.deductionAmounts[col.id] || 0)}
                    </td>
                  ))}
                  <td className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {formatReportMoney(row.withholdingTax)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {formatReportMoney(row.advanceAmount)}
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-extrabold border-r border-slate-100 dark:border-slate-800 bg-indigo-50/40 dark:bg-indigo-950/20 text-indigo-900 dark:text-indigo-200 whitespace-nowrap">
                    {formatReportMoney(row.netPay)}
                  </td>
                  <td className="px-2 py-2 text-left font-mono border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {row.accountNumber ? maskSensitiveNumber(row.accountNumber) : '-'}
                  </td>
                  <td className="px-2 py-2 text-left whitespace-nowrap">{row.bankName || '-'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 dark:bg-slate-800 font-extrabold text-slate-900 dark:text-white border-t-2 border-slate-300 dark:border-slate-700 tabular-nums">
                <td className="px-1.5 py-2.5 border-r border-slate-200 dark:border-slate-700" />
                <td className="px-2 py-2.5 border-r border-slate-200 dark:border-slate-700" />
                <td className="sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 px-2 py-2.5 text-left border-r border-slate-200 dark:border-slate-700 whitespace-nowrap group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                  รวม
                </td>
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  {formatReportMoney(totalsRow.salary)}
                </td>
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  {formatReportMoney(totalsRow.otRegular)}
                </td>
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  {formatReportMoney(totalsRow.otHolidayRed)}
                </td>
                {earningColumns.map((col) => (
                  <td
                    key={col.id}
                    className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap"
                  >
                    {formatReportMoney(totalsRow.earningTotals[col.id] || 0)}
                  </td>
                ))}
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 bg-emerald-100/70 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 whitespace-nowrap">
                  {formatReportMoney(totalsRow.totalEarnings)}
                </td>
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  {formatReportMoney(totalsRow.ssoAmount)}
                </td>
                {deductionColumns.map((col) => (
                  <td
                    key={col.id}
                    className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap"
                  >
                    {formatReportMoney(totalsRow.deductionTotals[col.id] || 0)}
                  </td>
                ))}
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  {formatReportMoney(totalsRow.withholdingTax)}
                </td>
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  {formatReportMoney(totalsRow.advanceAmount)}
                </td>
                <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700 bg-indigo-100/70 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 whitespace-nowrap">
                  {formatReportMoney(totalsRow.netPay)}
                </td>
                <td className="px-2 py-2.5 border-r border-slate-200 dark:border-slate-700" />
                <td className="px-2 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </ScrollableTableContainer>
      )}

      {/* Warning Modal before downloading Excel when validation errors exist */}
      {showDownloadWarningModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-rose-300 dark:border-rose-800 w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-rose-100 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400">
                  <ShieldAlert className="w-5 h-5" />
                </span>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    คำเตือน: พบแถวที่ยอดเงินตรวจสอบไม่ผ่าน ({invalidRows.length} แถว)
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    คุณยังสามารถกดยืนยันเพื่อดาวน์โหลดไฟล์ Excel ต่อได้
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDownloadWarningModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 max-h-60 overflow-y-auto space-y-1.5">
              {invalidRows.map((r) => (
                <div key={r.employeeId} className="leading-relaxed">
                  <span className="font-bold">{r.fullName}:</span> {r.validationErrors.join(' | ')}
                </div>
              ))}
            </div>

            <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowDownloadWarningModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={executeExportExcel}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ดาวน์โหลด Excel ต่อไป</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ===============================================================
// Sub-Tab 3: 50 ทวิ (Withholding Tax Certificate Section)
// ===============================================================

interface Tax50TawiRowFormState {
  seqNo: number;
  nameOnDoc: string;
  openingIncome: string;
  openingTax: string;
  openingSso: string;
  openingNote: string;
  issueDate: string;
}

interface Tax50TawiLoadedEmployee {
  employeeId: string;
  username?: string;
  avatarEmoji?: string;
  defaultFullName: string;
  position: string;
  isResignedOrInactive: boolean;
  privateData: HRPrivateData;
  slipIncome: number;
  slipTax: number;
  slipSso: number;
  confirmedSlipCount: number;
  savedCert: TaxCertificateDoc | null;
}

function TaxCertificate50TawiSection({
  settings,
  profiles,
  registeredUsers,
  isHrUnlocked,
  readOnly = false,
  actorName,
  onOpenSettings,
  reloadTrigger,
}: {
  settings: PayrollSettingsDoc;
  profiles: Record<string, HRProfile>;
  registeredUsers: Array<{
    uid: string;
    name: string;
    username?: string;
    avatarEmoji?: string;
    accountStatus?: string;
  }>;
  isHrUnlocked: boolean;
  readOnly?: boolean;
  actorName: string;
  onOpenSettings: () => void;
  reloadTrigger: number;
}) {
  // เลือกปีภาษี (แสดงเป็น พ.ศ.) ค่าเริ่ม = ปีก่อนหน้าถ้าอยู่ในเดือน ม.ค.–ก.พ. นอกนั้น = ปีปัจจุบัน
  const [selectedYear, setSelectedYear] = useState<number>(() => {
    const now = new Date();
    const curYear = now.getFullYear();
    const month = now.getMonth() + 1; // 1..12
    return month <= 2 ? curYear - 1 : curYear;
  });

  const availableTaxYears = useMemo(() => {
    const cur = new Date().getFullYear();
    const years: number[] = [];
    for (let y = cur + 1; y >= cur - 4; y--) {
      years.push(y);
    }
    return years;
  }, []);

  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [localReloadCount, setLocalReloadCount] = useState<number>(0);

  const [employeesData, setEmployeesData] = useState<Tax50TawiLoadedEmployee[]>([]);
  const [formMap, setFormMap] = useState<Record<string, Tax50TawiRowFormState>>({});
  const [payDateMismatches, setPayDateMismatches] = useState<
    Array<{ employeeName: string; cycleKey: string; payDate: string }>
  >([]);

  const [savingEmpId, setSavingEmpId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Preview & PDF Download States
  const [previewData, setPreviewData] = useState<TaxCertificate50TawiData | null>(null);
  const [singleJob, setSingleJob] = useState<{
    employeeId: string;
    data: TaxCertificate50TawiData;
  } | null>(null);
  const singleRef = useRef<HTMLDivElement | null>(null);

  const [batchJobs, setBatchJobs] = useState<TaxCertificate50TawiData[]>([]);
  const batchContainerRef = useRef<HTMLDivElement | null>(null);
  const [downloadingBatch, setDownloadingBatch] = useState<boolean>(false);

  // โหลดข้อมูลเฉพาะเมื่อยืนยันตัวตนด้วยอีเมลแอดมินแล้วเท่านั้น
  useEffect(() => {
    if (!isHrUnlocked) {
      setEmployeesData([]);
      setFormMap({});
      setPayDateMismatches([]);
      setLoadError(null);
      setLoading(false);
      return;
    }

    let isCancelled = false;

    async function loadTaxYearData() {
      setLoading(true);
      setLoadError(null);
      try {
        // 1. ดึง payroll_slips เฉพาะปีที่เลือก (where('year', '==', ปี)) ห้ามดึงทั้งก้อน
        const slipsQ = query(collection(db, 'payroll_slips'), where('year', '==', selectedYear));
        const slipsSnap = await getDocs(slipsQ);
        if (isCancelled) return;

        const confirmedSlips: PayrollSlip[] = [];
        slipsSnap.forEach((docSnap) => {
          const data = docSnap.data() as PayrollSlip;
          if (data && data.status === 'confirmed') {
            confirmedSlips.push({
              ...data,
              id: docSnap.id,
            });
          }
        });

        // ตรวจว่ามีสลิปของปีนี้ที่ payDate อยู่คนละปีหรือไม่
        const mismatches: Array<{ employeeName: string; cycleKey: string; payDate: string }> = [];
        const slipsByEmp = new Map<string, PayrollSlip[]>();

        confirmedSlips.forEach((s) => {
          const empId = s.employeeId;
          if (!slipsByEmp.has(empId)) {
            slipsByEmp.set(empId, []);
          }
          slipsByEmp.get(empId)!.push(s);

          if (s.payDate && /^\d{4}-\d{2}-\d{2}$/.test(s.payDate)) {
            const payYear = Number(s.payDate.slice(0, 4));
            if (payYear !== selectedYear) {
              const p = profiles[empId];
              const regUser = registeredUsers.find((u) => u.uid === empId);
              const empName =
                s.snapshot?.fullName ||
                s.employeeName ||
                p?.fullName ||
                regUser?.name ||
                empId;
              mismatches.push({
                employeeName: empName,
                cycleKey: s.cycleKey,
                payDate: s.payDate,
              });
            }
          }
        });

        // 2. รวบรวมรายชื่อผู้ที่จะตรวจแสดงในตาราง (รวมพนักงานที่ลาออก/พ้นสภาพแล้วถ้ามีสลิปยืนยันหรือมียอดยกมาในปีนั้น)
        const candidateMap = new Map<
          string,
          {
            uid: string;
            name: string;
            username?: string;
            avatarEmoji?: string;
            isActiveEmployee: boolean;
          }
        >();

        const todayYMD = getLocalTodayYMD();
        registeredUsers
          .filter((u) => u.accountStatus !== 'rejected')
          .forEach((u) => {
            const isNotEmp = Boolean(profiles[u.uid]?.notEmployee);
            const isResigned = isResignedBefore(profiles[u.uid], todayYMD);
            candidateMap.set(u.uid, {
              uid: u.uid,
              name: u.name,
              username: u.username,
              avatarEmoji: u.avatarEmoji,
              isActiveEmployee: !isNotEmp && !isResigned,
            });
          });

        // เผื่อมีสลิปที่ยืนยันแล้วของพนักงานที่ไม่อยู่ใน registeredUsers ปัจจุบัน
        slipsByEmp.forEach((empSlips, empId) => {
          if (!candidateMap.has(empId)) {
            const firstSlip = empSlips[0];
            candidateMap.set(empId, {
              uid: empId,
              name: firstSlip?.snapshot?.fullName || firstSlip?.employeeName || empId,
              username: empId,
              isActiveEmployee: false,
            });
          }
        });

        const candidates = Array.from(candidateMap.values());

        // ดึง tax_certificates/{year}_{empId} ของทุกคนใน candidate เพื่อตรวจว่ามีเอกสารหรือยอดยกมาหรือไม่
        const certEntries = await Promise.all(
          candidates.map(async (c) => {
            const certRef = doc(db, 'tax_certificates', `${selectedYear}_${c.uid}`);
            const certSnap = await getDoc(certRef);
            const certData = certSnap.exists() ? (certSnap.data() as TaxCertificateDoc) : null;
            return { candidate: c, certData };
          })
        );

        if (isCancelled) return;

        // กรองเฉพาะพนักงานปัจจุบัน หรือ พนักงานที่พ้นสภาพ/ลาออกที่มีสลิปยืนยันในปีนั้นหรือมียอดยกมาในปีนั้น
        const includedEntries = certEntries.filter(({ candidate, certData }) => {
          const hasConfirmedSlips = (slipsByEmp.get(candidate.uid)?.length || 0) > 0;
          const hasOpeningBalance = Boolean(
            certData &&
              (Number(certData.openingIncome) > 0 ||
                Number(certData.openingTax) > 0 ||
                Number(certData.openingSso) > 0 ||
                Boolean(certData.seqNo))
          );
          return candidate.isActiveEmployee || hasConfirmedSlips || hasOpeningBalance;
        });

        // ดึงข้อมูลลับ hr_private/{empId} ของพนักงานที่อยู่ในตาราง
        const loadedRows = await Promise.all(
          includedEntries.map(async ({ candidate, certData }) => {
            const prof = profiles[candidate.uid] || getDefaultHRProfile(candidate.name);
            const empSlips = slipsByEmp.get(candidate.uid) || [];
            const fallbackName =
              prof.fullName ||
              empSlips[0]?.snapshot?.fullName ||
              empSlips[0]?.employeeName ||
              candidate.name;

            const priv = await fetchHRPrivateEmployee(candidate.uid, fallbackName);

            let slipIncome = 0;
            let slipTax = 0;
            let slipSso = 0;
            empSlips.forEach((s) => {
              slipIncome = round2(slipIncome + (Number(s.totalEarnings) || 0));
              slipTax = round2(slipTax + (Number(s.withholdingTax) || 0));
              slipSso = round2(slipSso + (Number(s.ssoAmount) || 0));
            });

            return {
              employeeId: candidate.uid,
              username: candidate.username,
              avatarEmoji: candidate.avatarEmoji,
              defaultFullName: fallbackName,
              position: prof.position || empSlips[0]?.snapshot?.position || '',
              isResignedOrInactive: !candidate.isActiveEmployee,
              privateData: priv,
              slipIncome,
              slipTax,
              slipSso,
              confirmedSlipCount: empSlips.length,
              savedCert: certData,
            } as Tax50TawiLoadedEmployee;
          })
        );

        if (isCancelled) return;

        // เรียงตามชื่อภาษาไทย ก-ฮ เพื่อกำหนดลำดับที่เริ่มต้นเริ่มจาก 1
        const sortedByThaiName = [...loadedRows].sort((a, b) =>
          (a.defaultFullName || '').localeCompare(b.defaultFullName || '', 'th')
        );

        const defaultIssueDate = format(new Date(), 'yyyy-MM-dd');
        const nextFormMap: Record<string, Tax50TawiRowFormState> = {};

        sortedByThaiName.forEach((row, index) => {
          const cert = row.savedCert;
          const defaultSeq = index + 1;
          nextFormMap[row.employeeId] = {
            seqNo:
              cert && Number.isFinite(Number(cert.seqNo)) && Number(cert.seqNo) > 0
                ? Number(cert.seqNo)
                : defaultSeq,
            nameOnDoc: (cert?.nameOnDoc || row.defaultFullName || '').trim(),
            openingIncome: String(round2(Number(cert?.openingIncome) || 0)),
            openingTax: String(round2(Number(cert?.openingTax) || 0)),
            openingSso: String(round2(Number(cert?.openingSso) || 0)),
            openingNote: cert?.openingNote || '',
            issueDate: cert?.issueDate || defaultIssueDate,
          };
        });

        setEmployeesData(sortedByThaiName);
        setFormMap(nextFormMap);
        setPayDateMismatches(mismatches);
      } catch (err: any) {
        console.error('Error loading 50 Tawi data:', err);
        if (!isCancelled) {
          setLoadError('โหลดข้อมูล 50 ทวิ ไม่สำเร็จ กรุณากดโหลดใหม่');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadTaxYearData();
    return () => {
      isCancelled = true;
    };
  }, [
    isHrUnlocked,
    selectedYear,
    profiles,
    registeredUsers,
    reloadTrigger,
    localReloadCount,
  ]);

  // Trigger Single PDF Download when singleJob renders
  useEffect(() => {
    if (!singleJob || !singleRef.current) return;
    let isCancelled = false;

    async function runSinglePdf() {
      try {
        await new Promise((r) => setTimeout(r, 80));
        if (isCancelled || !singleRef.current) return;
        await downloadSingle50TawiPdf(
          singleRef.current,
          singleJob.data.yearBE,
          singleJob.data.nameOnDoc
        );
      } catch (err) {
        console.error('Error generating single 50 Tawi PDF:', err);
        setNotice({
          type: 'error',
          message:
            err instanceof Error && err.message === TOOL_LOAD_ERROR_MESSAGE
              ? TOOL_LOAD_ERROR_MESSAGE
              : 'สร้างไฟล์ PDF 50 ทวิ ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
        });
      } finally {
        if (!isCancelled) {
          setSingleJob(null);
        }
      }
    }

    runSinglePdf();
    return () => {
      isCancelled = true;
    };
  }, [singleJob]);

  // Trigger Batch PDF Download when batchJobs render
  useEffect(() => {
    if (batchJobs.length === 0 || !batchContainerRef.current) return;
    let isCancelled = false;

    async function runBatchPdf() {
      try {
        await new Promise((r) => setTimeout(r, 120));
        if (isCancelled || !batchContainerRef.current) return;
        const pageEls = Array.from(
          batchContainerRef.current.querySelectorAll('[data-50tawi-page="true"] > div')
        ) as HTMLElement[];
        if (pageEls.length > 0) {
          await downloadBatch50TawiPdf(pageEls, selectedYear + 543);
        }
      } catch (err) {
        console.error('Error generating batch 50 Tawi PDF:', err);
        setNotice({
          type: 'error',
          message:
            err instanceof Error && err.message === TOOL_LOAD_ERROR_MESSAGE
              ? TOOL_LOAD_ERROR_MESSAGE
              : 'สร้างไฟล์ PDF 50 ทวิ ทั้งหมดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
        });
      } finally {
        if (!isCancelled) {
          setBatchJobs([]);
          setDownloadingBatch(false);
        }
      }
    }

    runBatchPdf();
    return () => {
      isCancelled = true;
    };
  }, [batchJobs, selectedYear]);

  // ตรวจความครบถ้วนของข้อมูลบริษัทสำหรับ 50 ทวิ
  const companyMissingList = useMemo(() => {
    const missing: string[] = [];
    if (!settings.legalCompanyName?.trim()) missing.push('ชื่อนิติบุคคลตามกฎหมาย');
    if (!settings.companyAddress?.trim()) missing.push('ที่อยู่บริษัท');
    const cleanCompanyTax = (settings.companyTaxId || '').replace(/\D/g, '');
    if (cleanCompanyTax.length !== 13) missing.push('เลขผู้เสียภาษีบริษัท 13 หลัก');
    if (!settings.signerName?.trim()) missing.push('ชื่อผู้ลงนาม');
    return missing;
  }, [settings]);

  // นับจำนวนซ้ำของ seqNo ในปีเดียวกัน
  const seqCountMap = useMemo(() => {
    const counts = new Map<number, number>();
    employeesData.forEach((emp) => {
      const f = formMap[emp.employeeId];
      const seq = Number(f?.seqNo);
      if (Number.isFinite(seq) && seq > 0) {
        counts.set(seq, (counts.get(seq) || 0) + 1);
      }
    });
    return counts;
  }, [employeesData, formMap]);

  // คำนวณยอดรวมและตรวจความพร้อม 5 ข้อของแต่ละแถว
  const computedRows = useMemo(() => {
    return employeesData.map((emp) => {
      const f = formMap[emp.employeeId] || {
        seqNo: 1,
        nameOnDoc: emp.defaultFullName,
        openingIncome: '0',
        openingTax: '0',
        openingSso: '0',
        openingNote: '',
        issueDate: format(new Date(), 'yyyy-MM-dd'),
      };

      const openInc = round2(Math.max(0, Number(f.openingIncome) || 0));
      const openTax = round2(Math.max(0, Number(f.openingTax) || 0));
      const openSso = round2(Math.max(0, Number(f.openingSso) || 0));

      const totalIncome = round2(emp.slipIncome + openInc);
      const totalTax = round2(emp.slipTax + openTax);
      const totalSso = round2(emp.slipSso + openSso);

      // การตรวจก่อนออกเอกสาร 5 ข้อ (สถานะ "พร้อม" เมื่อครบทุกข้อ)
      const missingReasons: string[] = [];

      // 1. พนักงานมีเลขบัตรประชาชน 13 หลัก และผ่านสูตรตรวจหลักที่ 13 ของไทย
      const rawCitId = (emp.privateData.ssoNumber || '').replace(/\D/g, '');
      if (rawCitId.length !== 13) {
        missingReasons.push('ไม่มีเลขบัตรประชาชน 13 หลัก (ในข้อมูลลับ HR)');
      } else if (!isValidThaiCitizenId(rawCitId)) {
        missingReasons.push('เลขบัตรประชาชนไม่ผ่านสูตรตรวจหลักที่ 13');
      }

      // 2. พนักงานมีที่อยู่
      if (!emp.privateData.address?.trim()) {
        missingReasons.push('ไม่มีที่อยู่ตามบัตรประชาชน (ในข้อมูลลับ HR)');
      }

      // 3. ตั้งค่าข้อมูล 50 ทวิ ของบริษัทครบ
      if (companyMissingList.length > 0) {
        missingReasons.push(`ตั้งค่าบริษัทไม่ครบ (${companyMissingList.join(', ')})`);
      }

      // 4. มีวันที่ออกหนังสือรับรอง
      if (!f.issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(f.issueDate)) {
        missingReasons.push('ยังไม่ได้ระบุวันที่ออกหนังสือรับรอง');
      }

      // 5. ลำดับที่ไม่ซ้ำกันในปีเดียวกัน (และต้อง > 0)
      const seqNum = Number(f.seqNo);
      if (!Number.isInteger(seqNum) || seqNum <= 0) {
        missingReasons.push('ลำดับที่ไม่ถูกต้อง');
      } else if ((seqCountMap.get(seqNum) || 0) > 1) {
        missingReasons.push(`ลำดับที่ ${seqNum} ซ้ำกันในปีเดียวกัน`);
      }

      const isReady = missingReasons.length === 0;

      const docData: TaxCertificate50TawiData = {
        seqNo: seqNum > 0 ? seqNum : f.seqNo,
        yearBE: selectedYear + 543,
        legalCompanyName: settings.legalCompanyName || '',
        companyAddress: settings.companyAddress || '',
        companyTaxId: settings.companyTaxId || '',
        ssoEmployerAccount: settings.ssoEmployerAccount || '',
        signerName: settings.signerName || '',
        signatureDataUrl: settings.signatureDataUrl || '',
        nameOnDoc: f.nameOnDoc.trim() || emp.defaultFullName,
        employeeAddress: emp.privateData.address || '',
        employeeCitizenId: rawCitId,
        totalIncome,
        totalTax,
        totalSso,
        issueDate: f.issueDate,
      };

      return {
        emp,
        form: f,
        openInc,
        openTax,
        openSso,
        totalIncome,
        totalTax,
        totalSso,
        isReady,
        missingReasons,
        docData,
      };
    });
  }, [employeesData, formMap, companyMissingList, seqCountMap, selectedYear, settings]);

  const readyRowsSortedBySeq = useMemo(() => {
    return computedRows
      .filter((r) => r.isReady)
      .sort((a, b) => Number(a.form.seqNo) - Number(b.form.seqNo));
  }, [computedRows]);

  const updateRowField = (
    employeeId: string,
    patch: Partial<Tax50TawiRowFormState>
  ) => {
    setFormMap((prev) => {
      const cur = prev[employeeId];
      if (!cur) return prev;
      return {
        ...prev,
        [employeeId]: {
          ...cur,
          ...patch,
        },
      };
    });
  };

  const handleApplyIssueDateToAll = (newDate: string) => {
    if (!newDate) return;
    setFormMap((prev) => {
      const next: Record<string, Tax50TawiRowFormState> = {};
      Object.entries(prev).forEach(([empId, st]) => {
        next[empId] = {
          ...st,
          issueDate: newDate,
        };
      });
      return next;
    });
  };

  const saveEmployeeTaxCert = async (empId: string) => {
    const f = formMap[empId];
    const emp = employeesData.find((e) => e.employeeId === empId);
    if (!f || !emp) return;

    const docId = `${selectedYear}_${empId}`;
    const payload: TaxCertificateDoc = {
      id: docId,
      year: selectedYear,
      employeeId: empId,
      seqNo: Math.max(1, Math.round(Number(f.seqNo) || 1)),
      openingIncome: round2(Math.max(0, Number(f.openingIncome) || 0)),
      openingTax: round2(Math.max(0, Number(f.openingTax) || 0)),
      openingSso: round2(Math.max(0, Number(f.openingSso) || 0)),
      openingNote: f.openingNote.trim(),
      nameOnDoc: f.nameOnDoc.trim() || emp.defaultFullName,
      issueDate: f.issueDate,
      updatedAt: Date.now(),
      updatedBy: actorName,
    };

    await setDoc(doc(db, 'tax_certificates', docId), payload, { merge: true });
  };

  const handleSaveSingleRow = async (empId: string, empName: string) => {
    if (readOnly || !isHrUnlocked || savingEmpId || savingAll) return;
    setSavingEmpId(empId);
    setNotice(null);
    try {
      await saveEmployeeTaxCert(empId);
      setNotice({
        type: 'success',
        message: `บันทึกข้อมูล 50 ทวิ ของ "${empName}" ลง tax_certificates/${selectedYear}_${empId} เรียบร้อยแล้ว`,
      });
      setTimeout(() => setNotice(null), 4000);
    } catch (err) {
      console.error('Error saving tax certificate:', err);
      setNotice({
        type: 'error',
        message: `บันทึกข้อมูล 50 ทวิ ของ "${empName}" ไม่สำเร็จ กรุณาลองใหม่`,
      });
    } finally {
      setSavingEmpId(null);
    }
  };

  const handleSaveAllRows = async () => {
    if (readOnly || !isHrUnlocked || savingAll || savingEmpId || employeesData.length === 0) return;
    setSavingAll(true);
    setNotice(null);
    try {
      await Promise.all(employeesData.map((e) => saveEmployeeTaxCert(e.employeeId)));
      setNotice({
        type: 'success',
        message: `บันทึกข้อมูล 50 ทวิ ทั้งหมด (${employeesData.length} คน) สำหรับปี พ.ศ. ${selectedYear + 543} เรียบร้อยแล้ว`,
      });
      setTimeout(() => setNotice(null), 4000);
    } catch (err) {
      console.error('Error saving all tax certificates:', err);
      setNotice({
        type: 'error',
        message: 'บันทึกข้อมูล 50 ทวิ ทั้งหมดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
      });
    } finally {
      setSavingAll(false);
    }
  };

  const handleDownloadBatchReadyPdf = () => {
    if (!isHrUnlocked || downloadingBatch || readyRowsSortedBySeq.length === 0) return;
    setDownloadingBatch(true);
    setBatchJobs(readyRowsSortedBySeq.map((r) => r.docData));
  };

  const fmtMoney = (n: number) =>
    (Number(n) || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden space-y-4 p-4 sm:p-5">
      {/* Top Bar: Year Selector, Issue Date Helper, Save All & Download All Ready */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
              เลือกปีภาษี (พ.ศ.)
            </label>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white cursor-pointer"
            >
              {availableTaxYears.map((y) => (
                <option key={y} value={y}>
                  ปีภาษี พ.ศ. {y + 543} (ค.ศ. {y})
                </option>
              ))}
            </select>
          </div>

          {!readOnly && (
            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                ตั้งวันที่ออกหนังสือรับรองพร้อมกันทุกคน
              </label>
              <input
                type="date"
                defaultValue={format(new Date(), 'yyyy-MM-dd')}
                onChange={(e) => handleApplyIssueDateToAll(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold text-slate-900 dark:text-white cursor-pointer"
              />
            </div>
          )}

          <div className="pt-4 text-xs text-slate-600 dark:text-slate-300 font-semibold">
            พร้อมออกเอกสาร:{' '}
            <strong className="text-emerald-600 dark:text-emerald-400">
              {readyRowsSortedBySeq.length}
            </strong>{' '}
            / {computedRows.length} คน
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && (
            <button
              type="button"
              disabled={loading || savingAll || employeesData.length === 0}
              onClick={handleSaveAllRows}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingAll ? 'กำลังบันทึกทั้งหมด...' : 'บันทึกทั้งหมด'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={loading || downloadingBatch || readyRowsSortedBySeq.length === 0}
            onClick={handleDownloadBatchReadyPdf}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-50"
            title={
              readyRowsSortedBySeq.length === 0
                ? 'ยังไม่มีพนักงานที่มีสถานะ "พร้อม"'
                : `ดาวน์โหลด 50 ทวิ ของพนักงานที่สถานะ "พร้อม" ทั้งหมด (${readyRowsSortedBySeq.length} คน) เรียงตามลำดับที่`
            }
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {downloadingBatch
                ? 'กำลังสร้าง PDF ทั้งหมด...'
                : `ดาวน์โหลดทั้งหมด (${readyRowsSortedBySeq.length} คน)`}
            </span>
          </button>
        </div>
      </div>

      {/* แจ้งเตือนหากยังตั้งค่าข้อมูลบริษัทสำหรับ 50 ทวิ ไม่ครบ */}
      {companyMissingList.length > 0 && (
        <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                ตั้งค่าข้อมูลบริษัทสำหรับ 50 ทวิ ยังไม่ครบ ({companyMissingList.join(', ')})
              </div>
              <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                กรุณากดปุ่มตั้งค่าสลิป แล้วกรอกข้อมูลใต้หัวข้อ &ldquo;ข้อมูลสำหรับ 50 ทวิ&rdquo; ให้ครบเพื่อให้สถานะเปลี่ยนเป็น &ldquo;พร้อม&rdquo;
              </div>
            </div>
          </div>
          {!readOnly && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 cursor-pointer"
            >
              ตั้งค่าข้อมูล 50 ทวิ
            </button>
          )}
        </div>
      )}

      {/* กล่องเหลืองแจ้งเตือนกรณีมีสลิปของปีนี้แต่ payDate อยู่คนละปี */}
      {payDateMismatches.length > 0 && (
        <div className="p-3.5 rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 text-xs space-y-1.5">
          <div className="font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              คำเตือน: พบสลิปที่ยืนยันแล้วของปี {selectedYear + 543} แต่วันที่จ่ายเงิน (payDate) อยู่คนละปี
            </span>
          </div>
          <ul className="list-disc list-inside text-[11px] space-y-0.5 pl-1">
            {payDateMismatches.map((m, idx) => (
              <li key={`${m.cycleKey}_${idx}`}>
                พนักงาน <strong>{m.employeeName}</strong> — รอบ <strong>{m.cycleKey}</strong> (วันที่จ่าย:{' '}
                <strong>{m.payDate}</strong>)
              </li>
            ))}
          </ul>
        </div>
      )}

      {notice && (
        <div
          className={clsx(
            'p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2',
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
          )}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{notice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-600"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="p-12 text-center text-slate-400 text-sm">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
          กำลังโหลดข้อมูลสลิปที่ยืนยันแล้วและข้อมูล 50 ทวิ ประจำปี พ.ศ. {selectedYear + 543}...
        </div>
      ) : loadError ? (
        <div className="p-10 text-center space-y-3">
          <AlertCircle className="w-7 h-7 text-rose-500 mx-auto" />
          <div className="text-xs font-bold text-rose-600">{loadError}</div>
          <button
            type="button"
            onClick={() => setLocalReloadCount((c) => c + 1)}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>โหลดใหม่</span>
          </button>
        </div>
      ) : computedRows.length === 0 ? (
        <div className="p-12 text-center text-slate-400 text-sm">
          ไม่พบข้อมูลพนักงานสำหรับปีภาษี พ.ศ. {selectedYear + 543}
        </div>
      ) : (
        <ScrollableTableContainer
          hasRightSticky
          className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
        >
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold border-b border-slate-200 dark:border-slate-700 leading-tight">
                <th className="px-1.5 py-2.5 text-center w-[52px] whitespace-nowrap">ลำดับ</th>
                <th className="sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 px-2 py-2.5 text-left min-w-[155px] w-[170px] group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                  ชื่อบนเอกสาร / วันที่ออก
                </th>
                <th className="px-2 py-2.5 text-right min-w-[96px]">เงินได้จากสลิป</th>
                <th className="px-2 py-2.5 text-left min-w-[195px] w-[205px]">
                  ยอดยกมา (เงินได้ / ภาษี / ประกันสังคม)
                </th>
                <th className="px-2 py-2.5 text-right min-w-[82px]">รวมเงินได้ทั้งปี</th>
                <th className="px-2 py-2.5 text-right min-w-[76px]">รวมภาษีทั้งปี</th>
                <th className="px-2 py-2.5 text-right min-w-[82px]">รวมประกันสังคมทั้งปี</th>
                <th className="px-2 py-2.5 text-left min-w-[125px] max-w-[155px]">สถานะ</th>
                <th className="md:sticky md:right-0 md:z-10 bg-slate-100 dark:bg-slate-800 px-2 py-2.5 text-right min-w-[162px] whitespace-nowrap group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                  บันทึก / ดูตัวอย่าง / PDF
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {computedRows.map((row) => {
                const {
                  emp,
                  form,
                  totalIncome,
                  totalTax,
                  totalSso,
                  isReady,
                  missingReasons,
                  docData,
                } = row;

                const isSingleDownloading = singleJob?.employeeId === emp.employeeId;

                return (
                  <tr
                    key={emp.employeeId}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top group"
                  >
                    {/* ลำดับที่ (แก้ได้) */}
                    <td className="px-1.5 py-2.5 text-center">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={form.seqNo}
                        onChange={(e) =>
                          updateRowField(emp.employeeId, {
                            seqNo: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                          })
                        }
                        className="w-11 px-1 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center font-mono font-bold text-slate-900 dark:text-white"
                      />
                    </td>

                    {/* ชื่อบนเอกสาร + วันที่ออกหนังสือรับรอง */}
                    <td className="sticky left-0 z-10 bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800 px-2 py-2.5 space-y-1.5 transition-colors group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                      <input
                        type="text"
                        value={form.nameOnDoc}
                        onChange={(e) =>
                          updateRowField(emp.employeeId, { nameOnDoc: e.target.value })
                        }
                        placeholder="ระบุคำนำหน้า ชื่อ-นามสกุล"
                        className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-slate-900 dark:text-white"
                      />
                      <div className="flex items-center gap-1 text-[10px] text-slate-500">
                        <span className="whitespace-nowrap">วันที่ออก:</span>
                        <input
                          type="date"
                          value={form.issueDate}
                          onChange={(e) =>
                            updateRowField(emp.employeeId, { issueDate: e.target.value })
                          }
                          className="w-[106px] px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px] text-slate-700 dark:text-slate-200"
                        />
                      </div>
                      <div className="text-[10px] text-slate-400 leading-snug">
                        HR: {emp.defaultFullName}{' '}
                        {emp.isResignedOrInactive && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold">
                            พ้นสภาพ/ไม่ได้เป็นพนักงานปัจจุบัน
                          </span>
                        )}
                      </div>
                    </td>

                    {/* เงินได้จากสลิป */}
                    <td className="px-2 py-2.5 text-right font-mono space-y-0.5 whitespace-nowrap">
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        {fmtMoney(emp.slipIncome)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        ภาษีสลิป: {fmtMoney(emp.slipTax)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        สปส.สลิป: {fmtMoney(emp.slipSso)}
                      </div>
                      <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-sans">
                        ({emp.confirmedSlipCount} สลิปยืนยันแล้ว)
                      </div>
                    </td>

                    {/* ยอดยกมา (เงินได้/ภาษี/ประกันสังคม กรอกได้ + หมายเหตุ) */}
                    <td className="px-2 py-2.5">
                      <div className="grid grid-cols-3 gap-1 mb-1">
                        <div className="min-w-0">
                          <label className="block text-[10px] text-slate-500 mb-0.5 truncate">
                            เงินได้ยกมา
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={form.openingIncome}
                            onChange={(e) =>
                              updateRowField(emp.employeeId, { openingIncome: e.target.value })
                            }
                            className="w-full min-w-0 px-1 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono text-[11px]"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-[10px] text-slate-500 mb-0.5 truncate">
                            ภาษียกมา
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={form.openingTax}
                            onChange={(e) =>
                              updateRowField(emp.employeeId, { openingTax: e.target.value })
                            }
                            className="w-full min-w-0 px-1 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono text-[11px]"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-[10px] text-slate-500 mb-0.5 truncate">
                            สปส.ยกมา
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={form.openingSso}
                            onChange={(e) =>
                              updateRowField(emp.employeeId, { openingSso: e.target.value })
                            }
                            className="w-full min-w-0 px-1 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono text-[11px]"
                          />
                        </div>
                      </div>
                      <input
                        type="text"
                        value={form.openingNote}
                        onChange={(e) =>
                          updateRowField(emp.employeeId, { openingNote: e.target.value })
                        }
                        placeholder="หมายเหตุยอดยกมา (ถ้ามี)"
                        className="w-full px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-600 dark:text-slate-300"
                      />
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 whitespace-normal leading-snug">
                        ใช้คำนวณยอดสะสมในสลิปเงินเดือนด้วย
                      </div>
                    </td>

                    {/* รวมเงินได้ทั้งปี */}
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {fmtMoney(totalIncome)}
                    </td>

                    {/* รวมภาษีทั้งปี */}
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                      {fmtMoney(totalTax)}
                    </td>

                    {/* รวมประกันสังคมทั้งปี */}
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                      {fmtMoney(totalSso)}
                    </td>

                    {/* สถานะ */}
                    <td className="px-2 py-2.5 max-w-[155px]">
                      {isReady ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800 whitespace-nowrap">
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>พร้อม</span>
                        </span>
                      ) : (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800 whitespace-nowrap">
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            <span>ข้อมูลยังไม่ครบ</span>
                          </span>
                          <ul className="list-disc list-inside text-[10px] text-rose-600 dark:text-rose-400 space-y-0.5 leading-snug whitespace-normal">
                            {missingReasons.map((reason, idx) => (
                              <li key={idx}>{reason}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </td>

                    {/* ปุ่มบันทึก / ดูตัวอย่าง / ดาวน์โหลด PDF */}
                    <td className="md:sticky md:right-0 md:z-10 bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800 px-2 py-2.5 text-right transition-colors group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="inline-flex items-center gap-1 flex-nowrap whitespace-nowrap">
                          {!readOnly && (
                            <button
                              type="button"
                              disabled={savingEmpId === emp.employeeId || savingAll}
                              onClick={() =>
                                handleSaveSingleRow(
                                  emp.employeeId,
                                  form.nameOnDoc || emp.defaultFullName
                                )
                              }
                              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-40"
                            >
                              <Save className="w-3 h-3 shrink-0" />
                              <span>
                                {savingEmpId === emp.employeeId ? 'กำลังบันทึก...' : 'บันทึก'}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setPreviewData(docData)}
                            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition cursor-pointer"
                          >
                            <Eye className="w-3 h-3 shrink-0" />
                            <span>ดูตัวอย่าง</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={!isReady || Boolean(singleJob) || downloadingBatch}
                          onClick={() =>
                            setSingleJob({
                              employeeId: emp.employeeId,
                              data: docData,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 shadow-2xs transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          title={
                            isReady
                              ? 'ดาวน์โหลดหนังสือรับรอง 50 ทวิ เป็นไฟล์ PDF'
                              : `ยังไม่สามารถดาวน์โหลดได้: ${missingReasons.join(', ')}`
                          }
                        >
                          <Download className="w-3 h-3 shrink-0" />
                          <span>
                            {isSingleDownloading ? 'กำลังสร้าง PDF...' : 'ดาวน์โหลด PDF'}
                          </span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollableTableContainer>
      )}

      {/* Modal ดูตัวอย่าง 50 ทวิ */}
      {previewData && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-slate-100 dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-w-4xl w-full max-h-[94vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                ตัวอย่างหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) — {previewData.nameOnDoc} (ปีภาษี{' '}
                {previewData.yearBE})
              </div>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-auto flex justify-center bg-slate-200/70 dark:bg-slate-950">
              <div className="shadow-lg">
                <TaxCertificate50TawiDocument data={previewData} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Offscreen Render Container สำหรับดาวน์โหลด PDF รายคน */}
      {singleJob && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: '0px',
            zIndex: -100,
            pointerEvents: 'none',
          }}
        >
          <TaxCertificate50TawiDocument ref={singleRef} data={singleJob.data} />
        </div>
      )}

      {/* Offscreen Render Container สำหรับดาวน์โหลด PDF ทั้งหมด (เรียงตามลำดับที่) */}
      {batchJobs.length > 0 && (
        <div
          ref={batchContainerRef}
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: '0px',
            zIndex: -100,
            pointerEvents: 'none',
          }}
        >
          {batchJobs.map((job, idx) => (
            <div key={`${job.seqNo}_${idx}`} data-50tawi-page="true">
              <TaxCertificate50TawiDocument data={job} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ===============================================================
// Sub-Tab 4: สรุปรายปี (ภงด.1/ประกันสังคม) - Read-Only Annual Payroll Summary Report
// ===============================================================

const THAI_SHORT_MONTHS = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

function getMonthNumberFromCycleKey(cycleKey: string): number | null {
  const parts = (cycleKey || '').split('-').map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const month = parts[1];
  return month >= 1 && month <= 12 ? month : null;
}

interface AnnualMonthCellData {
  salary: number;
  otRegular: number; // เขียว + ฟ้า + ไม่ระบุ
  otHolidayRed: number; // แดง
  otherEarnings: number; // รวม earning payItems
  earningByItemId: Record<string, number>;
  totalEarnings: number; // รวมเงินได้ (ยื่น ภงด.1)
  ssoAmount: number;
  withholdingTax: number;
  netPayBeforeAdvance: number; // รายรับสุทธิ (= รวมเงินได้ − ประกันสังคม − ภาษี; ไม่หักเงินเบิกล่วงหน้า)
}

interface AnnualEmployeeLoadedRecord {
  uid: string;
  fullName: string;
  rawCitizenId: string;
  maskedCitizenId: string;
  openingIncome: number;
  openingSso: number;
  openingTax: number;
  has50TawiDoc: boolean;
  latestConfirmedMonth: number;
  cert50TawiFullYearIncome: number;
  cert50TawiFullYearSso: number;
  cert50TawiFullYearTax: number;
  monthsMap: Record<number, AnnualMonthCellData | undefined>;
}

interface AnnualEmployeeComputedRow {
  seq: number;
  uid: string;
  fullName: string;
  rawCitizenId: string;
  maskedCitizenId: string;
  openingIncome: number;
  openingSso: number;
  openingTax: number;
  monthsMap: Record<number, AnnualMonthCellData | undefined>;
  annualTotalIncome: number;
  annualTotalSso: number;
  annualTotalTax: number;
  has50TawiDoc: boolean;
  is50TawiMatched: boolean;
  mismatchReasons: string[];
}

function PayrollAnnualSummaryReportSection({
  settings,
  profiles,
  visibleEmployees,
  isHrUnlocked,
  reloadTrigger,
}: {
  settings: PayrollSettingsDoc;
  profiles: Record<string, HRProfile>;
  visibleEmployees: Array<{
    uid: string;
    name: string;
    username?: string;
    avatarEmoji?: string;
  }>;
  isHrUnlocked: boolean;
  reloadTrigger: number;
}) {
  // 1) ตัวเลือกปีภาษี (ใช้กฎ default เดียวกับแท็บ 50 ทวิ)
  const [selectedYear, setSelectedYear] = useState<number>(() => {
    const now = new Date();
    const curYear = now.getFullYear();
    const month = now.getMonth() + 1;
    return month <= 2 ? curYear - 1 : curYear;
  });

  const availableTaxYears = useMemo(() => {
    const cur = new Date().getFullYear();
    const years: number[] = [];
    for (let y = cur + 1; y >= cur - 4; y--) {
      years.push(y);
    }
    return years;
  }, []);

  // "ถึงเดือน" (1..12) default = เดือนล่าสุดที่มีสลิป confirmed ในปีที่เลือก
  const [selectedToMonth, setSelectedToMonth] = useState<number>(() => {
    return new Date().getMonth() + 1;
  });
  const syncedYearForDefaultMonthRef = useRef<number | null>(null);

  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [localReloadCount, setLocalReloadCount] = useState<number>(0);

  const [loadedRecords, setLoadedRecords] = useState<AnnualEmployeeLoadedRecord[]>([]);
  const [confirmedSlipsInYear, setConfirmedSlipsInYear] = useState<PayrollSlip[]>([]);

  // โหลดข้อมูลแบบอ่านอย่างเดียว (ห้ามเขียนข้อมูลใดๆ) เฉพาะเมื่อยืนยันตัวตนแอดมินแล้ว
  useEffect(() => {
    if (!isHrUnlocked) {
      setLoadedRecords([]);
      setConfirmedSlipsInYear([]);
      setLoadError(null);
      setLoading(false);
      return;
    }

    let isCancelled = false;

    async function loadAnnualSummaryData() {
      setLoading(true);
      setLoadError(null);
      try {
        // ดึง payroll_slips where year == ปีที่เลือก เฉพาะสลิป confirmed
        const slipsQ = query(collection(db, 'payroll_slips'), where('year', '==', selectedYear));
        const slipsSnap = await getDocs(slipsQ);
        if (isCancelled) return;

        const confirmedSlips: PayrollSlip[] = [];
        let maxConfirmedMonth = 0;

        slipsSnap.forEach((docSnap) => {
          const data = docSnap.data() as PayrollSlip;
          if (data && data.status === 'confirmed') {
            const m = getMonthNumberFromCycleKey(data.cycleKey);
            if (m !== null && m > maxConfirmedMonth) {
              maxConfirmedMonth = m;
            }
            confirmedSlips.push({
              ...data,
              id: docSnap.id,
            });
          }
        });

        // ตั้งค่า default "ถึงเดือน" = เดือนล่าสุดที่มีสลิป confirmed เมื่อโหลดปีนั้นครั้งแรกหรือเปลี่ยนปี
        if (syncedYearForDefaultMonthRef.current !== selectedYear) {
          syncedYearForDefaultMonthRef.current = selectedYear;
          if (maxConfirmedMonth >= 1 && maxConfirmedMonth <= 12) {
            setSelectedToMonth(maxConfirmedMonth);
          } else {
            const now = new Date();
            setSelectedToMonth(selectedYear === now.getFullYear() ? now.getMonth() + 1 : 12);
          }
        }

        // จัดกลุ่มสลิป confirmed ตามพนักงาน + เดือนของรอบ (ใช้ month จาก cycleKey แบบเดียวกับรายงานสรุปรอบ)
        const slipsByEmpAndMonth = new Map<string, Map<number, PayrollSlip[]>>();
        const allSlipsByEmp = new Map<string, PayrollSlip[]>();

        confirmedSlips.forEach((slip) => {
          const empId = slip.employeeId;
          if (!allSlipsByEmp.has(empId)) {
            allSlipsByEmp.set(empId, []);
          }
          allSlipsByEmp.get(empId)!.push(slip);

          const m = getMonthNumberFromCycleKey(slip.cycleKey);
          if (m === null) return;
          if (!slipsByEmpAndMonth.has(empId)) {
            slipsByEmpAndMonth.set(empId, new Map());
          }
          const monthMap = slipsByEmpAndMonth.get(empId)!;
          if (!monthMap.has(m)) {
            monthMap.set(m, []);
          }
          monthMap.get(m)!.push(slip);
        });

        // เรียงตามรายชื่อใน HR (visibleEmployees) เป็นหลัก
        const orderedEmployees = [...visibleEmployees];

        // ดึง tax_certificates/{year}_{uid} และ hr_private/{uid} ของพนักงานแต่ละคน (อ่านอย่างเดียว)
        const records = await Promise.all(
          orderedEmployees.map(async (emp) => {
            const prof = profiles[emp.uid] || getDefaultHRProfile(emp.name);
            const empAllSlips = allSlipsByEmp.get(emp.uid) || [];
            const fallbackName = (
              prof.fullName ||
              empAllSlips[0]?.snapshot?.fullName ||
              empAllSlips[0]?.employeeName ||
              emp.name ||
              emp.uid
            ).trim();

            const [certSnap, privData] = await Promise.all([
              getDoc(doc(db, 'tax_certificates', `${selectedYear}_${emp.uid}`)),
              fetchHRPrivateEmployee(emp.uid, fallbackName),
            ]);

            const certData = certSnap.exists() ? (certSnap.data() as TaxCertificateDoc) : null;
            const openingIncome = round2(Math.max(0, Number(certData?.openingIncome) || 0));
            const openingSso = round2(Math.max(0, Number(certData?.openingSso) || 0));
            const openingTax = round2(Math.max(0, Number(certData?.openingTax) || 0));

            // คำนวณยอดรวมทั้งปีใน 50 ทวิ (ยอดยกมา + สลิป confirmed ทั้งปีของคนนั้น)
            let fullYearSlipIncome = 0;
            let fullYearSlipSso = 0;
            let fullYearSlipTax = 0;
            empAllSlips.forEach((s) => {
              fullYearSlipIncome = round2(fullYearSlipIncome + (Number(s.totalEarnings) || 0));
              fullYearSlipSso = round2(fullYearSlipSso + (Number(s.ssoAmount) || 0));
              fullYearSlipTax = round2(fullYearSlipTax + (Number(s.withholdingTax) || 0));
            });

            const cert50TawiFullYearIncome = round2(openingIncome + fullYearSlipIncome);
            const cert50TawiFullYearSso = round2(openingSso + fullYearSlipSso);
            const cert50TawiFullYearTax = round2(openingTax + fullYearSlipTax);

            // สร้างข้อมูลรายเดือน 1..12 (เดือนที่ไม่มีสลิป จะเป็น undefined เพื่อเว้นว่าง)
            const empMonthMap = slipsByEmpAndMonth.get(emp.uid);
            const monthsMap: Record<number, AnnualMonthCellData | undefined> = {};
            let latestConfirmedMonth = 0;

            for (let m = 1; m <= 12; m++) {
              const monthSlips = empMonthMap?.get(m);
              if (!monthSlips || monthSlips.length === 0) {
                monthsMap[m] = undefined;
                continue;
              }

              if (m > latestConfirmedMonth) {
                latestConfirmedMonth = m;
              }

              let salary = 0;
              let otRegular = 0;
              let otHolidayRed = 0;
              let otherEarnings = 0;
              const earningByItemId: Record<string, number> = {};
              let totalEarnings = 0;
              let ssoAmount = 0;
              let withholdingTax = 0;

              monthSlips.forEach((slip) => {
                salary = round2(salary + (Number(slip.salary) || 0));

                const amtGreen = Number(slip.otLines?.holiday_after_hours?.amount) || 0;
                const amtBlue = Number(slip.otLines?.workday?.amount) || 0;
                const amtUnspecified = Number(slip.otLines?.unspecified?.amount) || 0;
                otRegular = round2(otRegular + amtGreen + amtBlue + amtUnspecified);

                const amtRed = Number(slip.otLines?.holiday_in_hours?.amount) || 0;
                otHolidayRed = round2(otHolidayRed + amtRed);

                (slip.items || []).forEach((it) => {
                  if (!it || it.type !== 'earning') return;
                  const amt = round2(Number(it.amount) || 0);
                  otherEarnings = round2(otherEarnings + amt);
                  if (it.id) {
                    earningByItemId[it.id] = round2((earningByItemId[it.id] || 0) + amt);
                  }
                });

                totalEarnings = round2(totalEarnings + (Number(slip.totalEarnings) || 0));
                ssoAmount = round2(ssoAmount + (Number(slip.ssoAmount) || 0));
                withholdingTax = round2(withholdingTax + (Number(slip.withholdingTax) || 0));
              });

              const netPayBeforeAdvance = round2(totalEarnings - ssoAmount - withholdingTax);

              monthsMap[m] = {
                salary,
                otRegular,
                otHolidayRed,
                otherEarnings,
                earningByItemId,
                totalEarnings,
                ssoAmount,
                withholdingTax,
                netPayBeforeAdvance,
              };
            }

            const rawCitizenId = (privData.ssoNumber || '').trim();
            const maskedCitizenId = rawCitizenId ? maskSensitiveNumber(rawCitizenId) : '-';

            return {
              uid: emp.uid,
              fullName: fallbackName,
              rawCitizenId,
              maskedCitizenId,
              openingIncome,
              openingSso,
              openingTax,
              has50TawiDoc: certData !== null,
              latestConfirmedMonth,
              cert50TawiFullYearIncome,
              cert50TawiFullYearSso,
              cert50TawiFullYearTax,
              monthsMap,
            } as AnnualEmployeeLoadedRecord;
          })
        );

        if (isCancelled) return;
        setConfirmedSlipsInYear(confirmedSlips);
        setLoadedRecords(records);
      } catch (err: any) {
        console.error('Error loading annual payroll summary report:', err);
        if (!isCancelled) {
          setLoadError('ไม่สามารถดึงข้อมูลรายงานสรุปรายปีได้ กรุณากดโหลดใหม่');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadAnnualSummaryData();
    return () => {
      isCancelled = true;
    };
  }, [isHrUnlocked, selectedYear, visibleEmployees, profiles, reloadTrigger, localReloadCount]);

  const activeMonths = useMemo(() => {
    const arr: number[] = [];
    for (let m = 1; m <= selectedToMonth; m++) {
      arr.push(m);
    }
    return arr;
  }, [selectedToMonth]);

  // คำนวณแต่ละแถวตามช่วงเดือน ม.ค. ถึงเดือนที่เลือก + ตรวจสอบกับ 50 ทวิ
  const computedRows = useMemo<AnnualEmployeeComputedRow[]>(() => {
    return loadedRecords.map((rec, idx) => {
      let sumMonthsIncome = 0;
      let sumMonthsSso = 0;
      let sumMonthsTax = 0;

      for (let m = 1; m <= selectedToMonth; m++) {
        const cell = rec.monthsMap[m];
        if (cell) {
          sumMonthsIncome = round2(sumMonthsIncome + cell.totalEarnings);
          sumMonthsSso = round2(sumMonthsSso + cell.ssoAmount);
          sumMonthsTax = round2(sumMonthsTax + cell.withholdingTax);
        }
      }

      const annualTotalIncome = round2(rec.openingIncome + sumMonthsIncome);
      const annualTotalSso = round2(rec.openingSso + sumMonthsSso);
      const annualTotalTax = round2(rec.openingTax + sumMonthsTax);

      const mismatchReasons: string[] = [];
      // ตรวจเทียบ 50 ทวิ เฉพาะเมื่อ selectedToMonth >= เดือนล่าสุดที่คนนั้นมีสลิป confirmed ในปีนั้น
      if (rec.has50TawiDoc && selectedToMonth >= rec.latestConfirmedMonth) {
        if (Math.abs(annualTotalIncome - rec.cert50TawiFullYearIncome) > 0.01) {
          mismatchReasons.push(
            `รวมเงินได้ทั้งปี (${formatReportMoney(annualTotalIncome)}) ไม่ตรงกับ 50 ทวิ (${formatReportMoney(rec.cert50TawiFullYearIncome)})`
          );
        }
        if (Math.abs(annualTotalSso - rec.cert50TawiFullYearSso) > 0.01) {
          mismatchReasons.push(
            `รวมประกันสังคมทั้งปี (${formatReportMoney(annualTotalSso)}) ไม่ตรงกับ 50 ทวิ (${formatReportMoney(rec.cert50TawiFullYearSso)})`
          );
        }
        if (Math.abs(annualTotalTax - rec.cert50TawiFullYearTax) > 0.01) {
          mismatchReasons.push(
            `รวมหักภาษีทั้งปี (${formatReportMoney(annualTotalTax)}) ไม่ตรงกับ 50 ทวิ (${formatReportMoney(rec.cert50TawiFullYearTax)})`
          );
        }
      }

      return {
        seq: idx + 1,
        uid: rec.uid,
        fullName: rec.fullName,
        rawCitizenId: rec.rawCitizenId,
        maskedCitizenId: rec.maskedCitizenId,
        openingIncome: rec.openingIncome,
        openingSso: rec.openingSso,
        openingTax: rec.openingTax,
        monthsMap: rec.monthsMap,
        annualTotalIncome,
        annualTotalSso,
        annualTotalTax,
        has50TawiDoc: rec.has50TawiDoc,
        is50TawiMatched: mismatchReasons.length === 0,
        mismatchReasons,
      };
    });
  }, [loadedRecords, selectedToMonth]);

  const isSelectedBeforeLatestConfirmedMonth = useMemo(() => {
    return loadedRecords.some(
      (rec) => rec.latestConfirmedMonth > 0 && selectedToMonth < rec.latestConfirmedMonth
    );
  }, [loadedRecords, selectedToMonth]);

  const mismatchedRows = useMemo(
    () => computedRows.filter((r) => !r.is50TawiMatched),
    [computedRows]
  );

  // สำหรับ Excel: แยก "เงินได้อื่น" ออกเป็นคอลัมน์ตามชื่อ payItem จริงที่มีในปีนั้น เฉพาะเดือนที่มีคนได้รายการนั้น (amount > 0)
  const excelEarningColumnsByMonth = useMemo(() => {
    // รวบรวม metadata ของ earning payItems ทั้งหมดในระบบ + ที่ปรากฏในสลิปปีนั้น
    const metaById = new Map<string, { id: string; name: string }>();
    const orderedIds: string[] = [];

    (settings.payItems || []).forEach((def) => {
      if (def.type === 'earning') {
        metaById.set(def.id, { id: def.id, name: def.name });
        orderedIds.push(def.id);
      }
    });

    confirmedSlipsInYear.forEach((slip) => {
      (slip.items || []).forEach((it) => {
        if (!it || it.type !== 'earning' || !it.id) return;
        if (!metaById.has(it.id)) {
          metaById.set(it.id, { id: it.id, name: it.name || it.id });
          orderedIds.push(it.id);
        }
      });
    });

    const byMonth: Record<number, Array<{ id: string; name: string }>> = {};
    for (let m = 1; m <= 12; m++) {
      const usedInMonth = new Set<string>();
      computedRows.forEach((row) => {
        const mCell = row.monthsMap[m];
        if (!mCell) return;
        Object.entries(mCell.earningByItemId).forEach(([itemId, amt]) => {
          if (round2(Number(amt) || 0) > 0) {
            usedInMonth.add(itemId);
          }
        });
      });

      byMonth[m] = orderedIds
        .filter((id) => usedInMonth.has(id))
        .map((id) => metaById.get(id)!);
    }

    return byMonth;
  }, [settings.payItems, confirmedSlipsInYear, computedRows]);

  // คำนวณแถวล่าง "ยอดรวมสุทธิ" ทุกคอลัมน์
  const footerTotals = useMemo(() => {
    let openingIncome = 0;
    let openingSso = 0;
    let openingTax = 0;

    const monthsTotals: Record<
      number,
      {
        hasAnySlip: boolean;
        salary: number;
        otRegular: number;
        otHolidayRed: number;
        otherEarnings: number;
        earningByItemId: Record<string, number>;
        totalEarnings: number;
        ssoAmount: number;
        withholdingTax: number;
        netPayBeforeAdvance: number;
      }
    > = {};

    for (let m = 1; m <= 12; m++) {
      monthsTotals[m] = {
        hasAnySlip: false,
        salary: 0,
        otRegular: 0,
        otHolidayRed: 0,
        otherEarnings: 0,
        earningByItemId: {},
        totalEarnings: 0,
        ssoAmount: 0,
        withholdingTax: 0,
        netPayBeforeAdvance: 0,
      };
    }

    let annualTotalIncome = 0;
    let annualTotalSso = 0;
    let annualTotalTax = 0;

    computedRows.forEach((r) => {
      openingIncome = round2(openingIncome + r.openingIncome);
      openingSso = round2(openingSso + r.openingSso);
      openingTax = round2(openingTax + r.openingTax);

      for (let m = 1; m <= 12; m++) {
        const cell = r.monthsMap[m];
        if (!cell) continue;
        const mt = monthsTotals[m];
        mt.hasAnySlip = true;
        mt.salary = round2(mt.salary + cell.salary);
        mt.otRegular = round2(mt.otRegular + cell.otRegular);
        mt.otHolidayRed = round2(mt.otHolidayRed + cell.otHolidayRed);
        mt.otherEarnings = round2(mt.otherEarnings + cell.otherEarnings);
        Object.entries(cell.earningByItemId).forEach(([itemId, amt]) => {
          mt.earningByItemId[itemId] = round2((mt.earningByItemId[itemId] || 0) + amt);
        });
        mt.totalEarnings = round2(mt.totalEarnings + cell.totalEarnings);
        mt.ssoAmount = round2(mt.ssoAmount + cell.ssoAmount);
        mt.withholdingTax = round2(mt.withholdingTax + cell.withholdingTax);
        mt.netPayBeforeAdvance = round2(mt.netPayBeforeAdvance + cell.netPayBeforeAdvance);
      }

      annualTotalIncome = round2(annualTotalIncome + r.annualTotalIncome);
      annualTotalSso = round2(annualTotalSso + r.annualTotalSso);
      annualTotalTax = round2(annualTotalTax + r.annualTotalTax);
    });

    return {
      openingIncome,
      openingSso,
      openingTax,
      monthsTotals,
      annualTotalIncome,
      annualTotalSso,
      annualTotalTax,
    };
  }, [computedRows]);

  // 3) ดาวน์โหลด Excel (ExcelJS สไตล์เดียวกับรายงานสรุปรอบ)
  const handleDownloadAnnualExcel = async () => {
    if (computedRows.length === 0) return;

    setExportError(null);
    let ExcelJSMod: typeof ExcelJS;
    try {
      ExcelJSMod = await loadExcelJS();
    } catch {
      setExportError(TOOL_LOAD_ERROR_MESSAGE);
      return;
    }

    try {

    const yearBE = selectedYear + 543;
    const toMonthShort = THAI_SHORT_MONTHS[selectedToMonth - 1] || '';
    const toMonthFull = THAI_FULL_MONTHS[selectedToMonth - 1] || '';
    const legalName = (
      settings.legalCompanyName ||
      settings.companyName ||
      'Thunder Cloud'
    ).trim();

    // สร้างโครงสร้างคอลัมน์ทั้งหมดใน Excel
    type ExcelColMeta = {
      colIndex: number; // 1-based
      topHeader: string;
      subHeader: string;
      isVerticalMerge: boolean; // ลำดับ, ชื่อ-สกุล, เลขบัตรประชาชน
      isHighlightYellow: boolean; // รวมเงินได้ (ยื่น ภงด.1) และ รวมทั้งปี
      kind: 'seq' | 'name' | 'citizenId' | 'money';
      width: number;
      getValue: (row: AnnualEmployeeComputedRow) => string | number | null;
      getTotalValue: () => string | number | null;
    };

    const cols: ExcelColMeta[] = [];
    const pushCol = (meta: Omit<ExcelColMeta, 'colIndex'>) => {
      cols.push({ ...meta, colIndex: cols.length + 1 });
    };

    // คอลัมน์ซ้าย 1..3
    pushCol({
      topHeader: 'ลำดับ',
      subHeader: 'ลำดับ',
      isVerticalMerge: true,
      isHighlightYellow: false,
      kind: 'seq',
      width: 8,
      getValue: (r) => r.seq,
      getTotalValue: () => 'ยอดรวมสุทธิ',
    });
    pushCol({
      topHeader: 'ชื่อ-สกุล',
      subHeader: 'ชื่อ-สกุล',
      isVerticalMerge: true,
      isHighlightYellow: false,
      kind: 'name',
      width: 28,
      getValue: (r) => r.fullName,
      getTotalValue: () => '',
    });
    pushCol({
      topHeader: 'เลขบัตรประชาชน',
      subHeader: 'เลขบัตรประชาชน',
      isVerticalMerge: true,
      isHighlightYellow: false,
      kind: 'citizenId',
      width: 20,
      getValue: (r) => String(r.rawCitizenId || ''),
      getTotalValue: () => '',
    });

    // ยอดยกมา (ก่อนเข้าระบบ): เงินได้ | ประกันสังคม | ภาษี
    const openingTopLabel = 'ยอดยกมา (ก่อนเข้าระบบ)';
    pushCol({
      topHeader: openingTopLabel,
      subHeader: 'เงินได้',
      isVerticalMerge: false,
      isHighlightYellow: false,
      kind: 'money',
      width: 15,
      getValue: (r) => round2(r.openingIncome),
      getTotalValue: () => round2(footerTotals.openingIncome),
    });
    pushCol({
      topHeader: openingTopLabel,
      subHeader: 'ประกันสังคม',
      isVerticalMerge: false,
      isHighlightYellow: false,
      kind: 'money',
      width: 14,
      getValue: (r) => round2(r.openingSso),
      getTotalValue: () => round2(footerTotals.openingSso),
    });
    pushCol({
      topHeader: openingTopLabel,
      subHeader: 'ภาษี',
      isVerticalMerge: false,
      isHighlightYellow: false,
      kind: 'money',
      width: 14,
      getValue: (r) => round2(r.openingTax),
      getTotalValue: () => round2(footerTotals.openingTax),
    });

    // แต่ละเดือน (ม.ค. ถึงเดือนที่เลือก)
    for (let m = 1; m <= selectedToMonth; m++) {
      const monthTopLabel = `${THAI_FULL_MONTHS[m - 1]} ${yearBE}`;
      const monthEarnCols = excelEarningColumnsByMonth[m] || [];

      pushCol({
        topHeader: monthTopLabel,
        subHeader: 'ฐานเงินเดือน',
        isVerticalMerge: false,
        isHighlightYellow: false,
        kind: 'money',
        width: 15,
        getValue: (r) => {
          const c = r.monthsMap[m];
          return c ? round2(c.salary) : null;
        },
        getTotalValue: () => {
          const mt = footerTotals.monthsTotals[m];
          return mt.hasAnySlip ? round2(mt.salary) : null;
        },
      });

      pushCol({
        topHeader: monthTopLabel,
        subHeader: 'ค่าล่วงเวลา',
        isVerticalMerge: false,
        isHighlightYellow: false,
        kind: 'money',
        width: 14,
        getValue: (r) => {
          const c = r.monthsMap[m];
          return c ? round2(c.otRegular) : null;
        },
        getTotalValue: () => {
          const mt = footerTotals.monthsTotals[m];
          return mt.hasAnySlip ? round2(mt.otRegular) : null;
        },
      });

      pushCol({
        topHeader: monthTopLabel,
        subHeader: 'ทำงานวันหยุด',
        isVerticalMerge: false,
        isHighlightYellow: false,
        kind: 'money',
        width: 14,
        getValue: (r) => {
          const c = r.monthsMap[m];
          return c ? round2(c.otHolidayRed) : null;
        },
        getTotalValue: () => {
          const mt = footerTotals.monthsTotals[m];
          return mt.hasAnySlip ? round2(mt.otHolidayRed) : null;
        },
      });

      // แยก "เงินได้อื่น" ออกเป็นคอลัมน์ตามชื่อ payItem จริงที่มีในปีนั้น เฉพาะเดือนที่มีคนได้รายการนั้น
      monthEarnCols.forEach((earnCol) => {
        pushCol({
          topHeader: monthTopLabel,
          subHeader: earnCol.name,
          isVerticalMerge: false,
          isHighlightYellow: false,
          kind: 'money',
          width: 14,
          getValue: (r) => {
            const c = r.monthsMap[m];
            return c ? round2(c.earningByItemId[earnCol.id] || 0) : null;
          },
          getTotalValue: () => {
            const mt = footerTotals.monthsTotals[m];
            return mt.hasAnySlip ? round2(mt.earningByItemId[earnCol.id] || 0) : null;
          },
        });
      });

      pushCol({
        topHeader: monthTopLabel,
        subHeader: 'รวมเงินได้ (ยื่น ภงด.1)',
        isVerticalMerge: false,
        isHighlightYellow: true,
        kind: 'money',
        width: 16,
        getValue: (r) => {
          const c = r.monthsMap[m];
          return c ? round2(c.totalEarnings) : null;
        },
        getTotalValue: () => {
          const mt = footerTotals.monthsTotals[m];
          return mt.hasAnySlip ? round2(mt.totalEarnings) : null;
        },
      });

      pushCol({
        topHeader: monthTopLabel,
        subHeader: 'ประกันสังคม',
        isVerticalMerge: false,
        isHighlightYellow: false,
        kind: 'money',
        width: 14,
        getValue: (r) => {
          const c = r.monthsMap[m];
          return c ? round2(c.ssoAmount) : null;
        },
        getTotalValue: () => {
          const mt = footerTotals.monthsTotals[m];
          return mt.hasAnySlip ? round2(mt.ssoAmount) : null;
        },
      });

      pushCol({
        topHeader: monthTopLabel,
        subHeader: 'หักภาษี ณ ที่จ่าย',
        isVerticalMerge: false,
        isHighlightYellow: false,
        kind: 'money',
        width: 14,
        getValue: (r) => {
          const c = r.monthsMap[m];
          return c ? round2(c.withholdingTax) : null;
        },
        getTotalValue: () => {
          const mt = footerTotals.monthsTotals[m];
          return mt.hasAnySlip ? round2(mt.withholdingTax) : null;
        },
      });

      pushCol({
        topHeader: monthTopLabel,
        subHeader: 'รายรับสุทธิ',
        isVerticalMerge: false,
        isHighlightYellow: false,
        kind: 'money',
        width: 15,
        getValue: (r) => {
          const c = r.monthsMap[m];
          return c ? round2(c.netPayBeforeAdvance) : null;
        },
        getTotalValue: () => {
          const mt = footerTotals.monthsTotals[m];
          return mt.hasAnySlip ? round2(mt.netPayBeforeAdvance) : null;
        },
      });
    }

    // ขวาสุด "รวมทั้งปี": รวมเงินได้ ยื่น ภงด.1 | ประกันสังคม | หักภาษี ณ ที่จ่าย
    const annualTopLabel = 'รวมทั้งปี';
    pushCol({
      topHeader: annualTopLabel,
      subHeader: 'รวมเงินได้ ยื่น ภงด.1',
      isVerticalMerge: false,
      isHighlightYellow: true,
      kind: 'money',
      width: 17,
      getValue: (r) => round2(r.annualTotalIncome),
      getTotalValue: () => round2(footerTotals.annualTotalIncome),
    });
    pushCol({
      topHeader: annualTopLabel,
      subHeader: 'ประกันสังคม',
      isVerticalMerge: false,
      isHighlightYellow: true,
      kind: 'money',
      width: 15,
      getValue: (r) => round2(r.annualTotalSso),
      getTotalValue: () => round2(footerTotals.annualTotalSso),
    });
    pushCol({
      topHeader: annualTopLabel,
      subHeader: 'หักภาษี ณ ที่จ่าย',
      isVerticalMerge: false,
      isHighlightYellow: true,
      kind: 'money',
      width: 15,
      getValue: (r) => round2(r.annualTotalTax),
      getTotalValue: () => round2(footerTotals.annualTotalTax),
    });

    const totalCols = cols.length;
    const workbook = new ExcelJSMod.Workbook();
    // freeze ที่คอลัมน์ชื่อ (xSplit: 2) + แถวหัวตาราง (ySplit: 5), A4 แนวนอน fitToWidth 1
    const ws = workbook.addWorksheet('สรุปรายปี', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 5 }],
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: {
          left: 0.25,
          right: 0.25,
          top: 0.5,
          bottom: 0.5,
          header: 0.3,
          footer: 0.3,
        },
      },
    });

    ws.columns = cols.map((c) => ({ width: c.width }));

    // แถว 1: หัวกระดาษ ชื่อบริษัท (legalCompanyName)
    const row1 = ws.getRow(1);
    row1.getCell(1).value = legalName;
    ws.mergeCells(1, 1, 1, totalCols);
    row1.height = 26;
    row1.getCell(1).font = { name: 'Tahoma', size: 15, bold: true };
    row1.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

    // แถว 2: "ข้อมูลจ่ายพนักงาน ประจำปี {ปี พ.ศ.} (ม.ค. – {เดือนที่เลือก})"
    const row2 = ws.getRow(2);
    row2.getCell(1).value = `ข้อมูลจ่ายพนักงาน ประจำปี ${yearBE} (ม.ค. – ${toMonthShort})`;
    ws.mergeCells(2, 1, 2, totalCols);
    row2.height = 24;
    row2.getCell(1).font = { name: 'Tahoma', size: 13, bold: true };
    row2.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

    // แถว 3: เว้นว่าง
    ws.getRow(3).values = [];

    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      right: { style: 'thin', color: { argb: 'FFBFBFBF' } },
    };

    const moneyNumFmt = '#,##0.00;-#,##0.00;"-"';

    // แถว 4 และ 5: หัวตาราง 2 ชั้น (#23AEE7 ตัวขาวหนา)
    const headerRow1 = ws.getRow(4);
    const headerRow2 = ws.getRow(5);
    headerRow1.height = 26;
    headerRow2.height = 34;

    cols.forEach((c) => {
      const cell1 = headerRow1.getCell(c.colIndex);
      const cell2 = headerRow2.getCell(c.colIndex);

      cell1.value = c.topHeader;
      cell2.value = c.subHeader;

      [cell1, cell2].forEach((cell) => {
        cell.font = {
          name: 'Tahoma',
          size: 11,
          bold: true,
          color: { argb: 'FFFFFFFF' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FF23AEE7' },
        };
        cell.alignment = {
          horizontal: 'center',
          vertical: 'middle',
          wrapText: true,
        };
        cell.border = thinBorder;
      });
    });

    // Merge หัวตาราง:
    // 1) คอลัมน์ซ้าย 1..3 merge แนวตั้ง (row 4..5)
    cols.forEach((c) => {
      if (c.isVerticalMerge) {
        ws.mergeCells(4, c.colIndex, 5, c.colIndex);
      }
    });

    // 2) คอลัมน์กลุ่ม (ยอดยกมา, แต่ละเดือน, รวมทั้งปี) merge แนวนอนบนแถว 4
    let groupStartCol = 4;
    while (groupStartCol <= totalCols) {
      const groupTitle = cols[groupStartCol - 1].topHeader;
      let groupEndCol = groupStartCol;
      while (
        groupEndCol + 1 <= totalCols &&
        cols[groupEndCol].topHeader === groupTitle &&
        !cols[groupEndCol].isVerticalMerge
      ) {
        groupEndCol++;
      }
      if (groupEndCol > groupStartCol) {
        ws.mergeCells(4, groupStartCol, 4, groupEndCol);
      }
      groupStartCol = groupEndCol + 1;
    }

    // แถว 6 เป็นต้นไป: ข้อมูลพนักงานแต่ละคน
    const dataStartRow = 6;
    computedRows.forEach((r, rowIdx) => {
      const excelRowNum = dataStartRow + rowIdx;
      const row = ws.getRow(excelRowNum);

      cols.forEach((colMeta) => {
        const cell = row.getCell(colMeta.colIndex);
        const val = colMeta.getValue(r);

        if (colMeta.kind === 'citizenId') {
          // เลขบัตรประชาชนใน Excel แสดงเต็ม (เป็น text ห้ามกลายเป็นตัวเลขวิทยาศาสตร์)
          cell.value = val ? String(val) : '';
          cell.numFmt = '@';
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (colMeta.kind === 'seq') {
          cell.value = val;
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (colMeta.kind === 'name') {
          cell.value = val ? String(val) : '';
          cell.numFmt = '@';
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        } else {
          // money: เดือนที่ไม่มีสลิปให้เว้นว่าง (ไม่ใส่ 0)
          if (val === null || val === undefined) {
            cell.value = null;
          } else {
            cell.value = round2(Number(val) || 0);
            cell.numFmt = moneyNumFmt;
          }
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
        }

        cell.border = thinBorder;
        cell.font = {
          name: 'Tahoma',
          size: 11,
          bold: colMeta.isHighlightYellow,
        };

        if (!r.is50TawiMatched) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFDE2E2' },
          };
        } else if (colMeta.isHighlightYellow) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFFF4CC' },
          };
        } else if (rowIdx % 2 === 1) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF2F9FD' },
          };
        }
      });
    });

    // แถวล่าง "ยอดรวมสุทธิ" (#E7E6E6 เส้นบนคู่)
    const totalExcelRowNum = dataStartRow + computedRows.length;
    const totalRow = ws.getRow(totalExcelRowNum);
    totalRow.height = 24;

    cols.forEach((colMeta) => {
      const cell = totalRow.getCell(colMeta.colIndex);
      const val = colMeta.getTotalValue();

      if (colMeta.colIndex <= 3) {
        cell.value = colMeta.colIndex === 1 ? 'ยอดรวมสุทธิ' : '';
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else {
        if (val === null || val === undefined) {
          cell.value = null;
        } else {
          cell.value = round2(Number(val) || 0);
          cell.numFmt = moneyNumFmt;
        }
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }

      cell.font = {
        name: 'Tahoma',
        size: 11,
        bold: true,
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE7E6E6' },
      };
      cell.border = {
        top: { style: 'double', color: { argb: 'FF595959' } },
        left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        right: { style: 'thin', color: { argb: 'FFBFBFBF' } },
      };
    });

    ws.mergeCells(totalExcelRowNum, 1, totalExcelRowNum, 3);

    // ใต้ตาราง: กล่องสรุป "หักภาษีรวม / หักประกันสังคมรวม / รวมรายได้ยื่น ภงด.1" และช่องลงชื่อ "ผู้จัดทำ" "ผู้อนุมัติ"
    const summaryStartRow = totalExcelRowNum + 2;

    const summaryHeaderRow = ws.getRow(summaryStartRow);
    summaryHeaderRow.height = 22;
    ws.mergeCells(summaryStartRow, 2, summaryStartRow, 3);
    const sumHeaderCell = summaryHeaderRow.getCell(2);
    sumHeaderCell.value = `สรุปยอดรวมทั้งปี (ม.ค. – ${toMonthShort} ${yearBE})`;
    sumHeaderCell.font = { name: 'Tahoma', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    sumHeaderCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF23AEE7' },
    };
    sumHeaderCell.alignment = { horizontal: 'center', vertical: 'middle' };
    summaryHeaderRow.getCell(2).border = thinBorder;
    summaryHeaderRow.getCell(3).border = thinBorder;

    const summaryItems: Array<{ label: string; amount: number; highlight?: boolean }> = [
      { label: 'หักภาษีรวม', amount: round2(footerTotals.annualTotalTax) },
      { label: 'หักประกันสังคมรวม', amount: round2(footerTotals.annualTotalSso) },
      {
        label: 'รวมรายได้ยื่น ภงด.1',
        amount: round2(footerTotals.annualTotalIncome),
        highlight: true,
      },
    ];

    summaryItems.forEach((item, idx) => {
      const rNum = summaryStartRow + 1 + idx;
      const r = ws.getRow(rNum);
      r.height = 22;
      const lblCell = r.getCell(2);
      const valCell = r.getCell(3);

      lblCell.value = item.label;
      lblCell.font = { name: 'Tahoma', size: 11, bold: true };
      lblCell.alignment = { horizontal: 'left', vertical: 'middle' };
      lblCell.border = thinBorder;

      valCell.value = item.amount;
      valCell.numFmt = moneyNumFmt;
      valCell.font = { name: 'Tahoma', size: 11, bold: true };
      valCell.alignment = { horizontal: 'right', vertical: 'middle' };
      valCell.border = thinBorder;

      const bgColor = item.highlight ? 'FFFFF4CC' : 'FFF2F9FD';
      lblCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } };
      valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } };
    });

    // ช่องลงชื่อ "ผู้จัดทำ" และ "ผู้อนุมัติ"
    const signRow1 = ws.getRow(summaryStartRow + 1);
    const signRow2 = ws.getRow(summaryStartRow + 2);
    const signRow3 = ws.getRow(summaryStartRow + 3);

    ws.mergeCells(summaryStartRow + 1, 5, summaryStartRow + 1, 7);
    ws.mergeCells(summaryStartRow + 2, 5, summaryStartRow + 2, 7);
    ws.mergeCells(summaryStartRow + 3, 5, summaryStartRow + 3, 7);

    signRow1.getCell(5).value = 'ผู้จัดทำ .........................................................';
    signRow2.getCell(5).value = '(                                                         )';
    signRow3.getCell(5).value = 'วันที่ ........../........../..........';

    ws.mergeCells(summaryStartRow + 1, 9, summaryStartRow + 1, 11);
    ws.mergeCells(summaryStartRow + 2, 9, summaryStartRow + 2, 11);
    ws.mergeCells(summaryStartRow + 3, 9, summaryStartRow + 3, 11);

    signRow1.getCell(9).value = 'ผู้อนุมัติ .........................................................';
    signRow2.getCell(9).value = '(                                                         )';
    signRow3.getCell(9).value = 'วันที่ ........../........../..........';

    [signRow1, signRow2, signRow3].forEach((sr) => {
      [5, 9].forEach((cIdx) => {
        const cell = sr.getCell(cIdx);
        cell.font = { name: 'Tahoma', size: 11, bold: false };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      });
    });

    // ชื่อไฟล์: รายงานสรุปเงินเดือน-ประกันสังคม-ภงด1_ปี{พ.ศ.}_ถึง{เดือน}.xlsx
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const fileName = `รายงานสรุปเงินเดือน-ประกันสังคม-ภงด1_ปี${yearBE}_ถึง${toMonthFull}.xlsx`;
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Error exporting annual summary Excel:', err);
      setExportError(TOOL_LOAD_ERROR_MESSAGE);
    }
  };

  const yearBE = selectedYear + 543;
  const toMonthShort = THAI_SHORT_MONTHS[selectedToMonth - 1] || '';
  const legalCompanyDisplay = (
    settings.legalCompanyName ||
    settings.companyName ||
    'Thunder Cloud'
  ).trim();

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden space-y-4 p-4 sm:p-5">
      {/* Header & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              ข้อมูลจ่ายพนักงาน ประจำปี {yearBE} (ม.ค. – {toMonthShort})
            </span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            บริษัท: <strong>{legalCompanyDisplay}</strong> • สรุปรายปี (ภงด.1 / ประกันสังคม) เฉพาะสลิปที่ยืนยันแล้ว (อ่านอย่างเดียว)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* ตัวเลือกปีภาษี */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">ปีภาษี:</span>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white cursor-pointer"
            >
              {availableTaxYears.map((y) => (
                <option key={y} value={y}>
                  พ.ศ. {y + 543} (ค.ศ. {y})
                </option>
              ))}
            </select>
          </div>

          {/* ตัวเลือก "ถึงเดือน" */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">ถึงเดือน:</span>
            <select
              value={selectedToMonth}
              onChange={(e) => setSelectedToMonth(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white cursor-pointer"
            >
              {THAI_FULL_MONTHS.map((mName, idx) => (
                <option key={idx + 1} value={idx + 1}>
                  {mName} ({THAI_SHORT_MONTHS[idx]})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => setLocalReloadCount((c) => c + 1)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
            <span>รีเฟรช</span>
          </button>

          <button
            type="button"
            disabled={loading || Boolean(loadError) || computedRows.length === 0}
            onClick={handleDownloadAnnualExcel}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5" />
            <span>ดาวน์โหลด Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {exportError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{exportError}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportError(null)}
            className="p-1 rounded-lg hover:bg-rose-200/50 dark:hover:bg-rose-900/50 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ข้อความเทาเล็กๆ ด้านบนตารางเมื่อเลือกเดือนก่อนหน้าเดือนล่าสุดที่มีสลิป */}
      {!loading && !loadError && isSelectedBeforeLatestConfirmedMonth && (
        <div className="text-xs text-slate-400 dark:text-slate-500">
          การตรวจเทียบกับ 50 ทวิ จะทำเมื่อเลือกถึงเดือนล่าสุดที่มีสลิป
        </div>
      )}

      {/* แจ้งเตือนกรณีมียอดรวมทั้งปีไม่ตรงกับเอกสาร 50 ทวิ (คลาดเกิน 0.01) */}
      {!loading && !loadError && mismatchedRows.length > 0 && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs space-y-1.5">
          <div className="font-bold flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>
              พบพนักงานที่มียอดรวมทั้งปี (ม.ค. – {toMonthShort}) ไม่ตรงกับเอกสาร 50 ทวิ จำนวน{' '}
              {mismatchedRows.length} คน (แถวที่ไฮไลต์สีแดง):
            </span>
          </div>
          <ul className="list-disc pl-8 space-y-1 text-[11px] font-semibold">
            {mismatchedRows.map((r) => (
              <li key={r.uid}>
                <strong>{r.fullName}:</strong> {r.mismatchReasons.join(' | ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ตารางแสดงผล */}
      {loading ? (
        <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
          กำลังโหลดรายงานสรุปรายปี (ภงด.1/ประกันสังคม)...
        </div>
      ) : loadError ? (
        <div className="p-10 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
          <div className="text-sm font-bold text-rose-700 dark:text-rose-400">{loadError}</div>
          <button
            type="button"
            onClick={() => setLocalReloadCount((c) => c + 1)}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>โหลดใหม่</span>
          </button>
        </div>
      ) : computedRows.length === 0 ? (
        <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
          ไม่พบรายชื่อพนักงานในระบบ HR
        </div>
      ) : (
        <>
          <ScrollableTableContainer
            className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
            scrollClassName="max-h-[72vh] overflow-auto"
          >
            <table className="w-full border-collapse text-xs whitespace-nowrap">
              <thead>
                {/* หัวตารางชั้นบน (sticky ด้านบน + ชื่อ-สกุล sticky ซ้ายบน) */}
                <tr className="bg-sky-600 text-white font-bold border-b border-sky-500 h-9">
                  <th
                    rowSpan={2}
                    className="sticky top-0 z-20 bg-sky-600 px-2.5 py-2 text-center border-r border-sky-500 align-middle"
                  >
                    ลำดับ
                  </th>
                  <th
                    rowSpan={2}
                    className="sticky top-0 left-0 z-30 bg-sky-600 px-3 py-2 text-left border-r border-sky-500 min-w-[140px] sm:min-w-[170px] align-middle group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.35)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]"
                  >
                    ชื่อ-สกุล
                  </th>
                  <th
                    rowSpan={2}
                    className="sticky top-0 z-20 bg-sky-600 px-3 py-2 text-center border-r border-sky-500 min-w-[130px] align-middle"
                  >
                    เลขบัตรประชาชน
                  </th>
                  <th
                    colSpan={3}
                    className="sticky top-0 z-20 h-9 px-3 py-2 text-center border-r border-sky-500 bg-sky-700"
                  >
                    ยอดยกมา (ก่อนเข้าระบบ)
                  </th>
                  {activeMonths.map((m) => (
                    <th
                      key={`month-top-${m}`}
                      colSpan={8}
                      className="sticky top-0 z-20 h-9 bg-sky-600 px-3 py-2 text-center border-r border-sky-500"
                    >
                      เดือน{THAI_FULL_MONTHS[m - 1]} ({THAI_SHORT_MONTHS[m - 1]})
                    </th>
                  ))}
                  <th
                    colSpan={3}
                    className="sticky top-0 z-20 h-9 px-3 py-2 text-center bg-amber-600 text-white"
                  >
                    รวมทั้งปี
                  </th>
                </tr>

                {/* หัวตารางชั้นล่าง (sticky ต่อจากหัวเดือนด้านบน) */}
                <tr className="bg-sky-600 text-white font-bold border-b border-slate-200 dark:border-slate-700 text-[11px]">
                  {/* ยอดยกมา 3 ช่อง */}
                  <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-700">
                    เงินได้
                  </th>
                  <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-700">
                    ประกันสังคม
                  </th>
                  <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-700">
                    ภาษี
                  </th>

                  {/* แต่ละเดือน 8 ช่อง */}
                  {activeMonths.map((m) => (
                    <React.Fragment key={`month-sub-${m}`}>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-600">
                        ฐานเงินเดือน
                      </th>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-600">
                        ค่าล่วงเวลา
                      </th>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-600">
                        ทำงานวันหยุด
                      </th>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-600">
                        เงินได้อื่น
                      </th>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-amber-500 text-white">
                        รวมเงินได้ (ยื่น ภงด.1)
                      </th>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-600">
                        ประกันสังคม
                      </th>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-600">
                        หักภาษี ณ ที่จ่าย
                      </th>
                      <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-sky-500 bg-sky-600">
                        รายรับสุทธิ
                      </th>
                    </React.Fragment>
                  ))}

                  {/* รวมทั้งปี 3 ช่อง */}
                  <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-amber-500 bg-amber-600">
                    รวมเงินได้ ยื่น ภงด.1
                  </th>
                  <th className="sticky top-9 z-20 px-2.5 py-2 text-right border-r border-amber-500 bg-amber-600">
                    ประกันสังคม
                  </th>
                  <th className="sticky top-9 z-20 px-2.5 py-2 text-right bg-amber-600">
                    หักภาษี ณ ที่จ่าย
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                {computedRows.map((row, rowIdx) => (
                  <tr
                    key={row.uid}
                    className={clsx(
                      'transition group',
                      !row.is50TawiMatched
                        ? 'bg-rose-100/90 dark:bg-rose-950/60 text-rose-950 dark:text-rose-100 hover:bg-rose-200/70'
                        : rowIdx % 2 === 1
                        ? 'bg-sky-50/40 dark:bg-slate-800/30 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    )}
                  >
                    <td className="px-2.5 py-2.5 text-center font-mono border-r border-slate-100 dark:border-slate-800">
                      {row.seq}
                    </td>
                    <td
                      className={clsx(
                        'sticky left-0 z-10 px-3 py-2.5 text-left font-bold border-r border-slate-100 dark:border-slate-800 transition-colors group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]',
                        !row.is50TawiMatched
                          ? 'bg-rose-100 dark:bg-rose-950 group-hover:bg-rose-200 dark:group-hover:bg-rose-900'
                          : rowIdx % 2 === 1
                          ? 'bg-sky-50 dark:bg-slate-800 group-hover:bg-slate-100 dark:group-hover:bg-slate-700'
                          : 'bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800'
                      )}
                    >
                      <div>{row.fullName}</div>
                      {!row.is50TawiMatched && (
                        <div className="mt-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300 whitespace-normal max-w-xs">
                          {row.mismatchReasons.map((msg, i) => (
                            <div key={i}>• {msg}</div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono border-r border-slate-100 dark:border-slate-800">
                      {row.maskedCitizenId}
                    </td>

                    {/* ยอดยกมา: เงินได้ | ประกันสังคม | ภาษี */}
                    <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                      {formatReportMoney(row.openingIncome)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                      {formatReportMoney(row.openingSso)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                      {formatReportMoney(row.openingTax)}
                    </td>

                    {/* แต่ละเดือน (เดือนที่ไม่มีสลิป: เว้นว่าง ไม่ใส่ 0) */}
                    {activeMonths.map((m) => {
                      const cell = row.monthsMap[m];
                      return (
                        <React.Fragment key={`row-${row.uid}-m-${m}`}>
                          <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                            {cell ? formatReportMoney(cell.salary) : ''}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                            {cell ? formatReportMoney(cell.otRegular) : ''}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                            {cell ? formatReportMoney(cell.otHolidayRed) : ''}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                            {cell ? formatReportMoney(cell.otherEarnings) : ''}
                          </td>
                          <td
                            className={clsx(
                              'px-2.5 py-2.5 text-right font-mono font-bold border-r border-slate-100 dark:border-slate-800',
                              row.is50TawiMatched &&
                                'bg-amber-50/70 dark:bg-amber-950/20 text-amber-950 dark:text-amber-200'
                            )}
                          >
                            {cell ? formatReportMoney(cell.totalEarnings) : ''}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                            {cell ? formatReportMoney(cell.ssoAmount) : ''}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                            {cell ? formatReportMoney(cell.withholdingTax) : ''}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono border-r border-slate-200 dark:border-slate-700">
                            {cell ? formatReportMoney(cell.netPayBeforeAdvance) : ''}
                          </td>
                        </React.Fragment>
                      );
                    })}

                    {/* รวมทั้งปี: รวมเงินได้ ยื่น ภงด.1 | ประกันสังคม | หักภาษี ณ ที่จ่าย */}
                    <td
                      className={clsx(
                        'px-2.5 py-2.5 text-right font-mono font-bold border-r border-slate-100 dark:border-slate-800',
                        row.is50TawiMatched &&
                          'bg-amber-50/90 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
                      )}
                    >
                      {formatReportMoney(row.annualTotalIncome)}
                    </td>
                    <td
                      className={clsx(
                        'px-2.5 py-2.5 text-right font-mono font-bold border-r border-slate-100 dark:border-slate-800',
                        row.is50TawiMatched &&
                          'bg-amber-50/90 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
                      )}
                    >
                      {formatReportMoney(row.annualTotalSso)}
                    </td>
                    <td
                      className={clsx(
                        'px-2.5 py-2.5 text-right font-mono font-bold',
                        row.is50TawiMatched &&
                          'bg-amber-50/90 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
                      )}
                    >
                      {formatReportMoney(row.annualTotalTax)}
                    </td>
                  </tr>
                ))}
              </tbody>

              {/* แถวล่าง "ยอดรวมสุทธิ" ทุกคอลัมน์ */}
              <tfoot>
                <tr className="bg-slate-200 dark:bg-slate-800 font-extrabold text-slate-900 dark:text-white border-t-2 border-slate-400 dark:border-slate-600 tabular-nums">
                  <td className="px-2.5 py-3 border-r border-slate-300 dark:border-slate-700" />
                  <td className="sticky left-0 z-10 bg-slate-200 dark:bg-slate-800 px-3 py-3 text-left border-r border-slate-300 dark:border-slate-700 group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(15,23,42,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                    ยอดรวมสุทธิ
                  </td>
                  <td className="px-3 py-3 border-r border-slate-300 dark:border-slate-700" />
                  <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                    {formatReportMoney(footerTotals.openingIncome)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                    {formatReportMoney(footerTotals.openingSso)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                    {formatReportMoney(footerTotals.openingTax)}
                  </td>

                  {activeMonths.map((m) => {
                    const mt = footerTotals.monthsTotals[m];
                    return (
                      <React.Fragment key={`foot-m-${m}`}>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                          {mt.hasAnySlip ? formatReportMoney(mt.salary) : ''}
                        </td>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                          {mt.hasAnySlip ? formatReportMoney(mt.otRegular) : ''}
                        </td>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                          {mt.hasAnySlip ? formatReportMoney(mt.otHolidayRed) : ''}
                        </td>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                          {mt.hasAnySlip ? formatReportMoney(mt.otherEarnings) : ''}
                        </td>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700 bg-amber-100/80 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200">
                          {mt.hasAnySlip ? formatReportMoney(mt.totalEarnings) : ''}
                        </td>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                          {mt.hasAnySlip ? formatReportMoney(mt.ssoAmount) : ''}
                        </td>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                          {mt.hasAnySlip ? formatReportMoney(mt.withholdingTax) : ''}
                        </td>
                        <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700">
                          {mt.hasAnySlip ? formatReportMoney(mt.netPayBeforeAdvance) : ''}
                        </td>
                      </React.Fragment>
                    );
                  })}

                  <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700 bg-amber-100/80 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200">
                    {formatReportMoney(footerTotals.annualTotalIncome)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono border-r border-slate-300 dark:border-slate-700 bg-amber-100/80 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200">
                    {formatReportMoney(footerTotals.annualTotalSso)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono bg-amber-100/80 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200">
                    {formatReportMoney(footerTotals.annualTotalTax)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </ScrollableTableContainer>

          {/* กล่องสรุปใต้ตารางบนหน้าจอ */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                หักภาษีรวม
              </span>
              <span className="text-sm font-black font-mono text-rose-600 dark:text-rose-400">
                {formatReportMoney(footerTotals.annualTotalTax)} บาท
              </span>
            </div>
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                หักประกันสังคมรวม
              </span>
              <span className="text-sm font-black font-mono text-indigo-600 dark:text-indigo-400">
                {formatReportMoney(footerTotals.annualTotalSso)} บาท
              </span>
            </div>
            <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 flex items-center justify-between">
              <span className="text-xs font-bold text-amber-900 dark:text-amber-200">
                รวมรายได้ยื่น ภงด.1
              </span>
              <span className="text-sm font-black font-mono text-amber-900 dark:text-amber-200">
                {formatReportMoney(footerTotals.annualTotalIncome)} บาท
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}



