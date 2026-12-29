import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  AlertCircle,
  Banknote,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { clsx } from 'clsx';
import { auth, db } from '../lib/firebase';
import { useStore } from '../store/useStore';
import { usePermissions } from '../lib/permissions';
import {
  AdvanceRequest,
  EmployeeLoginDoc,
  EmployeeSelfSubmittedFields,
  HRPrivateData,
  HRProbationStatus,
  HRProfile,
  HRSSOStatus,
  ProfileRequestDoc,
} from '../types';
import {
  ALL_SELF_PROFILE_KEYS,
  DEFAULT_PROBATION_DAYS,
  DEFAULT_SSO_CAP_AMOUNT,
  DEFAULT_SSO_RATE_PERCENT,
  EmployeeCodePlanResult,
  HR_PRIVATE_IDLE_TIMEOUT_MS,
  SELF_PROFILE_FIELD_LABELS,
  approveEmployeeProfileRequest,
  autoApplyFirstTimeProfileRequests,
  batchSaveAssignedEmployeeCodes,
  buildEmployeeCodeAssignmentPlan,
  calculateMonthlySSODeduction,
  calculateProbationEndDate,
  calculateTenureText,
  exportHRProfilesToCsv,
  fetchAllEmployeeLoginLinks,
  fetchEmployeeLoginLink,
  fetchHRPrivateEmployee,
  fetchHRProfiles,
  getDefaultHRPrivateData,
  getDefaultHRProfile,
  getLocalTodayYMD,
  getProbationBadgeInfo,
  isResignedBefore,
  lockHrAdminEmailSession,
  maskEmailForDisplay,
  maskSensitiveNumber,
  rejectEmployeeProfileRequest,
  reverifyGoogleSessionForUnlock,
  saveAllowPinLoginSetting,
  saveEmployeeLoginLink,
  saveHRPrivateEmployee,
  saveHRProfiles,
  signInHrAdminEmail,
  syncProfileStatusMaskedSummaryByAdmin,
  unlinkEmployeeLoginLink,
} from '../lib/hrService';
import { fetchPayrollSettings, formatStartDateThaiDayMonth } from '../lib/payrollService';
import { getOTCycleFromDate, getOTCycleInfo } from '../lib/otUtils';
import { AnimalAvatar } from './AnimalAvatar';

function formatThaiDateShortWithYear(dateStr?: string | null): string {
  const trimmed = (dateStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!m) return trimmed || '-';
  const beYear = Number(m[1]) + 543;
  return `${formatStartDateThaiDayMonth(trimmed)} ${beYear}`;
}

export function AdminHRDashboard() {
  const { user, registeredUsers } = useStore();
  const {
    viewHRPrivate,
    editHRPrivate,
    canAutoUnlockHRByGoogle,
    isHrAdminUnlocked,
    authEmail,
  } = usePermissions();

  const [profiles, setProfiles] = useState<Record<string, HRProfile>>({});
  const [allowPinLogin, setAllowPinLogin] = useState<boolean>(true);
  const [linkedGmailsMap, setLinkedGmailsMap] = useState<Record<string, string>>({});
  const [savingPinToggle, setSavingPinToggle] = useState<boolean>(false);
  const [showDisablePinWarnModal, setShowDisablePinWarnModal] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [probationFilter, setProbationFilter] = useState<
    'all' | 'probation' | 'near_or_due' | 'passed'
  >('all');
  const [showResignedOnly, setShowResignedOnly] = useState<boolean>(false);

  // Modals
  const [editingEmployeeId, setEditingEmployeeId] = useState<string | null>(null);
  const [showNotEmployeeModal, setShowNotEmployeeModal] = useState(false);
  const [showGenerateCodeModal, setShowGenerateCodeModal] = useState(false);

  // HR Confidential Unlock State (Firebase Email/Password Auth or Google HR/Super/Executive Role)
  const [isHrUnlocked, setIsHrUnlocked] = useState<boolean>(false);
  const [hrUnlockedEmail, setHrUnlockedEmail] = useState<string | null>(null);
  const [isGoogleHrManuallyLocked, setIsGoogleHrManuallyLocked] = useState<boolean>(false);
  const [showUnlockModal, setShowUnlockModal] = useState<boolean>(false);
  const lastHrActivityRef = useRef<number>(Date.now());

  // Profile Edit Requests State (loaded ONLY when isHrUnlocked && editHRPrivate is true)
  const [profileRequestsTab, setProfileRequestsTab] = useState<'pending' | 'history'>('pending');
  const [pendingProfileRequests, setPendingProfileRequests] = useState<ProfileRequestDoc[]>([]);
  const [historyProfileRequests, setHistoryProfileRequests] = useState<ProfileRequestDoc[]>([]);
  const [loadingProfileRequests, setLoadingProfileRequests] = useState<boolean>(false);
  const [profileRequestsReloadTrigger, setProfileRequestsReloadTrigger] = useState<number>(0);
  const [inspectingRequest, setInspectingRequest] = useState<ProfileRequestDoc | null>(null);
  const autoAppliedOnUnlockRef = useRef<boolean>(false);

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
      autoAppliedOnUnlockRef.current = false;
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
    autoAppliedOnUnlockRef.current = false;
    setLinkedGmailsMap({});
    setPendingProfileRequests([]);
    setHistoryProfileRequests([]);
    setInspectingRequest(null);
    if (isAutoTimeout) {
      setStatusNotice({
        type: 'error',
        message: 'ล็อกข้อมูลลับอัตโนมัติเนื่องจากไม่มีการใช้งานเกิน 1 ชั่วโมง',
      });
    } else {
      setStatusNotice({
        type: 'success',
        message: 'ล็อกข้อมูลลับ HR เรียบร้อยแล้ว',
      });
      setTimeout(() => setStatusNotice(null), 4000);
    }
  }, []);

  // Auto-lock after 1 hour of inactivity when HR confidential mode is unlocked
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

  // Load HR profiles once on mount (or reload trigger)
  useEffect(() => {
    let isCancelled = false;

    async function loadData() {
      setLoading(true);
      setLoadError(false);
      try {
        const docData = await fetchHRProfiles();
        if (!isCancelled) {
          setProfiles(docData.profiles || {});
          setAllowPinLogin(
            typeof docData.allowPinLogin === 'boolean' ? docData.allowPinLogin : true
          );
        }
      } catch (err) {
        console.error('Failed to load HR profiles:', err);
        if (!isCancelled) {
          setLoadError(true);
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadData();
    return () => {
      isCancelled = true;
    };
  }, [reloadTrigger]);

  // Auto-apply first_time profile requests & load pending/history requests when HR is unlocked
  useEffect(() => {
    if (!isHrUnlocked || !hrUnlockedEmail || loading || loadError) return;
    let isCancelled = false;

    async function syncAndLoadProfileRequests() {
      setLoadingProfileRequests(true);
      try {
        // 0. Load all linked Gmails from employee_logins collection (readable by HR & Executive)
        const linksMap = await fetchAllEmployeeLoginLinks().catch(() => ({}));
        if (!isCancelled) {
          setLinkedGmailsMap(linksMap);
        }

        // Only HR / Super Admin (editHRPrivate) can auto-apply or read profile_requests
        if (!editHRPrivate) {
          if (!isCancelled) {
            setPendingProfileRequests([]);
            setHistoryProfileRequests([]);
          }
          return;
        }

        // 1. Auto-apply first_time requests once per unlock session (or on manual refresh)
        if (!autoAppliedOnUnlockRef.current) {
          autoAppliedOnUnlockRef.current = true;
          const autoRes = await autoApplyFirstTimeProfileRequests(profiles, hrUnlockedEmail!);
          if (!isCancelled && (autoRes.appliedCount > 0 || autoRes.conflictCreatedCount > 0)) {
            setProfiles(autoRes.updatedProfiles);
            window.dispatchEvent(new CustomEvent('hr-profile-requests-updated'));
            setStatusNotice({
              type: 'success',
              message:
                autoRes.conflictCreatedCount > 0
                  ? `นำข้อมูลกรอกครั้งแรกของพนักงานไปเติมช่องว่างแล้ว ${autoRes.appliedCount} รายการ (พบช่องที่แอดมินกรอกไว้แล้วไม่ตรงกัน ${autoRes.conflictCreatedCount} รายการ แยกเป็นคำขอรออนุมัติ)`
                  : `นำข้อมูลกรอกครั้งแรกของพนักงานไปเติมช่องว่างอัตโนมัติแล้ว ${autoRes.appliedCount} รายการ`,
            });
          }
        }

        // 2. Load pending & history requests with filtered queries
        const pendingQ = query(
          collection(db, 'profile_requests'),
          where('status', '==', 'pending')
        );
        const historyQ = query(
          collection(db, 'profile_requests'),
          where('status', 'in', ['approved', 'rejected', 'applied']),
          limit(100)
        );

        const [pendingSnap, historySnap] = await Promise.all([
          getDocs(pendingQ),
          getDocs(historyQ),
        ]);

        if (isCancelled) return;

        const pendList: ProfileRequestDoc[] = [];
        pendingSnap.forEach((d) => {
          pendList.push({
            ...(d.data() as Omit<ProfileRequestDoc, 'id'>),
            id: d.id,
          });
        });
        pendList.sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
        setPendingProfileRequests(pendList);

        const histList: ProfileRequestDoc[] = [];
        historySnap.forEach((d) => {
          histList.push({
            ...(d.data() as Omit<ProfileRequestDoc, 'id'>),
            id: d.id,
          });
        });
        histList.sort(
          (a, b) => (b.decidedAt || b.submittedAt || 0) - (a.decidedAt || a.submittedAt || 0)
        );
        setHistoryProfileRequests(histList);
      } catch (err) {
        console.error('Error loading profile_requests:', err);
      } finally {
        if (!isCancelled) {
          setLoadingProfileRequests(false);
        }
      }
    }

    syncAndLoadProfileRequests();
    return () => {
      isCancelled = true;
    };
  }, [isHrUnlocked, hrUnlockedEmail, editHRPrivate, loading, loadError, profileRequestsReloadTrigger]);

  // All non-rejected registered users
  const allActiveUsers = useMemo(() => {
    return (registeredUsers || [])
      .filter((u) => u.accountStatus !== 'rejected')
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [registeredUsers]);

  const todayYMD = getLocalTodayYMD();

  // Employees shown in HR table (exclude those marked notEmployee and those resigned before today)
  const visibleEmployees = useMemo(() => {
    return allActiveUsers.filter(
      (u) => !profiles[u.uid]?.notEmployee && !isResignedBefore(profiles[u.uid], todayYMD)
    );
  }, [allActiveUsers, profiles, todayYMD]);

  // Resigned employees (lastWorkingDate < today)
  const resignedEmployees = useMemo(() => {
    return allActiveUsers.filter(
      (u) => !profiles[u.uid]?.notEmployee && isResignedBefore(profiles[u.uid], todayYMD)
    );
  }, [allActiveUsers, profiles, todayYMD]);

  // Filtered employees by search and status filter
  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sourceList = showResignedOnly ? resignedEmployees : visibleEmployees;
    return sourceList.filter((emp) => {
      const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
      const badge = getProbationBadgeInfo(p);

      if (!showResignedOnly) {
        if (probationFilter === 'probation' && p.probationStatus === 'passed') {
          return false;
        }
        if (
          probationFilter === 'near_or_due' &&
          badge.key !== 'near' &&
          badge.key !== 'completed_pending'
        ) {
          return false;
        }
        if (probationFilter === 'passed' && p.probationStatus !== 'passed') {
          return false;
        }
      }

      if (!q) return true;
      return (
        (emp.name || '').toLowerCase().includes(q) ||
        (emp.username || '').toLowerCase().includes(q) ||
        (p.fullName || '').toLowerCase().includes(q) ||
        (p.nickname || '').toLowerCase().includes(q) ||
        (p.position || '').toLowerCase().includes(q) ||
        (p.employeeCode || '').toLowerCase().includes(q)
      );
    });
  }, [
    visibleEmployees,
    resignedEmployees,
    showResignedOnly,
    profiles,
    searchQuery,
    probationFilter,
  ]);

  // Quick stats
  const summaryStats = useMemo(() => {
    let total = visibleEmployees.length;
    let passed = 0;
    let nearOrDue = 0;
    let inProbation = 0;

    visibleEmployees.forEach((emp) => {
      const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
      const badge = getProbationBadgeInfo(p);
      if (badge.key === 'passed') {
        passed++;
      } else {
        inProbation++;
        if (badge.key === 'near' || badge.key === 'completed_pending') {
          nearOrDue++;
        }
      }
    });

    return { total, passed, inProbation, nearOrDue };
  }, [visibleEmployees, profiles]);

  // สถิติการผูก Gmail ของพนักงานทั้งหมด (พนักงานที่ผูก Gmail แล้ว X / ทั้งหมด Y คน)
  const gmailLinkStats = useMemo(() => {
    const totalCount = visibleEmployees.length;
    let linkedCount = 0;
    const unlinkedEmployees: Array<{ uid: string; name: string; fullName: string }> = [];

    visibleEmployees.forEach((emp) => {
      const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
      const hasGmail = Boolean(linkedGmailsMap[emp.uid] && linkedGmailsMap[emp.uid].trim());
      if (hasGmail) {
        linkedCount++;
      } else {
        unlinkedEmployees.push({
          uid: emp.uid,
          name: emp.name,
          fullName: p.fullName || emp.name,
        });
      }
    });

    return {
      totalCount,
      linkedCount,
      unlinkedEmployees,
    };
  }, [visibleEmployees, profiles, linkedGmailsMap]);

  const executeTogglePinLogin = async (nextAllowPin: boolean) => {
    if (!editHRPrivate || !user || loadError || loading || savingPinToggle) return;
    setShowDisablePinWarnModal(false);
    setSavingPinToggle(true);
    try {
      const actorName = hrUnlockedEmail || user.name || user.username || 'Admin';
      await saveAllowPinLoginSetting(nextAllowPin, actorName);
      setAllowPinLogin(nextAllowPin);
      setStatusNotice({
        type: 'success',
        message: nextAllowPin
          ? 'เปิด "อนุญาตให้พนักงานเข้าด้วย PIN" เรียบร้อยแล้ว'
          : 'ปิด "อนุญาตให้พนักงานเข้าด้วย PIN" เรียบร้อยแล้ว (พนักงานต้องเข้าสู่ระบบด้วย Google เท่านั้น)',
      });
      setTimeout(() => setStatusNotice(null), 4000);
    } catch (err) {
      console.error('Error toggling allowPinLogin:', err);
      setStatusNotice({
        type: 'error',
        message: 'ไม่สามารถบันทึกการตั้งค่าการเข้าสู่ระบบด้วย PIN ได้ กรุณาลองใหม่',
      });
    } finally {
      setSavingPinToggle(false);
    }
  };

  const handleTogglePinLoginClick = async () => {
    if (!editHRPrivate || loadError || loading || savingPinToggle) return;
    const nextAllowPin = !allowPinLogin;
    if (!nextAllowPin) {
      if (!isHrUnlocked) {
        handleRequestUnlockHr();
        setStatusNotice({
          type: 'error',
          message:
            'กรุณายืนยันตัวตนแอดมินเพื่อตรวจสอบรายชื่อพนักงานที่ผูก Gmail ใน employee_logins ก่อนปิดการใช้ PIN',
        });
        return;
      }
      try {
        const latestLinks = await fetchAllEmployeeLoginLinks();
        setLinkedGmailsMap(latestLinks);
        const unlinkedCount = visibleEmployees.filter(
          (emp) => !latestLinks[emp.uid] || !latestLinks[emp.uid].trim()
        ).length;
        if (unlinkedCount > 0) {
          setShowDisablePinWarnModal(true);
          return;
        }
      } catch (err) {
        console.error('Error fetching employee_logins before disabling PIN:', err);
        if (gmailLinkStats.unlinkedEmployees.length > 0) {
          setShowDisablePinWarnModal(true);
          return;
        }
      }
    }
    executeTogglePinLogin(nextAllowPin);
  };

  // Quick Confirm Probation Passed directly from row or modal
  const handleConfirmPassProbation = async (empId: string, empFallbackName: string) => {
    if (!editHRPrivate || !user || loadError || loading || isSaving) return;

    setIsSaving(true);
    try {
      const existing = profiles[empId] || getDefaultHRProfile(empFallbackName);
      const updatedProfile: HRProfile = {
        ...existing,
        fullName: existing.fullName || empFallbackName,
        probationDays: existing.probationDays ?? DEFAULT_PROBATION_DAYS,
        probationStatus: 'passed',
      };

      const nextProfiles = {
        ...profiles,
        [empId]: updatedProfile,
      };

      await saveHRProfiles(nextProfiles, user.name || user.username || 'Admin');
      setProfiles(nextProfiles);
      setStatusNotice({
        type: 'success',
        message: `ยืนยันผ่านโปรให้ "${updatedProfile.fullName || empFallbackName}" เรียบร้อยแล้ว`,
      });
      setTimeout(() => setStatusNotice(null), 4000);
    } catch (err) {
      console.error('Error confirming probation pass:', err);
      setStatusNotice({
        type: 'error',
        message: 'ไม่สามารถบันทึกสถานะผ่านโปรได้ กรุณาลองใหม่อีกครั้ง',
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Save single employee HR profile (+ private HR data if unlocked) from modal
  const handleSaveEmployeeProfile = async (
    empId: string,
    updatedProfile: HRProfile,
    updatedPrivateData?: HRPrivateData
  ) => {
    if (!editHRPrivate || !user || loadError || loading || isSaving) return;

    setIsSaving(true);
    try {
      const actorName = user.name || user.username || 'Admin';
      const nextProfiles = {
        ...profiles,
        [empId]: updatedProfile,
      };
      await saveHRProfiles(nextProfiles, actorName);

      if (isHrUnlocked && updatedPrivateData) {
        await saveHRPrivateEmployee(empId, updatedPrivateData, hrUnlockedEmail || actorName);
        await syncProfileStatusMaskedSummaryByAdmin(empId, updatedPrivateData, updatedProfile);
      }

      setProfiles(nextProfiles);
      setEditingEmployeeId(null);
      setStatusNotice({
        type: 'success',
        message: isHrUnlocked && updatedPrivateData
          ? `บันทึกข้อมูลพื้นฐานและข้อมูลลับ HR ของ "${updatedProfile.fullName || 'พนักงาน'}" เรียบร้อยแล้ว`
          : `บันทึกข้อมูลพนักงาน "${updatedProfile.fullName || 'พนักงาน'}" เรียบร้อยแล้ว`,
      });
      setTimeout(() => setStatusNotice(null), 4000);
    } catch (err) {
      console.error('Error saving employee HR profile:', err);
      setStatusNotice({
        type: 'error',
        message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูล กรุณาตรวจสอบสิทธิ์หรือลองใหม่อีกครั้ง',
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Save notEmployee flags from settings modal
  const handleSaveNotEmployeeSettings = async (notEmployeeMap: Record<string, boolean>) => {
    if (!editHRPrivate || !user || loadError || loading || isSaving) return;

    setIsSaving(true);
    try {
      const nextProfiles: Record<string, HRProfile> = { ...profiles };
      allActiveUsers.forEach((u) => {
        const cur = nextProfiles[u.uid] || getDefaultHRProfile(u.name);
        nextProfiles[u.uid] = {
          ...cur,
          notEmployee: Boolean(notEmployeeMap[u.uid]),
        };
      });

      await saveHRProfiles(nextProfiles, user.name || user.username || 'Admin');
      setProfiles(nextProfiles);
      setShowNotEmployeeModal(false);
      setStatusNotice({
        type: 'success',
        message: 'บันทึกการตั้งค่ารายชื่อที่ไม่ใช่พนักงานเรียบร้อยแล้ว',
      });
      setTimeout(() => setStatusNotice(null), 4000);
    } catch (err) {
      console.error('Error saving notEmployee settings:', err);
      setStatusNotice({
        type: 'error',
        message: 'เกิดข้อผิดพลาดในการบันทึกการตั้งค่า กรุณาลองใหม่อีกครั้ง',
      });
    } finally {
      setIsSaving(false);
    }
  };

  if (!viewHRPrivate) return null;

  const editingEmployee = editingEmployeeId
    ? allActiveUsers.find((u) => u.uid === editingEmployeeId) || null
    : null;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Toolbar Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                ข้อมูลพื้นฐานพนักงาน (HR)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                คลิกที่แถวรายชื่อเพื่อแก้ไขข้อมูล วันเริ่มงาน วันผ่านโปร และดูข้อมูลลับ HR รายบุคคล
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Confidential HR Unlock / Lock Controls */}
            {!isHrUnlocked ? (
              <button
                type="button"
                onClick={handleRequestUnlockHr}
                className="px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
              >
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>ยืนยันตัวตนแอดมินเพื่อดูข้อมูลลับ</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 px-2.5 py-1.5 rounded-xl">
                <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                  ปลดล็อกข้อมูลลับ: {hrUnlockedEmail}
                  {!editHRPrivate ? ' (โหมดดูอย่างเดียว)' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => handleLockHrPrivate(false)}
                  className="ml-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer shadow-2xs"
                  title="ล็อกข้อมูลลับทันที (ล็อกอัตโนมัติเมื่อไม่มีการใช้งาน 1 ชั่วโมง)"
                >
                  <Lock className="w-3 h-3" />
                  <span>ล็อกข้อมูลลับ</span>
                </button>
              </div>
            )}

            {editHRPrivate && (
              <>
                <button
                  type="button"
                  disabled={loadError || loading}
                  onClick={() => setShowGenerateCodeModal(true)}
                  className="px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-xs font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <CreditCard className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>ออกรหัสพนักงาน</span>
                </button>

                <button
                  type="button"
                  disabled={loadError || loading}
                  onClick={() => setShowNotEmployeeModal(true)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <Settings className="w-3.5 h-3.5 text-indigo-500" />
                  <span>ตั้งค่าบัญชีที่ไม่ใช่พนักงาน</span>
                </button>
              </>
            )}

            <button
              type="button"
              disabled={loadError || loading || visibleEmployees.length === 0}
              onClick={() => exportHRProfilesToCsv(visibleEmployees, profiles)}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs active:scale-95 disabled:opacity-50"
              title="ดาวน์โหลดเฉพาะข้อมูลพื้นฐาน (ไม่มีข้อมูลลับ)"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>ดาวน์โหลด Excel</span>
            </button>
          </div>
        </div>

        {/* สวิตช์ตั้งค่าแอดมิน: อนุญาตให้พนักงานเข้าด้วย PIN + สถิติพนักงานที่ผูก Gmail แล้ว X / ทั้งหมด Y คน */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  อนุญาตให้พนักงานเข้าด้วย PIN
                </span>
                <span
                  className={clsx(
                    'px-2 py-0.5 rounded-full text-[11px] font-bold border',
                    gmailLinkStats.linkedCount === gmailLinkStats.totalCount &&
                      gmailLinkStats.totalCount > 0
                      ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                      : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                  )}
                >
                  พนักงานที่ผูก Gmail แล้ว {gmailLinkStats.linkedCount} / ทั้งหมด{' '}
                  {gmailLinkStats.totalCount} คน
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {allowPinLogin
                  ? 'เปิดอยู่: พนักงานเห็นลิงก์ "เข้าด้วย ID/PIN (ชั่วคราว)" ในหน้าเข้าสู่ระบบ'
                  : 'ปิดอยู่: ซ่อนการเข้าด้วย ID/PIN พนักงานต้องเข้าสู่ระบบด้วย Google เท่านั้น'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 self-end sm:self-center shrink-0">
            <span
              className={clsx(
                'text-xs font-bold',
                allowPinLogin
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              )}
            >
              {allowPinLogin ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={allowPinLogin}
              disabled={!editHRPrivate || loadError || loading || savingPinToggle}
              onClick={handleTogglePinLoginClick}
              className={clsx(
                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden disabled:opacity-50',
                allowPinLogin ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
              )}
              title="สลับการอนุญาตให้พนักงานเข้าด้วย PIN"
            >
              <span
                className={clsx(
                  'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out',
                  allowPinLogin ? 'translate-x-5' : 'translate-x-0'
                )}
              />
            </button>
          </div>
        </div>

        {/* Summary Stat Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setShowResignedOnly(false);
              setProbationFilter('all');
            }}
            className={clsx(
              'p-3 rounded-xl border text-left transition cursor-pointer',
              !showResignedOnly && probationFilter === 'all'
                ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 hover:border-slate-300'
            )}
          >
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              พนักงานทั้งหมด
            </div>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">
              {summaryStats.total}{' '}
              <span className="text-xs font-normal text-slate-400">คน</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowResignedOnly(false);
              setProbationFilter(probationFilter === 'probation' ? 'all' : 'probation');
            }}
            className={clsx(
              'p-3 rounded-xl border text-left transition cursor-pointer',
              !showResignedOnly && probationFilter === 'probation'
                ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/50 ring-2 ring-sky-500/20'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 hover:border-slate-300'
            )}
          >
            <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
              อยู่ระหว่างทดลองงาน
            </div>
            <div className="text-xl font-black text-sky-900 dark:text-sky-200 mt-0.5 tabular-nums">
              {summaryStats.inProbation}{' '}
              <span className="text-xs font-normal text-slate-400">คน</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowResignedOnly(false);
              setProbationFilter(probationFilter === 'near_or_due' ? 'all' : 'near_or_due');
            }}
            className={clsx(
              'p-3 rounded-xl border text-left transition cursor-pointer',
              !showResignedOnly && probationFilter === 'near_or_due'
                ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/50 ring-2 ring-amber-500/20'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 hover:border-slate-300'
            )}
          >
            <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              ใกล้ครบโปร / รอยืนยัน
            </div>
            <div className="text-xl font-black text-amber-900 dark:text-amber-200 mt-0.5 tabular-nums">
              {summaryStats.nearOrDue}{' '}
              <span className="text-xs font-normal text-slate-400">คน</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowResignedOnly(false);
              setProbationFilter(probationFilter === 'passed' ? 'all' : 'passed');
            }}
            className={clsx(
              'p-3 rounded-xl border text-left transition cursor-pointer',
              !showResignedOnly && probationFilter === 'passed'
                ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/50 ring-2 ring-emerald-500/20'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 hover:border-slate-300'
            )}
          >
            <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              ผ่านโปรแล้ว
            </div>
            <div className="text-xl font-black text-emerald-900 dark:text-emerald-200 mt-0.5 tabular-nums">
              {summaryStats.passed}{' '}
              <span className="text-xs font-normal text-slate-400">คน</span>
            </div>
          </button>
        </div>

        {/* Search Input + Resigned Toggle */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่อ-นามสกุลจริง, ชื่อเล่น, ตำแหน่ง หรือ @username..."
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowResignedOnly((v) => !v)}
            className={clsx(
              'px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap',
              showResignedOnly
                ? 'bg-slate-800 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-800 dark:border-slate-100 shadow-xs'
                : 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            )}
            title="สลับดูรายชื่อพนักงานที่ลาออกแล้ว"
          >
            <UserMinus className="w-3.5 h-3.5 shrink-0" />
            <span>ลาออกแล้ว ({resignedEmployees.length})</span>
          </button>
        </div>

        {/* Load Error Banner */}
        {loadError && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                โหลดข้อมูล HR ไม่สำเร็จ กรุณากดโหลดใหม่ (ระบบปิดปุ่มบันทึกชั่วคราวเพื่อป้องกันข้อมูลทับหาย)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setReloadTrigger((c) => c + 1)}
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

      {/* BOX: คำขอแก้ไขข้อมูล (Profile Edit Requests Approval & History — HR / Super only) */}
      {editHRPrivate && (
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-amber-300/80 dark:border-amber-800/80 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-400">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  คำขอแก้ไขข้อมูลพนักงาน
                </h3>
                {isHrUnlocked && pendingProfileRequests.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[11px] font-extrabold tabular-nums">
                    รออนุมัติ {pendingProfileRequests.length}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ตรวจสอบและอนุมัติคำขอแก้ไขข้อมูลจากหน้า "ข้อมูลของฉัน" ของพนักงาน (ต้องยืนยันตัวตนด้วยอีเมลแอดมินก่อน)
              </p>
            </div>
          </div>

          {isHrUnlocked && (
            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setProfileRequestsTab('pending')}
                  className={clsx(
                    'px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5',
                    profileRequestsTab === 'pending'
                      ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  )}
                >
                  <span>รออนุมัติ</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-extrabold tabular-nums">
                    {pendingProfileRequests.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setProfileRequestsTab('history')}
                  className={clsx(
                    'px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5',
                    profileRequestsTab === 'history'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  )}
                >
                  <span>ประวัติคำขอ</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-extrabold tabular-nums">
                    {historyProfileRequests.length}
                  </span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  autoAppliedOnUnlockRef.current = false;
                  setProfileRequestsReloadTrigger((c) => c + 1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 transition cursor-pointer"
                title="โหลดรายการคำขอใหม่และซิงค์ข้อมูลครั้งแรก"
              >
                <RefreshCw className={clsx('w-3.5 h-3.5', loadingProfileRequests && 'animate-spin')} />
                <span>รีเฟรชคำขอ</span>
              </button>
            </div>
          )}
        </div>

        {!isHrUnlocked ? (
          <div className="py-5 px-3 text-center space-y-2.5 bg-amber-50/40 dark:bg-amber-950/20 rounded-xl border border-amber-200/70 dark:border-amber-900/50">
            <Lock className="w-6 h-6 text-amber-500 mx-auto" />
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              กรุณายืนยันตัวตนแอดมินด้วยอีเมลก่อน เพื่อเปิดดูคำขอแก้ไขข้อมูลและนำข้อมูลครั้งแรกของพนักงานมาเติมอัตโนมัติ
            </div>
            <button
              type="button"
              onClick={() => setShowUnlockModal(true)}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>ยืนยันตัวตนแอดมินเพื่อดูคำขอแก้ไขข้อมูล</span>
            </button>
          </div>
        ) : loadingProfileRequests ? (
          <div className="py-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-amber-500" />
            <span>กำลังโหลดรายการคำขอแก้ไขข้อมูล...</span>
          </div>
        ) : profileRequestsTab === 'pending' ? (
          pendingProfileRequests.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              ไม่มีคำขอแก้ไขข้อมูลที่รออนุมัติในขณะนี้
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden">
              {pendingProfileRequests.map((req) => {
                const changedCount = Object.keys(req.data || {}).length;
                const hasBankAccountChange = Boolean(
                  req.data?.accountNumber && String(req.data.accountNumber).trim() !== ''
                );
                return (
                  <div
                    key={req.id}
                    className="p-3 sm:px-4 bg-white dark:bg-slate-900 hover:bg-amber-50/40 dark:hover:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs transition"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {req.employeeName || req.employeeId}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 text-[10px] font-bold">
                          รออนุมัติ ({changedCount} ช่อง)
                        </span>
                        {hasBankAccountChange && (
                          <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center gap-1 shadow-2xs">
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            <span>เปลี่ยนบัญชีรับเงิน — โปรดยืนยันกับพนักงานก่อนอนุมัติ</span>
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        ส่งเมื่อ:{' '}
                        {req.submittedAt
                          ? new Date(req.submittedAt).toLocaleString('th-TH')
                          : '-'}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setInspectingRequest(req)}
                      className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer self-start sm:self-center"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>ดูตารางเปรียบเทียบ / อนุมัติ</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )
        ) : historyProfileRequests.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            ยังไม่มีประวัติคำขอที่ดำเนินการแล้ว
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden max-h-72 overflow-y-auto">
            {historyProfileRequests.map((req) => {
              const statusBadge =
                req.status === 'approved'
                  ? {
                      text: 'อนุมัติแล้ว',
                      cls: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800',
                    }
                  : req.status === 'applied'
                  ? {
                      text: 'บันทึกครั้งแรกอัตโนมัติ',
                      cls: 'bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border-sky-300 dark:border-sky-800',
                    }
                  : {
                      text: 'ไม่อนุมัติ',
                      cls: 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-800',
                    };

              return (
                <div
                  key={req.id}
                  className="p-3 sm:px-4 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {req.employeeName || req.employeeId}
                      </span>
                      <span
                        className={clsx(
                          'px-2 py-0.5 rounded-full text-[10px] font-bold border',
                          statusBadge.cls
                        )}
                      >
                        {statusBadge.text}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      ส่งเมื่อ:{' '}
                      {req.submittedAt
                        ? new Date(req.submittedAt).toLocaleString('th-TH')
                        : '-'}{' '}
                      {req.decidedAt &&
                        `• ดำเนินการเมื่อ: ${new Date(req.decidedAt).toLocaleString('th-TH')}`}{' '}
                      {req.decidedBy && `โดย ${req.decidedBy}`}
                    </div>
                    {req.status === 'rejected' && req.rejectReason && (
                      <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                        เหตุผลที่ไม่อนุมัติ: {req.rejectReason}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setInspectingRequest(req)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 transition cursor-pointer self-start sm:self-center"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>ดูรายละเอียด</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* Main HR Table Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
            กำลังโหลดข้อมูลพื้นฐานพนักงาน...
          </div>
        ) : loadError ? (
          <div className="p-12 text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
            <div className="text-sm font-bold text-rose-700 dark:text-rose-400">
              โหลดข้อมูลไม่สำเร็จ กรุณากดโหลดใหม่
            </div>
            <button
              type="button"
              onClick={() => setReloadTrigger((c) => c + 1)}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>โหลดใหม่</span>
            </button>
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="p-12 text-center text-slate-400 dark:text-slate-500 text-sm">
            ไม่พบรายชื่อพนักงานตามเงื่อนไขที่ค้นหา
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-bold">
                  <th className="px-4 py-3 text-left min-w-[200px]">ชื่อ-นามสกุลจริง</th>
                  <th className="px-3 py-3 text-left min-w-[100px]">ชื่อเล่น</th>
                  <th className="px-3 py-3 text-left min-w-[130px]">ตำแหน่ง</th>
                  <th className="px-3 py-3 text-center min-w-[110px]">วันเริ่มงาน</th>
                  <th className="px-3 py-3 text-center min-w-[150px]">อายุงาน (ปี เดือน วัน)</th>
                  <th className="px-3 py-3 text-center min-w-[110px]">วันผ่านโปร</th>
                  <th className="px-4 py-3 text-left min-w-[230px]">สถานะโปร</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredEmployees.map((emp) => {
                  const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
                  const tenureText = calculateTenureText(p.startDate);
                  const badge = getProbationBadgeInfo(p);

                  return (
                    <tr
                      key={emp.uid}
                      onClick={() => setEditingEmployeeId(emp.uid)}
                      className="hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition cursor-pointer group"
                    >
                      {/* ชื่อ-นามสกุลจริง */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <AnimalAvatar
                            avatarEmoji={emp.avatarEmoji}
                            identifier={emp.username || emp.uid}
                            name={emp.name}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition truncate flex items-center gap-1.5 flex-wrap">
                              <span>{p.fullName || emp.name}</span>
                              {p.employeeCode && p.employeeCode.trim() && (
                                <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/80 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] font-bold">
                                  {p.employeeCode.trim()}
                                </span>
                              )}
                              {p.lastWorkingDate && p.lastWorkingDate.trim() && (
                                isResignedBefore(p, todayYMD) ? (
                                  <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-bold whitespace-nowrap">
                                    ลาออกแล้ว · วันสุดท้าย {formatThaiDateShortWithYear(p.lastWorkingDate)}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[10px] font-bold whitespace-nowrap">
                                    จะลาออก · วันสุดท้าย {formatThaiDateShortWithYear(p.lastWorkingDate)}
                                  </span>
                                )
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              บัญชี: {emp.name} {emp.username ? `(@${emp.username})` : ''}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* ชื่อเล่น */}
                      <td className="px-3 py-3 font-semibold text-slate-700 dark:text-slate-200">
                        {p.nickname || <span className="text-slate-300 dark:text-slate-600">-</span>}
                      </td>

                      {/* ตำแหน่ง */}
                      <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                        {p.position ? (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-medium">
                            {p.position}
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">-</span>
                        )}
                      </td>

                      {/* วันเริ่มงาน */}
                      <td className="px-3 py-3 text-center font-mono text-slate-700 dark:text-slate-300">
                        {p.startDate || <span className="text-slate-300 dark:text-slate-600">-</span>}
                      </td>

                      {/* อายุงาน */}
                      <td className="px-3 py-3 text-center font-semibold text-indigo-700 dark:text-indigo-400">
                        {tenureText}
                      </td>

                      {/* วันผ่านโปร */}
                      <td className="px-3 py-3 text-center font-mono text-slate-700 dark:text-slate-300">
                        {p.probationEndDate || (
                          <span className="text-slate-300 dark:text-slate-600">-</span>
                        )}
                      </td>

                      {/* สถานะโปร + ปุ่มยืนยันผ่านโปร */}
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className={clsx(
                              'px-2.5 py-1 rounded-full text-[11px] font-bold border whitespace-nowrap',
                              badge.badgeClass
                            )}
                          >
                            {badge.label}
                          </span>

                          {editHRPrivate && p.probationStatus !== 'passed' && (
                            <button
                              type="button"
                              disabled={loadError || loading || isSaving}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleConfirmPassProbation(emp.uid, emp.name);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-2xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              title="เปลี่ยนสถานะเป็น ผ่านโปรแล้ว"
                            >
                              <UserCheck className="w-3 h-3" />
                              <span>ยืนยันผ่านโปร</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL 1: Edit Employee HR Profile + Advance Summary + Confidential HR Data */}
      {editingEmployee && (
        <EmployeeHRProfileModal
          employee={editingEmployee}
          initialProfile={profiles[editingEmployee.uid] || getDefaultHRProfile(editingEmployee.name)}
          allProfiles={profiles}
          allUsers={allActiveUsers}
          disabledSave={loadError || loading || isSaving}
          readOnly={!editHRPrivate}
          isHrUnlocked={isHrUnlocked}
          hrUnlockedEmail={hrUnlockedEmail}
          linkedGmailEmail={linkedGmailsMap[editingEmployee.uid] || ''}
          onRequestUnlock={handleRequestUnlockHr}
          onLockHr={() => handleLockHrPrivate(false)}
          onClose={() => setEditingEmployeeId(null)}
          onGmailLinkedChange={(empId, emailOrNull) => {
            setLinkedGmailsMap((prev) => {
              const next = { ...prev };
              if (emailOrNull) {
                next[empId] = emailOrNull;
              } else {
                delete next[empId];
              }
              return next;
            });
          }}
          onSave={(updatedProfile, updatedPrivate) =>
            handleSaveEmployeeProfile(editingEmployee.uid, updatedProfile, updatedPrivate)
          }
        />
      )}

      {/* MODAL 1.2: Generate Employee Codes by Tenure Modal */}
      {showGenerateCodeModal && editHRPrivate && (
        <GenerateEmployeeCodesModal
          employees={allActiveUsers}
          profiles={profiles}
          actorName={hrUnlockedEmail || user?.name || user?.username || 'Admin'}
          onClose={() => setShowGenerateCodeModal(false)}
          onSaved={(updatedProfiles, count) => {
            setProfiles(updatedProfiles);
            setShowGenerateCodeModal(false);
            setStatusNotice({
              type: 'success',
              message: `ออกรหัสพนักงานและบันทึกเรียบร้อยแล้ว (${count} คน)`,
            });
            setTimeout(() => setStatusNotice(null), 4000);
          }}
        />
      )}

      {/* MODAL 1.5: Warning Confirmation Modal when disabling PIN login while some employees have not linked Gmail */}
      {showDisablePinWarnModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setShowDisablePinWarnModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl border border-amber-300 dark:border-amber-800 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-amber-100 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/40 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500 text-white shrink-0">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    แจ้งเตือนก่อนปิดการเข้าสู่ระบบด้วย PIN
                  </h3>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    ยังมีพนักงานที่ไม่ได้ผูก Gmail ({gmailLinkStats.unlinkedEmployees.length} คน)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDisablePinWarnModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                หากคุณปิด <strong>"อนุญาตให้พนักงานเข้าด้วย PIN"</strong> ตอนนี้ พนักงานที่ยังไม่ได้ผูก Gmail ด้านล่างนี้จะไม่สามารถเข้าสู่ระบบได้จนกว่าจะผูก Gmail ให้เรียบร้อย:
              </p>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 max-h-48 overflow-y-auto space-y-1.5">
                {gmailLinkStats.unlinkedEmployees.map((emp, idx) => (
                  <div
                    key={emp.uid}
                    className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 py-1 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800"
                  >
                    <span>
                      {idx + 1}. {emp.fullName}
                    </span>
                    {emp.fullName !== emp.name && (
                      <span className="text-[11px] text-slate-400 font-normal">
                        ({emp.name})
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDisablePinWarnModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-xs font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={savingPinToggle}
                onClick={() => executeTogglePinLogin(false)}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition cursor-pointer shadow-2xs disabled:opacity-50"
              >
                ยืนยันปิดการใช้ PIN
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Settings for Not-Employee Accounts */}
      {showNotEmployeeModal && (
        <NotEmployeeSettingsModal
          users={allActiveUsers}
          profiles={profiles}
          disabledSave={loadError || loading || isSaving}
          onClose={() => setShowNotEmployeeModal(false)}
          onSave={handleSaveNotEmployeeSettings}
        />
      )}

      {/* MODAL 3: Admin Email + Password / Google Re-Verification for HR Confidential Data */}
      {showUnlockModal && (
        <HrAdminUnlockModal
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
              message: `ยืนยันตัวตนสำเร็จ (${email}) สามารถเปิดดูและแก้ไขข้อมูลลับ HR รายบุคคลได้แล้ว`,
            });
            setTimeout(() => setStatusNotice(null), 4000);
          }}
        />
      )}

      {/* MODAL 4: Profile Request Comparison & Approval Modal */}
      {inspectingRequest && isHrUnlocked && hrUnlockedEmail && (
        <ProfileRequestComparisonModal
          request={inspectingRequest}
          currentProfiles={profiles}
          adminEmail={hrUnlockedEmail}
          onClose={() => setInspectingRequest(null)}
          onApproved={(updatedProfiles) => {
            setProfiles(updatedProfiles);
            setInspectingRequest(null);
            setProfileRequestsReloadTrigger((c) => c + 1);
            window.dispatchEvent(new CustomEvent('hr-profile-requests-updated'));
            setStatusNotice({
              type: 'success',
              message: `อนุมัติและอัปเดตข้อมูลของ "${inspectingRequest.employeeName}" เรียบร้อยแล้ว`,
            });
            setTimeout(() => setStatusNotice(null), 4000);
          }}
          onRejected={() => {
            setInspectingRequest(null);
            setProfileRequestsReloadTrigger((c) => c + 1);
            window.dispatchEvent(new CustomEvent('hr-profile-requests-updated'));
            setStatusNotice({
              type: 'success',
              message: `ปฏิเสธคำขอแก้ไขข้อมูลของ "${inspectingRequest.employeeName}" เรียบร้อยแล้ว`,
            });
            setTimeout(() => setStatusNotice(null), 4000);
          }}
        />
      )}
    </div>
  );
}

// ===============================================================
// Sub-Modal 1: Employee HR Profile Editor, Advance Summary & Confidential HR Data
// ===============================================================

function EmployeeHRProfileModal({
  employee,
  initialProfile,
  allProfiles,
  allUsers,
  disabledSave,
  readOnly = false,
  isHrUnlocked,
  hrUnlockedEmail,
  linkedGmailEmail = '',
  onRequestUnlock,
  onLockHr,
  onClose,
  onGmailLinkedChange,
  onSave,
}: {
  employee: { uid: string; name: string; username?: string; avatarEmoji?: string };
  initialProfile: HRProfile;
  allProfiles: Record<string, HRProfile>;
  allUsers: Array<{ uid: string; name: string }>;
  disabledSave: boolean;
  readOnly?: boolean;
  isHrUnlocked: boolean;
  hrUnlockedEmail: string | null;
  linkedGmailEmail?: string;
  onRequestUnlock: () => void;
  onLockHr: () => void;
  onClose: () => void;
  onGmailLinkedChange?: (employeeId: string, emailOrNull: string | null) => void;
  onSave: (profile: HRProfile, privateData?: HRPrivateData) => Promise<void>;
}) {
  const [fullName, setFullName] = useState(initialProfile.fullName || employee.name || '');
  const [nickname, setNickname] = useState(initialProfile.nickname || '');
  const [position, setPosition] = useState(initialProfile.position || '');
  const [employeeCode, setEmployeeCode] = useState(initialProfile.employeeCode || '');
  const [codeDuplicateError, setCodeDuplicateError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(initialProfile.startDate || '');
  const [lastWorkingDate, setLastWorkingDate] = useState(initialProfile.lastWorkingDate || '');
  const [resignDateError, setResignDateError] = useState<string | null>(null);
  const [probationDays, setProbationDays] = useState<number>(
    initialProfile.probationDays ?? DEFAULT_PROBATION_DAYS
  );
  const [probationEndDate, setProbationEndDate] = useState(initialProfile.probationEndDate || '');
  const [probationStatus, setProbationStatus] = useState<HRProbationStatus>(
    initialProfile.probationStatus || 'probation'
  );

  // Confidential HR Data state (loaded ONLY when isHrUnlocked is true via single getDoc)
  const [privateData, setPrivateData] = useState<HRPrivateData>(() =>
    getDefaultHRPrivateData(initialProfile.fullName || employee.name || '')
  );
  const [loadingPrivate, setLoadingPrivate] = useState<boolean>(false);
  const [privateLoadError, setPrivateLoadError] = useState<string | null>(null);
  const [privateReloadCount, setPrivateReloadCount] = useState<number>(0);

  // Masked view toggles for Account Number and SSO Number
  const [showFullAccountNum, setShowFullAccountNum] = useState<boolean>(false);
  const [showFullSsoNum, setShowFullSsoNum] = useState<boolean>(false);

  // Employee Google Login Link state (employee_logins/{employee.uid})
  const [loginLink, setLoginLink] = useState<EmployeeLoginDoc | null>(null);
  const [gmailInput, setGmailInput] = useState<string>('');
  const [savingGmail, setSavingGmail] = useState<boolean>(false);
  const [gmailNotice, setGmailNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Load hr_private/{employee.uid} and employee_logins/{employee.uid} ONLY when unlocked
  useEffect(() => {
    if (!isHrUnlocked) {
      setPrivateData(getDefaultHRPrivateData(initialProfile.fullName || employee.name || ''));
      setPrivateLoadError(null);
      setLoadingPrivate(false);
      setShowFullAccountNum(false);
      setShowFullSsoNum(false);
      setLoginLink(null);
      setGmailInput('');
      setGmailNotice(null);
      return;
    }

    let isCancelled = false;

    async function loadPrivateDoc() {
      setLoadingPrivate(true);
      setPrivateLoadError(null);
      try {
        const [loaded, linkedDoc] = await Promise.all([
          fetchHRPrivateEmployee(
            employee.uid,
            initialProfile.fullName || employee.name || ''
          ),
          fetchEmployeeLoginLink(employee.uid).catch(() => null),
        ]);
        if (!isCancelled) {
          setPrivateData(loaded);
          setLoginLink(linkedDoc);
          setGmailInput(linkedDoc?.email || '');
        }
      } catch (err: any) {
        console.error('Error loading HR private doc:', err);
        if (!isCancelled) {
          const code = err?.code || '';
          if (code === 'permission-denied' || String(err?.message || '').includes('permission')) {
            setPrivateLoadError(
              'ไม่มีสิทธิ์เข้าถึงข้อมูลลับ HR (เฉพาะอีเมลแอดมินที่ได้รับอนุญาตเท่านั้น) ระบบปิดปุ่มบันทึกข้อมูล'
            );
          } else {
            setPrivateLoadError(
              'โหลดข้อมูลลับ HR ไม่สำเร็จ กรุณากดโหลดใหม่ (ระบบปิดปุ่มบันทึกเพื่อป้องกันข้อมูลทับหาย)'
            );
          }
        }
      } finally {
        if (!isCancelled) {
          setLoadingPrivate(false);
        }
      }
    }

    loadPrivateDoc();
    return () => {
      isCancelled = true;
    };
  }, [isHrUnlocked, employee.uid, employee.name, initialProfile.fullName, privateReloadCount]);

  const handleSaveGmailLink = async () => {
    if (readOnly || !isHrUnlocked || savingGmail) return;
    setGmailNotice(null);
    setSavingGmail(true);
    try {
      const saved = await saveEmployeeLoginLink(
        employee.uid,
        gmailInput,
        hrUnlockedEmail || 'admin'
      );
      setLoginLink(saved);
      setGmailInput(saved.email);
      onGmailLinkedChange?.(employee.uid, saved.email);
      setGmailNotice({
        type: 'success',
        message: `ผูกอีเมล ${saved.email} สำเร็จ (พนักงานสามารถใช้บัญชี Google นี้เข้าสู่ระบบและดูข้อมูลตัวเองได้)`,
      });
    } catch (err: any) {
      setGmailNotice({
        type: 'error',
        message: err?.message || 'ไม่สามารถผูก Gmail ได้ กรุณาลองใหม่',
      });
    } finally {
      setSavingGmail(false);
    }
  };

  const handleUnlinkGmail = async () => {
    if (readOnly || !isHrUnlocked || savingGmail) return;
    setGmailNotice(null);
    setSavingGmail(true);
    try {
      await unlinkEmployeeLoginLink(employee.uid);
      setLoginLink(null);
      setGmailInput('');
      onGmailLinkedChange?.(employee.uid, null);
      setGmailNotice({
        type: 'success',
        message: 'ยกเลิกการผูก Gmail สำหรับดูข้อมูลตัวเองเรียบร้อยแล้ว',
      });
    } catch (err: any) {
      setGmailNotice({
        type: 'error',
        message: err?.message || 'ไม่สามารถยกเลิกการผูก Gmail ได้',
      });
    } finally {
      setSavingGmail(false);
    }
  };

  // When startDate or probationDays changes by user interaction, auto-recalculate probationEndDate
  const handleStartDateChange = (newStart: string) => {
    setStartDate(newStart);
    if (newStart) {
      setProbationEndDate(calculateProbationEndDate(newStart, probationDays));
    } else {
      setProbationEndDate('');
    }
  };

  const handleProbationDaysChange = (newDays: number) => {
    const validDays = Number.isFinite(newDays) && newDays >= 0 ? newDays : DEFAULT_PROBATION_DAYS;
    setProbationDays(validDays);
    if (startDate) {
      setProbationEndDate(calculateProbationEndDate(startDate, validDays));
    }
  };

  // Current & Previous Cycle Info (26 to 25)
  const { currentCycle, prevCycle } = useMemo(() => {
    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const cur = getOTCycleFromDate(todayStr);

    const [y, m] = cur.cycleKey.split('-').map(Number);
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    const prev = getOTCycleInfo(prevY, prevM);

    return { currentCycle: cur, prevCycle: prev };
  }, []);

  // Load approved advance requests for this employee only (with where employeeId & limit)
  const [loadingAdvances, setLoadingAdvances] = useState(true);
  const [currentCycleAdvanceTotal, setCurrentCycleAdvanceTotal] = useState(0);
  const [currentCycleAdvanceCount, setCurrentCycleAdvanceCount] = useState(0);
  const [prevCycleAdvanceTotal, setPrevCycleAdvanceTotal] = useState(0);
  const [prevCycleAdvanceCount, setPrevCycleAdvanceCount] = useState(0);

  useEffect(() => {
    let isCancelled = false;

    async function loadEmployeeAdvances() {
      setLoadingAdvances(true);
      try {
        const q = query(
          collection(db, 'advance_requests'),
          where('employeeId', '==', employee.uid),
          limit(50)
        );
        const snap = await getDocs(q);
        if (isCancelled) return;

        let curTotal = 0;
        let curCount = 0;
        let prvTotal = 0;
        let prvCount = 0;

        snap.forEach((docSnap) => {
          const data = docSnap.data() as Omit<AdvanceRequest, 'id'>;
          if (data.status !== 'approved') return;

          const reqCycle =
            data.cyclePeriod ||
            (data.requestDate ? getOTCycleFromDate(data.requestDate).cycleKey : '');
          const amt = Number(data.amount) || 0;

          if (reqCycle === currentCycle.cycleKey) {
            curTotal += amt;
            curCount += 1;
          } else if (reqCycle === prevCycle.cycleKey) {
            prvTotal += amt;
            prvCount += 1;
          }
        });

        setCurrentCycleAdvanceTotal(curTotal);
        setCurrentCycleAdvanceCount(curCount);
        setPrevCycleAdvanceTotal(prvTotal);
        setPrevCycleAdvanceCount(prvCount);
      } catch (err) {
        console.error('Error loading employee advance summary:', err);
      } finally {
        if (!isCancelled) {
          setLoadingAdvances(false);
        }
      }
    }

    loadEmployeeAdvances();
    return () => {
      isCancelled = true;
    };
  }, [employee.uid, currentCycle.cycleKey, prevCycle.cycleKey]);

  const cleanLastWorkingDate = lastWorkingDate.trim();
  const hasInvalidResignOrder = Boolean(
    cleanLastWorkingDate && startDate.trim() && cleanLastWorkingDate < startDate.trim()
  );

  const previewProfile: HRProfile = {
    fullName: fullName.trim() || employee.name,
    nickname: nickname.trim(),
    position: position.trim(),
    startDate,
    probationDays,
    probationEndDate,
    probationStatus,
    notEmployee: Boolean(initialProfile.notEmployee),
    employeeCode: employeeCode.trim(),
    ...(cleanLastWorkingDate ? { lastWorkingDate: cleanLastWorkingDate } : {}),
  };

  const modalTodayYMD = getLocalTodayYMD();
  const isResignDatePassed = isResignedBefore({ lastWorkingDate: cleanLastWorkingDate }, modalTodayYMD);
  const effectiveLinkedGmail = isHrUnlocked
    ? loadingPrivate
      ? linkedGmailEmail
      : loginLink?.email || ''
    : linkedGmailEmail;
  const shouldWarnUnlinkGmail = Boolean(isResignDatePassed && effectiveLinkedGmail.trim());

  const badge = getProbationBadgeInfo(previewProfile);
  const tenureText = calculateTenureText(startDate);

  // Calculated monthly SSO deduction = min(salary × % ÷ 100, เพดาน)
  const calculatedSsoFormulaAmount = useMemo(() => {
    return calculateMonthlySSODeduction(
      privateData.salary,
      privateData.ssoRatePercent,
      privateData.ssoCapAmount
    );
  }, [privateData.salary, privateData.ssoRatePercent, privateData.ssoCapAmount]);

  const isSaveBlocked =
    disabledSave ||
    hasInvalidResignOrder ||
    (isHrUnlocked && (loadingPrivate || Boolean(privateLoadError)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabledSave || (isHrUnlocked && (loadingPrivate || Boolean(privateLoadError)))) return;

    if (hasInvalidResignOrder) {
      setResignDateError('วันทำงานวันสุดท้ายต้องไม่น้อยกว่าวันเริ่มงาน');
      return;
    }
    setResignDateError(null);

    const cleanCode = employeeCode.trim();
    if (cleanCode) {
      const normalizedTarget = cleanCode.toUpperCase();
      for (const [otherUid, otherProf] of Object.entries(allProfiles)) {
        if (otherUid === employee.uid) continue;
        const otherCode = (otherProf?.employeeCode || '').trim().toUpperCase();
        if (otherCode && otherCode === normalizedTarget) {
          const otherUser = allUsers.find((u) => u.uid === otherUid);
          const ownerName = otherProf?.fullName || otherUser?.name || otherUid;
          setCodeDuplicateError(`รหัสพนักงาน "${cleanCode}" ซ้ำกับ "${ownerName}" กรุณาใช้รหัสอื่น`);
          return;
        }
      }
    }
    setCodeDuplicateError(null);
    await onSave(previewProfile, isHrUnlocked ? privateData : undefined);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <AnimalAvatar
              avatarEmoji={employee.avatarEmoji}
              identifier={employee.username || employee.uid}
              name={employee.name}
              size="md"
            />
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                ข้อมูลพนักงาน: {employee.name}
              </h3>
              <p className="text-[11px] text-slate-400">
                @{employee.username || 'member'} • รหัสผู้ใช้: {employee.uid.slice(0, 8)}...
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Basic Name, Employee Code & Position */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                ชื่อ-นามสกุลจริง
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="เช่น สมชาย ใจดี"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                รหัสพนักงาน
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={employeeCode}
                onChange={(e) => {
                  setEmployeeCode(e.target.value);
                  if (codeDuplicateError) setCodeDuplicateError(null);
                }}
                placeholder="เช่น TDE-001"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                ชื่อเล่น
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="เช่น ชาย"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                ตำแหน่ง
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="เช่น พนักงานตรวจสอบเคส, แอดมิน"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>
          </div>

          {codeDuplicateError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{codeDuplicateError}</span>
            </div>
          )}

          {/* Start Date, Probation Days, Probation End Date */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                วันเริ่มงานและการทดลองงาน
              </span>
              <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                อายุงาน: {tenureText}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  วันเริ่มงาน
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  จำนวนวันโปร (ค่าเริ่ม 119)
                </label>
                <input
                  type="number"
                  min={0}
                  max={3650}
                  value={probationDays}
                  onChange={(e) => handleProbationDaysChange(parseInt(e.target.value, 10))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  วันผ่านโปร (แก้เองได้)
                </label>
                <input
                  type="date"
                  value={probationEndDate}
                  onChange={(e) => setProbationEndDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                />
              </div>
            </div>

            {/* Probation Status & Quick Pass Button */}
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  สถานะโปรปัจจุบัน:
                </span>
                <span
                  className={clsx(
                    'px-2.5 py-0.5 rounded-full text-[11px] font-bold border',
                    badge.badgeClass
                  )}
                >
                  {badge.label}
                </span>
              </div>

              {!readOnly && (
                <div className="flex items-center gap-2">
                  {probationStatus !== 'passed' ? (
                    <button
                      type="button"
                      onClick={() => setProbationStatus('passed')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 shadow-2xs transition cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>ยืนยันผ่านโปร</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setProbationStatus('probation')}
                      className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-slate-700 dark:text-slate-200 text-[11px] font-semibold transition cursor-pointer"
                    >
                      เปลี่ยนกลับเป็นทดลองงาน
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Resignation / Last Working Date Section */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <UserMinus className="w-3.5 h-3.5 text-rose-500" />
                ลาออก
              </span>
              {!readOnly && lastWorkingDate && (
                <button
                  type="button"
                  onClick={() => {
                    setLastWorkingDate('');
                    setResignDateError(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-[11px] font-bold transition cursor-pointer"
                >
                  ล้างวันลาออก
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  วันทำงานวันสุดท้าย
                </label>
                <input
                  type="date"
                  disabled={readOnly}
                  value={lastWorkingDate}
                  onChange={(e) => {
                    setLastWorkingDate(e.target.value);
                    setResignDateError(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs disabled:opacity-60"
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed sm:pt-4">
                ระบบจะคิดเงินเดือนถึงวันนี้ และปิดการเข้าเว็บตั้งแต่วันถัดไป
              </p>
            </div>

            {(hasInvalidResignOrder || resignDateError) && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {resignDateError || 'วันทำงานวันสุดท้ายต้องไม่น้อยกว่าวันเริ่มงาน'}
                </span>
              </div>
            )}

            {shouldWarnUnlinkGmail && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  บันทึกแล้วควรกดยกเลิกผูก Gmail ด้านล่างด้วย เพื่อปิดการเข้าถึงข้อมูลถาวร
                </span>
              </div>
            )}
          </div>

          {/* Read-only Approved Advance Requests Summary (Current & Previous Cycle) */}
          <div className="p-3.5 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/50 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                ยอดเบิกเงินล่วงหน้า (แอดวานซ์) ที่อนุมัติแล้ว
              </span>
              <span className="text-[10px] text-slate-400">ข้อมูลอ่านอย่างเดียว (ตัดรอบ 26 - 25)</span>
            </div>

            {loadingAdvances ? (
              <div className="py-3 text-center text-slate-400 text-[11px]">
                กำลังโหลดข้อมูลยอดเบิกล่วงหน้า...
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/70 dark:border-emerald-900/50">
                  <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    รอบปัจจุบัน ({currentCycle.cycleLabel.replace('รอบตัดยอด ', '')})
                  </div>
                  <div className="text-base font-black text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                    {currentCycleAdvanceTotal.toLocaleString()} บาท
                  </div>
                  <div className="text-[10px] text-slate-400">
                    อนุมัติแล้ว {currentCycleAdvanceCount} รายการ ({currentCycle.periodLabel})
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    รอบก่อนหน้า ({prevCycle.cycleLabel.replace('รอบตัดยอด ', '')})
                  </div>
                  <div className="text-base font-black text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                    {prevCycleAdvanceTotal.toLocaleString()} บาท
                  </div>
                  <div className="text-[10px] text-slate-400">
                    อนุมัติแล้ว {prevCycleAdvanceCount} รายการ ({prevCycle.periodLabel})
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* SECTION: HR CONFIDENTIAL DATA (hr_private/{employeeId}) */}
          <div className="p-4 rounded-xl border-2 border-amber-300/80 dark:border-amber-800/80 bg-amber-50/30 dark:bg-amber-950/20 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-200/70 dark:border-amber-800/60">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    ข้อมูลลับ HR (เงินเดือน บัญชีธนาคาร และประกันสังคม)
                  </h4>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    เก็บแยกใน hr_private เฉพาะแอดมินที่ยืนยันตัวตนด้วยอีเมลเท่านั้น
                  </p>
                </div>
              </div>

              {isHrUnlocked ? (
                <button
                  type="button"
                  onClick={onLockHr}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer shadow-2xs"
                >
                  <Lock className="w-3 h-3" />
                  <span>ล็อกข้อมูลลับ</span>
                </button>
              ) : null}
            </div>

            {!isHrUnlocked ? (
              <div className="py-5 px-3 text-center space-y-2.5">
                <Lock className="w-7 h-7 text-amber-500 mx-auto" />
                <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                  ข้อมูลส่วนนี้ถูกล็อกไว้ กรุณายืนยันตัวตนด้วยอีเมลแอดมินเพื่อเปิดดูหรือแก้ไข
                </p>
                <button
                  type="button"
                  onClick={onRequestUnlock}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>ยืนยันตัวตนแอดมินเพื่อดูข้อมูลลับ</span>
                </button>
              </div>
            ) : loadingPrivate ? (
              <div className="py-6 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-amber-600" />
                <span>กำลังโหลดข้อมูลลับเฉพาะบุคคล...</span>
              </div>
            ) : privateLoadError ? (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="font-semibold text-xs">{privateLoadError}</span>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setPrivateReloadCount((c) => c + 1)}
                    className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>ลองโหลดใหม่</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Gmail สำหรับดูข้อมูลตัวเอง (employee_logins/{employeeId}) */}
                <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/80 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[11px] font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>Gmail สำหรับดูข้อมูลตัวเอง (1 อีเมลผูกได้แค่ 1 พนักงาน)</span>
                    </label>
                    {loginLink?.email ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 text-[10px] font-bold">
                        ผูกแล้ว: {loginLink.email}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-semibold">
                        ยังไม่ได้ผูก Gmail
                      </span>
                    )}
                  </div>

                  {!readOnly && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="email"
                        value={gmailInput}
                        onChange={(e) => setGmailInput(e.target.value.toLowerCase())}
                        placeholder="เช่น employee@gmail.com"
                        disabled={savingGmail}
                        className="flex-1 px-3 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={savingGmail || !gmailInput.trim()}
                          onClick={handleSaveGmailLink}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Save className="w-3 h-3" />
                          <span>{savingGmail ? 'กำลังบันทึก...' : 'บันทึกการผูก'}</span>
                        </button>
                        {loginLink?.email && (
                          <button
                            type="button"
                            disabled={savingGmail}
                            onClick={handleUnlinkGmail}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/70 hover:bg-rose-200 dark:hover:bg-rose-900 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            ยกเลิกการผูก
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {gmailNotice && (
                    <div
                      className={clsx(
                        'p-2 rounded-lg text-[11px] font-semibold flex items-center gap-1.5',
                        gmailNotice.type === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                          : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                      )}
                    >
                      {gmailNotice.type === 'success' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{gmailNotice.message}</span>
                    </div>
                  )}
                </div>

                {/* Bank Info & Salary */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      ธนาคาร
                    </label>
                    <input
                      type="text"
                      value={privateData.bankName}
                      onChange={(e) =>
                        setPrivateData((prev) => ({ ...prev, bankName: e.target.value }))
                      }
                      placeholder="เช่น กสิกรไทย, ไทยพาณิชย์, กรุงเทพ"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      ชื่อบัญชี
                    </label>
                    <input
                      type="text"
                      value={privateData.accountName}
                      onChange={(e) =>
                        setPrivateData((prev) => ({ ...prev, accountName: e.target.value }))
                      }
                      placeholder="ชื่อ-นามสกุล หน้าสมุดบัญชี"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>

                  {/* Account Number with Masked Display + Toggle */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        เลขบัญชี
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowFullAccountNum((v) => !v)}
                        className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        {showFullAccountNum ? (
                          <>
                            <EyeOff className="w-3 h-3" />
                            <span>ซ่อนบางส่วน</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3 h-3" />
                            <span>กดดูเต็ม / แก้ไข</span>
                          </>
                        )}
                      </button>
                    </div>
                    {showFullAccountNum ? (
                      <input
                        type="text"
                        value={privateData.accountNumber}
                        onChange={(e) =>
                          setPrivateData((prev) => ({ ...prev, accountNumber: e.target.value }))
                        }
                        placeholder="กรอกเลขที่บัญชีธนาคาร"
                        className="w-full px-3 py-1.5 rounded-lg border border-indigo-400 dark:border-indigo-600 bg-white dark:bg-slate-900 font-mono text-xs"
                      />
                    ) : (
                      <div
                        onClick={() => setShowFullAccountNum(true)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800 font-mono text-xs text-slate-700 dark:text-slate-200 flex items-center justify-between cursor-pointer"
                        title="คลิกเพื่อดูเลขเต็มหรือแก้ไข"
                      >
                        <span>{maskSensitiveNumber(privateData.accountNumber)}</span>
                        <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-sans font-bold">
                          ดูเต็ม
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Salary */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      อัตราเงินเดือน (บาท)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={privateData.salary}
                      onChange={(e) =>
                        setPrivateData((prev) => ({
                          ...prev,
                          salary: parseFloat(e.target.value) || 0,
                        }))
                      }
                      placeholder="0"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs font-bold"
                    />
                  </div>
                </div>

                {/* Social Security (SSO) & Citizen ID Info */}
                <div className="pt-2.5 border-t border-amber-200/60 dark:border-amber-800/50 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* SSO Number / Citizen ID with Masked Display + Toggle */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          เลขประกันสังคม / เลขบัตรประชาชน (13 หลัก)
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowFullSsoNum((v) => !v)}
                          className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          {showFullSsoNum ? (
                            <>
                              <EyeOff className="w-3 h-3" />
                              <span>ซ่อนบางส่วน</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" />
                              <span>กดดูเต็ม / แก้ไข</span>
                            </>
                          )}
                        </button>
                      </div>
                      {showFullSsoNum ? (
                        <input
                          type="text"
                          value={privateData.ssoNumber}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, ssoNumber: e.target.value }))
                          }
                          placeholder="กรอกเลขบัตรประชาชน / ประกันสังคม 13 หลัก"
                          className="w-full px-3 py-1.5 rounded-lg border border-indigo-400 dark:border-indigo-600 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      ) : (
                        <div
                          onClick={() => setShowFullSsoNum(true)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800 font-mono text-xs text-slate-700 dark:text-slate-200 flex items-center justify-between cursor-pointer"
                          title="คลิกเพื่อดูเลขเต็มหรือแก้ไข"
                        >
                          <span>{maskSensitiveNumber(privateData.ssoNumber)}</span>
                          <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-sans font-bold">
                            ดูเต็ม
                          </span>
                        </div>
                      )}
                    </div>

                    {/* SSO Status */}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        สถานะประกันสังคม
                      </label>
                      <select
                        value={privateData.ssoStatus}
                        onChange={(e) =>
                          setPrivateData((prev) => ({
                            ...prev,
                            ssoStatus: e.target.value as HRSSOStatus,
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer"
                      >
                        <option value="enrolled">เข้าประกันสังคม (enrolled)</option>
                        <option value="not_enrolled">ยังไม่เข้าประกันสังคม (not_enrolled)</option>
                      </select>
                    </div>
                  </div>

                  {/* Rate %, Cap Amount & Calculated Monthly SSO Deduction */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        อัตราหักประกันสังคม (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.1"
                        value={privateData.ssoRatePercent}
                        onChange={(e) =>
                          setPrivateData((prev) => ({
                            ...prev,
                            ssoRatePercent:
                              e.target.value === ''
                                ? 0
                                : parseFloat(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        เพดานหักสูงสุด (บาท)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={privateData.ssoCapAmount}
                        onChange={(e) =>
                          setPrivateData((prev) => ({
                            ...prev,
                            ssoCapAmount:
                              e.target.value === ''
                                ? 0
                                : parseFloat(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                      />
                    </div>

                    <div className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800">
                      <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        ยอดหักประกันสังคม/เดือน
                      </div>
                      <div className="text-sm font-black text-amber-700 dark:text-amber-400 tabular-nums">
                        {calculatedSsoFormulaAmount.toLocaleString()} บาท
                        {privateData.ssoStatus === 'not_enrolled' && (
                          <span className="ml-1 text-[10px] font-normal text-slate-400">
                            (ยังไม่เข้า สปส.)
                          </span>
                        )}
                      </div>
                      <div className="text-[9px] text-slate-400">
                        สูตร: min({(privateData.salary || 0).toLocaleString()} ×{' '}
                        {privateData.ssoRatePercent}% ÷ 100,{' '}
                        {(privateData.ssoCapAmount || 0).toLocaleString()})
                      </div>
                    </div>
                  </div>

                  {/* Address according to National ID Card (for 50 ทวิ) */}
                  <div className="pt-2 border-t border-amber-200/60 dark:border-amber-800/50">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      ที่อยู่ตามบัตรประชาชน (ใช้แสดงในหนังสือรับรองการหักภาษี ณ ที่จ่าย 50 ทวิ)
                    </label>
                    <textarea
                      rows={2}
                      value={privateData.address || ''}
                      onChange={(e) =>
                        setPrivateData((prev) => ({ ...prev, address: e.target.value }))
                      }
                      placeholder="เช่น 123/45 หมู่ 6 ต.บางรักพัฒนา อ.บางบัวทอง จ.นนทบุรี 11110"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>

                  {/* Additional Employee Self-Service Fields (หมวด ก - ซ) */}
                  <div className="pt-3 border-t border-amber-200/60 dark:border-amber-800/50 space-y-3">
                    <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      ข้อมูลส่วนบุคคลเพิ่มเติม (หมวด ก – ซ)
                    </div>

                    {/* ก. ข้อมูลส่วนตัว & ข. วันหมดอายุบัตร */}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          คำนำหน้า
                        </label>
                        <select
                          value={privateData.title || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, title: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        >
                          <option value="">- ไม่ระบุ -</option>
                          <option value="นาย">นาย</option>
                          <option value="นาง">นาง</option>
                          <option value="นางสาว">นางสาว</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ชื่อจริง (ไทย)
                        </label>
                        <input
                          type="text"
                          value={privateData.firstNameTh || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, firstNameTh: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          นามสกุล (ไทย)
                        </label>
                        <input
                          type="text"
                          value={privateData.lastNameTh || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, lastNameTh: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          สถานภาพสมรส
                        </label>
                        <select
                          value={privateData.maritalStatus || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, maritalStatus: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        >
                          <option value="">- ไม่ระบุ -</option>
                          <option value="โสด">โสด</option>
                          <option value="สมรส">สมรส</option>
                          <option value="หย่า">หย่า</option>
                          <option value="หม้าย">หม้าย</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ชื่อจริง (อังกฤษ)
                        </label>
                        <input
                          type="text"
                          value={privateData.firstNameEn || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, firstNameEn: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          นามสกุล (อังกฤษ)
                        </label>
                        <input
                          type="text"
                          value={privateData.lastNameEn || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, lastNameEn: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          วันเกิด
                        </label>
                        <input
                          type="date"
                          value={privateData.birthDate || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, birthDate: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          วันหมดอายุบัตรประชาชน
                        </label>
                        <input
                          type="date"
                          value={privateData.idCardExpiry || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, idCardExpiry: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                    </div>

                    {/* ค. ติดต่อ */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ที่อยู่ปัจจุบัน
                        </label>
                        <textarea
                          rows={2}
                          value={privateData.currentAddress || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, currentAddress: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          เบอร์มือถือ
                        </label>
                        <input
                          type="text"
                          value={privateData.phone || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, phone: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          อีเมล
                        </label>
                        <input
                          type="email"
                          value={privateData.email || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, email: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          LINE ID
                        </label>
                        <input
                          type="text"
                          value={privateData.lineId || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, lineId: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                    </div>

                    {/* ง. ผู้ติดต่อฉุกเฉิน */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ชื่อผู้ติดต่อฉุกเฉิน
                        </label>
                        <input
                          type="text"
                          value={privateData.emergencyName || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, emergencyName: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ความสัมพันธ์ (ฉุกเฉิน)
                        </label>
                        <input
                          type="text"
                          value={privateData.emergencyRelation || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              emergencyRelation: e.target.value,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          เบอร์โทรฉุกเฉิน
                        </label>
                        <input
                          type="text"
                          value={privateData.emergencyPhone || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              emergencyPhone: e.target.value,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                    </div>

                    {/* ฉ. ประกันสังคมเพิ่มเติม & ซ. การศึกษา */}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          รพ. ประกันสังคมที่ต้องการ
                        </label>
                        <input
                          type="text"
                          value={privateData.ssoHospital || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, ssoHospital: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          เคยมีประกันสังคมมาก่อน
                        </label>
                        <select
                          value={privateData.hadSsoBefore || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, hadSsoBefore: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        >
                          <option value="">- ไม่ระบุ -</option>
                          <option value="เคยมี">เคยมี</option>
                          <option value="ไม่เคย">ไม่เคย</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          วุฒิการศึกษาสูงสุด
                        </label>
                        <input
                          type="text"
                          value={privateData.educationLevel || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({ ...prev, educationLevel: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ชื่อสถานศึกษา
                        </label>
                        <input
                          type="text"
                          value={privateData.educationInstitute || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              educationInstitute: e.target.value,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                    </div>

                    {/* ช. ลดหย่อนภาษี */}
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          คู่สมรสมีรายได้หรือไม่
                        </label>
                        <select
                          value={privateData.spouseHasIncome || ''}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              spouseHasIncome: e.target.value,
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        >
                          <option value="">- ไม่ระบุ -</option>
                          <option value="ไม่มีคู่สมรส">ไม่มีคู่สมรส</option>
                          <option value="มีรายได้">มีรายได้</option>
                          <option value="ไม่มีรายได้">ไม่มีรายได้</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          จำนวนบุตร (คน)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={privateData.childrenCount ?? 0}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              childrenCount: Math.max(0, parseInt(e.target.value, 10) || 0),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          อุปการะบิดามารดา (0-4)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={4}
                          value={privateData.parentsSupportedCount ?? 0}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              parentsSupportedCount: Math.min(
                                4,
                                Math.max(0, parseInt(e.target.value, 10) || 0)
                              ),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ประกันชีวิต/ปี (บาท)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={privateData.lifeInsurancePerYear ?? 0}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              lifeInsurancePerYear: Math.max(0, parseFloat(e.target.value) || 0),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                          ประกันสุขภาพ/ปี (บาท)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={privateData.healthInsurancePerYear ?? 0}
                          onChange={(e) =>
                            setPrivateData((prev) => ({
                              ...prev,
                              healthInsurancePerYear: Math.max(0, parseFloat(e.target.value) || 0),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {readOnly ? 'ปิดหน้าต่าง' : 'ยกเลิก'}
            </button>
            {readOnly ? (
              <span className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold border border-slate-200 dark:border-slate-700">
                โหมดดูอย่างเดียว (ผู้บริหาร)
              </span>
            ) : (
              <button
                type="submit"
                disabled={isSaveBlocked}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isHrUnlocked ? 'บันทึกข้อมูลพื้นฐานและข้อมูลลับ' : 'บันทึกข้อมูลพื้นฐาน'}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

// ===============================================================
// Sub-Modal 2: Not-Employee Account Settings
// ===============================================================

function NotEmployeeSettingsModal({
  users,
  profiles,
  disabledSave,
  onClose,
  onSave,
}: {
  users: Array<{ uid: string; name: string; username?: string; avatarEmoji?: string; role?: string }>;
  profiles: Record<string, HRProfile>;
  disabledSave: boolean;
  onClose: () => void;
  onSave: (notEmployeeMap: Record<string, boolean>) => Promise<void>;
}) {
  const [notEmpMap, setNotEmpMap] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    users.forEach((u) => {
      map[u.uid] = Boolean(profiles[u.uid]?.notEmployee);
    });
    return map;
  });

  const handleToggle = (uid: string) => {
    setNotEmpMap((prev) => ({
      ...prev,
      [uid]: !prev[uid],
    }));
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg p-5 space-y-4 max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400">
              <UserMinus className="w-4 h-4" />
            </span>
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                ตั้งค่าบัญชีที่ไม่ใช่พนักงาน (ซ่อนจากตาราง HR)
              </h4>
              <p className="text-[11px] text-slate-400">
                ติ๊กเลือกบัญชีที่ไม่ใช่พนักงาน (เช่น บัญชีระบบ หรือผู้บริหาร) เพื่อไม่แสดงในตาราง HR
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 pr-1 space-y-2">
          {users.map((u) => {
            const isNotEmp = Boolean(notEmpMap[u.uid]);
            return (
              <label
                key={u.uid}
                className={clsx(
                  'p-2.5 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition',
                  isNotEmp
                    ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AnimalAvatar
                    avatarEmoji={u.avatarEmoji}
                    identifier={u.username || u.uid}
                    name={u.name}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {u.name}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      @{u.username || 'member'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="checkbox"
                    checked={isNotEmp}
                    onChange={() => handleToggle(u.uid)}
                    className="rounded text-rose-600 focus:ring-rose-500 w-4 h-4 cursor-pointer"
                  />
                  <span
                    className={clsx(
                      'text-xs font-semibold',
                      isNotEmp
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                    )}
                  >
                    ไม่ใช่พนักงาน
                  </span>
                </div>
              </label>
            );
          })}
        </div>

        <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={disabledSave}
            onClick={() => onSave(notEmpMap)}
            className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md active:scale-98 disabled:opacity-50 cursor-pointer"
          >
            บันทึกการตั้งค่า
          </button>
        </div>
      </div>
    </div>
  );
}

// ===============================================================
// Sub-Modal 3: HR Admin Email & Password Verification Modal
// ===============================================================

function HrAdminUnlockModal({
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
      // Clear password from memory immediately
      setPassword('');
      onSuccess(fbUser.email || email.trim());
    } catch (err: any) {
      console.error('HR Admin email verification failed:', err);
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
                ยืนยันตัวตนแอดมินเพื่อดูข้อมูลลับ HR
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
// Sub-Modal 4: Profile Request 3-Column Comparison & Approval Modal
// ===============================================================

function ProfileRequestComparisonModal({
  request,
  currentProfiles,
  adminEmail,
  onClose,
  onApproved,
  onRejected,
}: {
  request: ProfileRequestDoc;
  currentProfiles: Record<string, HRProfile>;
  adminEmail: string;
  onClose: () => void;
  onApproved: (updatedProfiles: Record<string, HRProfile>) => void;
  onRejected: () => void;
}) {
  const [loadingOld, setLoadingOld] = useState(true);
  const [oldPrivate, setOldPrivate] = useState<HRPrivateData>(() =>
    getDefaultHRPrivateData(request.employeeName)
  );
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const curProfile = useMemo(
    () => currentProfiles[request.employeeId] || getDefaultHRProfile(request.employeeName),
    [currentProfiles, request.employeeId, request.employeeName]
  );

  useEffect(() => {
    let isCancelled = false;
    async function loadCurrentPrivate() {
      setLoadingOld(true);
      try {
        const priv = await fetchHRPrivateEmployee(request.employeeId, request.employeeName);
        if (!isCancelled) {
          setOldPrivate(priv);
        }
      } catch (err) {
        console.error('Error loading employee private data for comparison:', err);
      } finally {
        if (!isCancelled) {
          setLoadingOld(false);
        }
      }
    }
    loadCurrentPrivate();
    return () => {
      isCancelled = true;
    };
  }, [request.employeeId, request.employeeName]);

  const rows = useMemo(() => {
    const reqData = request.data || {};
    return ALL_SELF_PROFILE_KEYS.map((key) => {
      const label = SELF_PROFILE_FIELD_LABELS[key] || key;
      const oldRaw =
        key === 'nickname'
          ? curProfile.nickname
          : (oldPrivate as unknown as Record<string, unknown>)[key];
      const newRaw = (reqData as unknown as Record<string, unknown>)[key];

      const hasNewValue =
        newRaw !== undefined && newRaw !== null && String(newRaw).trim() !== '';
      const oldStr =
        oldRaw !== undefined && oldRaw !== null && String(oldRaw).trim() !== ''
          ? String(oldRaw).trim()
          : '-';
      const newStr = hasNewValue ? String(newRaw).trim() : oldStr;
      const isChanged = hasNewValue && newStr !== oldStr;

      return {
        key,
        label,
        oldStr,
        newStr: hasNewValue ? String(newRaw).trim() : '(ไม่เปลี่ยน)',
        isChanged,
        hasNewValue,
      };
    });
  }, [request.data, curProfile.nickname, oldPrivate]);

  const handleApprove = async () => {
    if (processing) return;
    setProcessing(true);
    setErrorMsg(null);
    try {
      const res = await approveEmployeeProfileRequest({
        request,
        currentProfiles,
        actorEmail: adminEmail,
      });
      onApproved(res.updatedProfiles);
    } catch (err) {
      console.error('Error approving profile request:', err);
      setErrorMsg('เกิดข้อผิดพลาดในการอนุมัติคำขอ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setProcessing(false);
    }
  };

  const handleReject = async () => {
    if (processing) return;
    if (!rejectReason.trim()) {
      setErrorMsg('กรุณากรอกเหตุผลที่ไม่อนุมัติคำขอแก้ไขข้อมูล');
      return;
    }
    setProcessing(true);
    setErrorMsg(null);
    try {
      await rejectEmployeeProfileRequest({
        request,
        rejectReason: rejectReason.trim(),
        currentProfiles,
        actorEmail: adminEmail,
      });
      onRejected();
    } catch (err) {
      console.error('Error rejecting profile request:', err);
      setErrorMsg('เกิดข้อผิดพลาดในการปฏิเสธคำขอ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl p-5 space-y-4 max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              เปรียบเทียบคำขอแก้ไขข้อมูล: {request.employeeName}
            </h3>
            <p className="text-[11px] text-slate-400">
              ส่งเมื่อ:{' '}
              {request.submittedAt ? new Date(request.submittedAt).toLocaleString('th-TH') : '-'} •
              สถานะ: {request.status}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Red Warning Badge if Account Number is Changed */}
        {rows.some((r) => r.key === 'accountNumber' && r.isChanged) && (
          <div className="p-3 rounded-xl bg-rose-600 text-white text-xs font-extrabold flex items-center gap-2 shadow-sm shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>เปลี่ยนบัญชีรับเงิน — โปรดยืนยันกับพนักงานก่อนอนุมัติ</span>
          </div>
        )}

        {/* 3-Column Comparison Table: ช่อง | ค่าเดิม | ค่าใหม่ */}
        <div className="overflow-y-auto flex-1 border border-slate-200 dark:border-slate-800 rounded-xl">
          {loadingOld ? (
            <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-indigo-500" />
              <span>กำลังโหลดข้อมูลปัจจุบันของพนักงานเพื่อเปรียบเทียบ...</span>
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 font-bold sticky top-0">
                  <th className="px-3.5 py-2.5 text-left w-1/3">ช่องข้อมูล</th>
                  <th className="px-3.5 py-2.5 text-left w-1/3">ค่าเดิม (ในระบบ HR)</th>
                  <th className="px-3.5 py-2.5 text-left w-1/3">ค่าใหม่ (ที่พนักงานส่งมา)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr
                    key={r.key}
                    className={clsx(
                      r.isChanged
                        ? 'bg-amber-50/80 dark:bg-amber-950/30 font-semibold'
                        : 'bg-white dark:bg-slate-900 opacity-65'
                    )}
                  >
                    <td className="px-3.5 py-2.5 text-slate-800 dark:text-slate-200">
                      <div className="flex items-center gap-1.5">
                        <span>{r.label}</span>
                        {r.isChanged && (
                          <span className="px-1.5 py-0.2 rounded bg-amber-500 text-white text-[9px] font-extrabold">
                            เปลี่ยน
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-600 dark:text-slate-400 break-all">
                      {r.oldStr}
                    </td>
                    <td
                      className={clsx(
                        'px-3.5 py-2.5 font-mono break-all',
                        r.isChanged
                          ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                          : 'text-slate-400'
                      )}
                    >
                      {r.newStr}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Reject Reason Input when Rejecting */}
        {showRejectBox && request.status === 'pending' && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2 shrink-0">
            <label className="block text-xs font-bold text-rose-800 dark:text-rose-300">
              ระบุเหตุผลที่ไม่อนุมัติ (บังคับกรอก) <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="เช่น เลขบัญชีไม่ตรงกับชื่อพนักงาน หรือข้อมูลที่อยู่ไม่ครบถ้วน"
              className="w-full px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-xs"
            />
          </div>
        )}

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Footer Actions */}
        <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>

          {request.status === 'pending' && (
            <div className="flex items-center gap-2">
              {!showRejectBox ? (
                <button
                  type="button"
                  disabled={processing || loadingOld}
                  onClick={() => setShowRejectBox(true)}
                  className="px-4 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/70 hover:bg-rose-100 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                >
                  ไม่อนุมัติ
                </button>
              ) : (
                <button
                  type="button"
                  disabled={processing || loadingOld}
                  onClick={handleReject}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  {processing ? 'กำลังบันทึก...' : 'ยืนยันไม่อนุมัติ'}
                </button>
              )}

              <button
                type="button"
                disabled={processing || loadingOld}
                onClick={handleApprove}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-md transition cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{processing ? 'กำลังอนุมัติ...' : 'อนุมัติและอัปเดตข้อมูล'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===============================================================
// Sub-Modal 5: Generate Employee Codes by Tenure Modal
// ===============================================================

function GenerateEmployeeCodesModal({
  employees,
  profiles,
  actorName,
  onClose,
  onSaved,
}: {
  employees: Array<{ uid: string; name: string; username?: string }>;
  profiles: Record<string, HRProfile>;
  actorName: string;
  onClose: () => void;
  onSaved: (updatedProfiles: Record<string, HRProfile>, assignedCount: number) => void;
}) {
  const [prefix, setPrefix] = useState<string>('TDE');
  const [loadingPrefix, setLoadingPrefix] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;
    async function loadPrefix() {
      setLoadingPrefix(true);
      try {
        const cfg = await fetchPayrollSettings();
        if (!isCancelled && cfg.employeeCodePrefix && cfg.employeeCodePrefix.trim()) {
          setPrefix(cfg.employeeCodePrefix.trim());
        }
      } catch {
        // fallback to 'TDE'
      } finally {
        if (!isCancelled) {
          setLoadingPrefix(false);
        }
      }
    }
    loadPrefix();
    return () => {
      isCancelled = true;
    };
  }, []);

  const plan = useMemo<EmployeeCodePlanResult>(() => {
    return buildEmployeeCodeAssignmentPlan(employees, profiles, prefix);
  }, [employees, profiles, prefix]);

  const handleConfirmSave = async () => {
    if (saving || plan.assignments.length === 0) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const employeesMap: Record<string, { uid: string; name: string }> = {};
      employees.forEach((e) => {
        employeesMap[e.uid] = { uid: e.uid, name: e.name };
      });
      const updated = await batchSaveAssignedEmployeeCodes(
        profiles,
        plan.assignments,
        employeesMap,
        actorName
      );
      onSaved(updated, plan.assignments.length);
    } catch (err) {
      console.error('Error batch saving employee codes:', err);
      setErrorMsg('ไม่สามารถบันทึกรหัสพนักงานได้ กรุณาตรวจสอบสิทธิ์หรือลองใหม่อีกครั้ง');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl p-5 space-y-4 max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                ออกรหัสพนักงานเรียงตามอายุงาน
              </h3>
              <p className="text-[11px] text-slate-400">
                รหัสนำหน้า: <strong className="font-mono text-indigo-600 dark:text-indigo-400">{plan.prefix}</strong> •
                เรียงตามวันเริ่มงานเก่า → ใหม่ (ถ้าวันเริ่มงานเท่ากันเรียงตามชื่อ)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loadingPrefix ? (
          <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-indigo-500" />
            <span>กำลังโหลดการตั้งค่ารหัสพนักงาน...</span>
          </div>
        ) : (
          <div className="overflow-y-auto flex-1 space-y-4 text-xs pr-1">
            {/* Summary Info */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">จะได้รับรหัสรอบนี้</div>
                <div className="text-lg font-black text-indigo-700 dark:text-indigo-300 mt-0.5 tabular-nums">
                  {plan.assignments.length} <span className="text-xs font-normal">คน</span>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">มีรหัสอยู่แล้ว</div>
                <div className="text-lg font-black text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                  {plan.alreadyAssignedCount} <span className="text-xs font-normal">คน</span>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                <div className="text-[10px] text-amber-700 dark:text-amber-300">ยังไม่ได้ใส่วันเริ่มงาน</div>
                <div className="text-lg font-black text-amber-800 dark:text-amber-200 mt-0.5 tabular-nums">
                  {plan.missingStartDate.length} <span className="text-xs font-normal">คน</span>
                </div>
              </div>
            </div>

            {/* Preview Table: ชื่อ / วันเริ่มงาน / รหัสที่จะได้ */}
            <div className="space-y-2">
              <div className="font-bold text-slate-800 dark:text-slate-200">
                ตารางตรวจสอบก่อนบันทึก (ชื่อ / วันเริ่มงาน / รหัสที่จะได้)
              </div>
              {plan.assignments.length === 0 ? (
                <div className="p-6 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 text-slate-500">
                  ไม่มีพนักงานที่ต้องออกรหัสใหม่ (ทุกคนที่มีวันเริ่มงานได้รับรหัสครบแล้ว)
                </div>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 font-bold">
                        <th className="px-3.5 py-2.5 text-left">ชื่อ</th>
                        <th className="px-3.5 py-2.5 text-center">วันเริ่มงาน</th>
                        <th className="px-3.5 py-2.5 text-right">รหัสที่จะได้</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {plan.assignments.map((item) => (
                        <tr key={item.uid} className="bg-white dark:bg-slate-900">
                          <td className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-white">
                            {item.fullName}
                            {item.fullName !== item.name && (
                              <span className="ml-1.5 text-[10px] text-slate-400 font-normal">
                                ({item.name})
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-center font-mono text-slate-700 dark:text-slate-300">
                            {item.startDate}
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/80 border border-indigo-200 dark:border-indigo-800 font-mono font-bold text-indigo-700 dark:text-indigo-300">
                              {item.assignedCode}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Skipped List: ยังไม่ได้ใส่วันเริ่มงาน */}
            {plan.missingStartDate.length > 0 && (
              <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 space-y-2">
                <div className="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>ยังไม่ได้ใส่วันเริ่มงาน (ข้ามไป {plan.missingStartDate.length} คน)</span>
                </div>
                <p className="text-[11px] text-amber-700 dark:text-amber-300/90">
                  กรุณาใส่วันเริ่มงานให้พนักงานด้านล่างนี้ก่อน แล้วกดปุ่ม "ออกรหัสพนักงาน" อีกครั้ง:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {plan.missingStartDate.map((emp) => (
                    <span
                      key={emp.uid}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-slate-800 dark:text-slate-200 font-semibold text-[11px]"
                    >
                      {emp.fullName}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={loadingPrefix || saving || plan.assignments.length === 0}
            onClick={handleConfirmSave}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {saving
                ? 'กำลังบันทึก...'
                : `ยืนยันบันทึกรหัสพนักงาน (${plan.assignments.length} คน)`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}


