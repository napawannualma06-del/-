import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Banknote,
  Briefcase,
  Calendar,
  CalendarCheck,
  CalendarOff,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  LayoutGrid,
  Receipt,
  RefreshCw,
  Save,
  ShieldAlert,
  User,
  X,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { clsx } from 'clsx';
import { auth, db } from '../lib/firebase';
import { useStore } from '../store/useStore';
import {
  AdvanceRequest,
  EmployeeSelfSubmittedFields,
  HRPrivateData,
  HRProfile,
  LeaveRequest,
  OvertimeRequest,
  ProfileMaskedSummary,
  ProfileStatusDoc,
  ShiftTemplate,
} from '../types';
import {
  calculateTenureText,
  fetchEmployeeProfileStatus,
  fetchHRPrivateEmployee,
  fetchHRProfiles,
  findEmployeeIdByGoogleEmail,
  getDefaultHRProfile,
  getProbationBadgeInfo,
  isEmployeeGoogleAuthUser,
  isHrAdminAuthUser,
  signInEmployeeWithGoogle,
  signOutEmployeeGoogleSession,
  submitEmployeeProfileRequest,
  validateThaiIdCard13Digits,
} from '../lib/hrService';
import {
  fetchMyLeaveRequests,
  formatLocalDateISO,
  formatThaiDate,
  formatThaiDateRange,
  getLeaveTypeConfig,
} from '../lib/leaveService';
import { getOTCycleFromDate, getOTCycleInfo, getOTTypeInfo } from '../lib/otUtils';
import {
  DEFAULT_SHIFT_TEMPLATES,
  fetchCycleSchedule,
  fetchShiftTemplates,
  getDaysInCycle,
} from '../lib/shiftScheduleService';
import { AnimalAvatar } from './AnimalAvatar';
import { MyPayslipsSection } from './MyPayslipsSection';
import { GoogleVerifyBanner } from './me/GoogleVerifyBanner';
import { OverviewTab } from './me/OverviewTab';
import { PersonalInfoTab } from './me/PersonalInfoTab';
import { RequestsTab } from './me/RequestsTab';
import {
  ME_VALID_TABS,
  MeTabKey,
  MyRequestsBundle,
  SecretFieldKey,
  UnifiedRequestCategory,
  UnifiedRequestItem,
} from './me/types';

const SECRET_REVEAL_TIMEOUT_MS = 30 * 1000; // 30 วินาที

function parseTabParam(raw: string | null): MeTabKey {
  if (raw && (ME_VALID_TABS as readonly string[]).includes(raw)) {
    return raw as MeTabKey;
  }
  return 'overview';
}

function getNextCycleKeyInfo(cycleKey: string) {
  const [yStr, mStr] = cycleKey.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return getOTCycleInfo(y, m);
}

export function MyProfilePage() {
  const { user, logout } = useStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: MeTabKey = parseTabParam(searchParams.get('tab'));

  const handleSelectTab = useCallback(
    (tab: MeTabKey) => {
      if (tab === 'overview') {
        setSearchParams({}, { replace: true });
      } else {
        setSearchParams({ tab }, { replace: true });
      }
    },
    [setSearchParams]
  );

  const [hrProfile, setHrProfile] = useState<HRProfile>(() =>
    getDefaultHRProfile(user?.name || '')
  );
  const [profileStatus, setProfileStatus] = useState<ProfileStatusDoc | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  // Google Sign-In state for viewing full own data
  const [googleEmail, setGoogleEmail] = useState<string | null>(() => {
    if (isEmployeeGoogleAuthUser(auth.currentUser)) {
      return (auth.currentUser?.email || '').toLowerCase();
    }
    return null;
  });
  const [isHrAdminSessionActive, setIsHrAdminSessionActive] = useState<boolean>(false);
  const [showAdminSessionWarnModal, setShowAdminSessionWarnModal] = useState<boolean>(false);
  const [googleSigningIn, setGoogleSigningIn] = useState<boolean>(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);
  const [fullPrivateData, setFullPrivateData] = useState<HRPrivateData | null>(null);
  const [loadingFullPrivate, setLoadingFullPrivate] = useState<boolean>(false);

  // 30-second reveal toggles per confidential field
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const secretTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const lastGoogleActivityRef = useRef<number>(Date.now());

  const clearAllSecretReveals = useCallback(() => {
    Object.values(secretTimersRef.current).forEach((t) => clearTimeout(t));
    secretTimersRef.current = {};
    setRevealedSecrets({});
  }, []);

  const toggleSecretField = useCallback((fieldKey: SecretFieldKey) => {
    lastGoogleActivityRef.current = Date.now();
    setRevealedSecrets((prev) => {
      const nextVal = !prev[fieldKey];
      if (secretTimersRef.current[fieldKey]) {
        clearTimeout(secretTimersRef.current[fieldKey]);
        delete secretTimersRef.current[fieldKey];
      }
      if (nextVal) {
        secretTimersRef.current[fieldKey] = setTimeout(() => {
          setRevealedSecrets((curr) => ({ ...curr, [fieldKey]: false }));
          delete secretTimersRef.current[fieldKey];
        }, SECRET_REVEAL_TIMEOUT_MS);
      }
      return { ...prev, [fieldKey]: nextVal };
    });
  }, []);

  // Current cycle info (26 - 25)
  const currentCycle = useMemo(() => {
    const todayStr = formatLocalDateISO(new Date());
    return getOTCycleFromDate(todayStr);
  }, []);

  const nextCycle = useMemo(
    () => getNextCycleKeyInfo(currentCycle.cycleKey),
    [currentCycle.cycleKey]
  );

  const cycleDays = useMemo(() => getDaysInCycle(currentCycle), [currentCycle]);
  const nextCycleDays = useMemo(() => getDaysInCycle(nextCycle), [nextCycle]);

  // Schedule states
  const [loadingSchedule, setLoadingSchedule] = useState(true);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [myShiftsMap, setMyShiftsMap] = useState<Record<string, string>>({});
  const [nextCycleShiftsMap, setNextCycleShiftsMap] = useState<Record<string, string>>({});
  const [shiftTemplates, setShiftTemplates] = useState<ShiftTemplate[]>(DEFAULT_SHIFT_TEMPLATES);

  // Own requests states (independent error handling per source, NO onSnapshot)
  const [requestsBundle, setRequestsBundle] = useState<MyRequestsBundle>({
    leave: { items: [], loading: true, error: null },
    ot: { items: [], loading: true, error: null },
    advance: { items: [], loading: true, error: null },
  });

  // Form Modal state
  const [showFormModal, setShowFormModal] = useState(false);
  const [initialFocusSection, setInitialFocusSection] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Load HR profile (non-confidential) & profile_status/{employeeId} (masked only)
  useEffect(() => {
    if (!user?.uid) return;
    let isCancelled = false;

    async function loadMyProfile() {
      setLoadingProfile(true);
      setProfileError(null);
      try {
        const [hrDoc, statusDoc] = await Promise.all([
          fetchHRProfiles(),
          fetchEmployeeProfileStatus(user!.uid),
        ]);
        if (isCancelled) return;

        const myHr = hrDoc.profiles?.[user!.uid] || getDefaultHRProfile(user!.name || '');
        setHrProfile(myHr);
        setProfileStatus(statusDoc);
      } catch (err) {
        console.error('Error loading MyProfilePage data:', err);
        if (!isCancelled) {
          setProfileError('ไม่สามารถโหลดข้อมูลโปรไฟล์ได้ กรุณาลองใหม่อีกครั้ง');
        }
      } finally {
        if (!isCancelled) {
          setLoadingProfile(false);
        }
      }
    }

    loadMyProfile();
    return () => {
      isCancelled = true;
    };
  }, [user?.uid, user?.name, reloadCount]);

  // Load shift schedule for current cycle (and next cycle only if no upcoming off day in current cycle)
  const loadMySchedule = useCallback(async () => {
    if (!user?.uid) return;
    setLoadingSchedule(true);
    setScheduleError(null);
    try {
      const [templates, scheduleDoc] = await Promise.all([
        fetchShiftTemplates().catch(() => DEFAULT_SHIFT_TEMPLATES),
        fetchCycleSchedule(currentCycle.cycleKey),
      ]);

      setShiftTemplates(templates);
      const empShifts = scheduleDoc.days?.[user.uid] || {};
      setMyShiftsMap(empShifts);

      // Check if there is an upcoming off/holiday day left in current cycle
      const todayStr = formatLocalDateISO(new Date());
      const hasUpcomingOffInCurrent = cycleDays.some((d) => {
        if (d.dateStr <= todayStr) return false;
        const val = empShifts[d.dateStr];
        return val === 'off' || val === 'holiday';
      });

      if (!hasUpcomingOffInCurrent) {
        try {
          const nextDoc = await fetchCycleSchedule(nextCycle.cycleKey);
          setNextCycleShiftsMap(nextDoc.days?.[user.uid] || {});
        } catch {
          setNextCycleShiftsMap({});
        }
      } else {
        setNextCycleShiftsMap({});
      }
    } catch (err) {
      console.error('Error loading shift schedule:', err);
      setScheduleError('ไม่สามารถโหลดตารางกะได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setLoadingSchedule(false);
    }
  }, [user?.uid, currentCycle.cycleKey, nextCycle.cycleKey, cycleDays]);

  // Independent loaders for Leave, OT, and Advance (where('employeeId', '==', user.uid) + limit(300))
  const loadMyLeaves = useCallback(async () => {
    if (!user?.uid) return;
    setRequestsBundle((prev) => ({
      ...prev,
      leave: { ...prev.leave, loading: true, error: null },
    }));
    try {
      const list = await fetchMyLeaveRequests(user.uid);
      setRequestsBundle((prev) => ({
        ...prev,
        leave: { items: list, loading: false, error: null },
      }));
    } catch (err) {
      console.error('Error loading my leave requests:', err);
      setRequestsBundle((prev) => ({
        ...prev,
        leave: {
          ...prev.leave,
          loading: false,
          error: 'โหลดรายการใบลาไม่สำเร็จ กรุณาลองใหม่',
        },
      }));
    }
  }, [user?.uid]);

  const loadMyOT = useCallback(async () => {
    if (!user?.uid) return;
    setRequestsBundle((prev) => ({
      ...prev,
      ot: { ...prev.ot, loading: true, error: null },
    }));
    try {
      const q = query(
        collection(db, 'overtime_requests'),
        where('employeeId', '==', user.uid),
        limit(300)
      );
      const snap = await getDocs(q);
      const list: OvertimeRequest[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<OvertimeRequest, 'id'>) });
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setRequestsBundle((prev) => ({
        ...prev,
        ot: { items: list, loading: false, error: null },
      }));
    } catch (err) {
      console.error('Error loading my OT requests:', err);
      setRequestsBundle((prev) => ({
        ...prev,
        ot: {
          ...prev.ot,
          loading: false,
          error: 'โหลดรายการ OT ไม่สำเร็จ กรุณาลองใหม่',
        },
      }));
    }
  }, [user?.uid]);

  const loadMyAdvance = useCallback(async () => {
    if (!user?.uid) return;
    setRequestsBundle((prev) => ({
      ...prev,
      advance: { ...prev.advance, loading: true, error: null },
    }));
    try {
      const q = query(
        collection(db, 'advance_requests'),
        where('employeeId', '==', user.uid),
        limit(300)
      );
      const snap = await getDocs(q);
      const list: AdvanceRequest[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<AdvanceRequest, 'id'>) });
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setRequestsBundle((prev) => ({
        ...prev,
        advance: { items: list, loading: false, error: null },
      }));
    } catch (err) {
      console.error('Error loading my advance requests:', err);
      setRequestsBundle((prev) => ({
        ...prev,
        advance: {
          ...prev.advance,
          loading: false,
          error: 'โหลดรายการเบิกล่วงหน้าไม่สำเร็จ กรุณาลองใหม่',
        },
      }));
    }
  }, [user?.uid]);

  const loadAllRequests = useCallback(() => {
    loadMyLeaves();
    loadMyOT();
    loadMyAdvance();
  }, [loadMyLeaves, loadMyOT, loadMyAdvance]);

  const handleRetrySource = useCallback(
    (source: UnifiedRequestCategory) => {
      if (source === 'leave') loadMyLeaves();
      else if (source === 'ot') loadMyOT();
      else loadMyAdvance();
    },
    [loadMyLeaves, loadMyOT, loadMyAdvance]
  );

  // Initial load & manual refresh
  useEffect(() => {
    if (!user?.uid) return;
    loadMySchedule();
    loadAllRequests();
  }, [user?.uid, reloadCount, loadMySchedule, loadAllRequests]);

  // Auto-reload after closing Leave / OT / Advance modal (dispatched by Layout.tsx)
  useEffect(() => {
    if (!user?.uid) return;

    const handleModalClosed = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: UnifiedRequestCategory }>).detail;
      if (detail?.type === 'leave') {
        loadMyLeaves();
        loadMySchedule();
      } else if (detail?.type === 'ot') {
        loadMyOT();
      } else if (detail?.type === 'advance') {
        loadMyAdvance();
      } else {
        loadAllRequests();
      }
    };

    const handleLeaveUpdated = () => {
      loadMyLeaves();
      loadMySchedule();
    };

    window.addEventListener('me-modal-closed', handleModalClosed);
    window.addEventListener('leave-requests-updated', handleLeaveUpdated);
    return () => {
      window.removeEventListener('me-modal-closed', handleModalClosed);
      window.removeEventListener('leave-requests-updated', handleLeaveUpdated);
    };
  }, [user?.uid, loadMyLeaves, loadMyOT, loadMyAdvance, loadAllRequests, loadMySchedule]);

  // Build unified requests list sorted newest first
  const unifiedRequests = useMemo<UnifiedRequestItem[]>(() => {
    const items: UnifiedRequestItem[] = [];

    requestsBundle.leave.items.forEach((req: LeaveRequest) => {
      const typeCfg = getLeaveTypeConfig(req.leaveType);
      items.push({
        id: req.id,
        category: 'leave',
        title: typeCfg.label,
        dateLabel: formatThaiDateRange(req.startDate, req.endDate),
        quantityLabel: `${req.dayCount || 0} วัน`,
        status: req.status,
        reason: req.reason || '',
        rejectReason: req.adminComment || null,
        sortTimestamp: req.createdAt || (req.startDate ? Date.parse(req.startDate) : 0) || 0,
        rawLeave: req,
      });
    });

    requestsBundle.ot.items.forEach((req: OvertimeRequest) => {
      const otTypeInfo = getOTTypeInfo(req.otType);
      const timeRange =
        req.startTime && req.endTime ? `${req.startTime} - ${req.endTime} น.` : undefined;
      const subtitleParts = [
        timeRange,
        req.otType ? otTypeInfo.shortLabel : undefined,
      ].filter(Boolean);

      items.push({
        id: req.id,
        category: 'ot',
        title: 'ขอ OT',
        subtitle: subtitleParts.join(' · ') || undefined,
        dateLabel: req.date ? formatThaiDate(req.date) : '-',
        quantityLabel: `${Number(req.hours || 0).toLocaleString()} ชม.`,
        status: req.status,
        reason: req.reason || '',
        rejectReason: req.adminComment || null,
        sortTimestamp: req.createdAt || (req.date ? Date.parse(req.date) : 0) || 0,
        rawOt: req,
      });
    });

    requestsBundle.advance.items.forEach((req: AdvanceRequest) => {
      items.push({
        id: req.id,
        category: 'advance',
        title: 'เบิกล่วงหน้า',
        subtitle: req.bankName || undefined,
        dateLabel: req.requestDate ? formatThaiDate(req.requestDate) : '-',
        quantityLabel: `${Number(req.amount || 0).toLocaleString()} บาท`,
        status: req.status,
        reason: req.reason || '',
        rejectReason: req.adminComment || null,
        sortTimestamp:
          req.createdAt || (req.requestDate ? Date.parse(req.requestDate) : 0) || 0,
        rawAdvance: req,
      });
    });

    items.sort((a, b) => b.sortTimestamp - a.sortTimestamp);
    return items;
  }, [requestsBundle.leave.items, requestsBundle.ot.items, requestsBundle.advance.items]);

  const myPendingRequestsCount = useMemo(
    () => unifiedRequests.filter((r) => r.status === 'pending').length,
    [unifiedRequests]
  );

  // Sign out of Google session helper (สำหรับกรณีเข้าด้วย PIN แล้วกดล็อกอิน Google ในหน้า /me หรือต้องการออกจากระบบ)
  const handleGoogleSignOut = useCallback(async () => {
    clearAllSecretReveals();
    setFullPrivateData(null);
    setGoogleEmail(null);
    setGoogleAuthError(null);
    if (
      user?.authMethod === 'google' ||
      localStorage.getItem('thaiplus_login_mode')?.startsWith('google_')
    ) {
      await logout();
    } else {
      await signOutEmployeeGoogleSession();
    }
  }, [clearAllSecretReveals, logout, user?.authMethod]);

  // Cleanup secret reveal timers on unmount (ห้าม signOut เมื่อออกจากหน้า /me)
  useEffect(() => {
    return () => {
      Object.values(secretTimersRef.current).forEach((t) => clearTimeout(t));
      secretTimersRef.current = {};
    };
  }, []);

  // Listen to Firebase Auth state (detect HR Admin password session vs Employee Google session)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (isHrAdminAuthUser(fbUser)) {
        setIsHrAdminSessionActive(true);
        setGoogleEmail(null);
        setFullPrivateData(null);
        clearAllSecretReveals();
      } else if (isEmployeeGoogleAuthUser(fbUser)) {
        setIsHrAdminSessionActive(false);
        setGoogleEmail((fbUser?.email || '').toLowerCase());
        lastGoogleActivityRef.current = Date.now();
      } else {
        setIsHrAdminSessionActive(false);
        setGoogleEmail(null);
        setFullPrivateData(null);
        clearAllSecretReveals();
      }
    });
    return () => unsub();
  }, [clearAllSecretReveals]);

  // Verify Google email against employee_logins and load hr_private/{user.uid} if matched
  useEffect(() => {
    if (!googleEmail || !user?.uid) {
      setFullPrivateData(null);
      setLoadingFullPrivate(false);
      return;
    }

    let isCancelled = false;

    async function verifyAndLoadPrivate() {
      setLoadingFullPrivate(true);
      setGoogleAuthError(null);
      try {
        const linkedEmpId = await findEmployeeIdByGoogleEmail(googleEmail!);
        if (isCancelled) return;

        if (!linkedEmpId || linkedEmpId !== user!.uid) {
          setFullPrivateData(null);
          setGoogleAuthError('บัญชี Google นี้ไม่ได้ผูกกับพนักงานคนนี้');
          return;
        }

        const priv = await fetchHRPrivateEmployee(
          user!.uid,
          hrProfile.fullName || user!.name || ''
        );
        if (!isCancelled) {
          setFullPrivateData(priv);
        }
      } catch (err: any) {
        console.error('Error verifying Google login or loading hr_private:', err);
        if (!isCancelled) {
          setFullPrivateData(null);
          const code = err?.code || '';
          if (
            code === 'permission-denied' ||
            String(err?.message || '').includes('permission')
          ) {
            setGoogleAuthError('บัญชี Google นี้ไม่ได้ผูกกับพนักงานคนนี้');
          } else {
            setGoogleAuthError('ไม่สามารถดึงข้อมูลเต็มได้ กรุณาลองใหม่อีกครั้ง');
          }
        }
      } finally {
        if (!isCancelled) {
          setLoadingFullPrivate(false);
        }
      }
    }

    verifyAndLoadPrivate();
    return () => {
      isCancelled = true;
    };
  }, [googleEmail, user?.uid, user?.name, hrProfile.fullName, reloadCount]);

  const executeGoogleSignIn = async () => {
    setShowAdminSessionWarnModal(false);
    setGoogleSigningIn(true);
    setGoogleAuthError(null);
    try {
      await signInEmployeeWithGoogle(false);
      lastGoogleActivityRef.current = Date.now();
    } catch (err: any) {
      console.error('Google sign-in error:', err);
      const code = err?.code || '';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setGoogleAuthError('เข้าสู่ระบบด้วย Google ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      }
    } finally {
      setGoogleSigningIn(false);
    }
  };

  const handleClickGoogleSignIn = () => {
    if (isHrAdminSessionActive || isHrAdminAuthUser(auth.currentUser)) {
      setShowAdminSessionWarnModal(true);
      return;
    }
    executeGoogleSignIn();
  };

  const openModalForCategory = useCallback(
    (category: UnifiedRequestCategory, tab: 'new' | 'my') => {
      if (category === 'leave') {
        window.dispatchEvent(new CustomEvent('open-leave-modal', { detail: { tab } }));
      } else if (category === 'ot') {
        window.dispatchEvent(new CustomEvent('open-ot-modal', { detail: { tab } }));
      } else {
        window.dispatchEvent(new CustomEvent('open-advance-modal', { detail: { tab } }));
      }
    },
    []
  );

  const openShiftModal = useCallback(() => {
    window.dispatchEvent(new CustomEvent('open-shift-modal'));
  }, []);

  if (!user) return null;

  const hasSubmittedFirstTime = Boolean(profileStatus?.hasSubmittedFirstTime);
  const isPendingApproval = profileStatus?.lastStatus === 'pending';
  const isVerifiedOwner = Boolean(googleEmail && fullPrivateData && !googleAuthError);

  const masked: ProfileMaskedSummary = profileStatus?.maskedSummary || {
    title: '',
    firstNameTh: '',
    lastNameTh: '',
    firstNameEn: '',
    lastNameEn: '',
    nickname: hrProfile.nickname || '',
    maritalStatus: '',
    birthDateStatus: 'ยังไม่กรอก',
    ssoNumberMasked: '-',
    idCardExpiryStatus: 'ยังไม่กรอก',
    addressStatus: 'ยังไม่กรอก',
    currentAddressStatus: 'ยังไม่กรอก',
    phoneMasked: '-',
    emailStatus: 'ยังไม่กรอก',
    lineIdStatus: 'ยังไม่กรอก',
    emergencyStatus: 'ยังไม่กรอก',
    bankName: '',
    accountName: '',
    accountNumberMasked: '-',
    ssoSectionStatus: 'ยังไม่กรอก',
    taxDeductionStatus: 'ยังไม่กรอก',
    educationStatus: 'ยังไม่กรอก',
  };

  const displayFullName =
    masked.firstNameTh || masked.lastNameTh
      ? `${masked.title ? masked.title : ''}${masked.firstNameTh} ${masked.lastNameTh}`.trim()
      : hrProfile.fullName || user.name;
  const displayNickname = masked.nickname || hrProfile.nickname || '-';
  const tenureText = calculateTenureText(hrProfile.startDate);
  const probationBadge = getProbationBadgeInfo(hrProfile);

  const handleOpenForm = (sectionKey?: string) => {
    if (isPendingApproval) return;
    setInitialFocusSection(sectionKey || null);
    setShowFormModal(true);
  };

  const renderFillStatusBadge = (statusVal?: 'กรอกแล้ว' | 'ยังไม่กรอก') =>
    statusVal === 'กรอกแล้ว' ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80 text-[11px] font-bold">
        <CheckCircle2 className="w-3 h-3" />
        กรอกแล้ว
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11px] font-medium">
        ยังไม่กรอก
      </span>
    );

  const renderEyeToggleButton = (fieldKey: SecretFieldKey) => {
    if (!isVerifiedOwner) return null;
    const isShown = Boolean(revealedSecrets[fieldKey]);
    return (
      <button
        type="button"
        onClick={() => toggleSecretField(fieldKey)}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/80 hover:bg-indigo-100 dark:hover:bg-indigo-900 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold transition cursor-pointer shrink-0"
        title={isShown ? 'ซ่อนข้อมูล' : 'เปิดดูข้อมูลเต็ม (ซ่อนอัตโนมัติใน 30 วินาที)'}
      >
        {isShown ? (
          <>
            <EyeOff className="w-3 h-3" />
            <span>ซ่อน (30วิ)</span>
          </>
        ) : (
          <>
            <Eye className="w-3 h-3" />
            <span>ดูข้อมูล</span>
          </>
        )}
      </button>
    );
  };

  const renderActionButton = (sectionKey: string) => {
    if (isPendingApproval) {
      return (
        <button
          type="button"
          disabled
          className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-[11px] font-bold flex items-center gap-1.5 opacity-80 cursor-not-allowed whitespace-nowrap"
        >
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>มีคำขอรออนุมัติอยู่</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={() => handleOpenForm(sectionKey)}
        className={clsx(
          'px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs whitespace-nowrap',
          hasSubmittedFirstTime
            ? 'bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
            : 'bg-indigo-600 hover:bg-indigo-700 text-white'
        )}
      >
        <Edit3 className="w-3.5 h-3.5 shrink-0" />
        <span>{hasSubmittedFirstTime ? 'ขอแก้ไข' : 'กรอกข้อมูล'}</span>
      </button>
    );
  };

  const isRefreshingAny =
    loadingProfile ||
    loadingSchedule ||
    requestsBundle.leave.loading ||
    requestsBundle.ot.loading ||
    requestsBundle.advance.loading;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 1. Header Card: รูปโปรไฟล์ ชื่อ ชื่อเล่น ตำแหน่ง อายุงาน สถานะโปร ของเดิม */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
            <AnimalAvatar
              avatarEmoji={user.avatarEmoji}
              identifier={user.username || user.uid}
              name={user.name}
              size="lg"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base sm:text-xl font-black text-slate-900 dark:text-white tracking-tight break-words">
                  {displayFullName}
                </h1>
                {displayNickname && displayNickname !== '-' && (
                  <span className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 text-xs font-bold">
                    ({displayNickname})
                  </span>
                )}
                <span
                  className={clsx(
                    'px-2.5 py-0.5 rounded-full text-[11px] font-bold border',
                    probationBadge.badgeClass
                  )}
                >
                  {probationBadge.label}
                </span>
              </div>

              <div className="flex items-center gap-x-2.5 gap-y-1 flex-wrap text-xs text-slate-600 dark:text-slate-400">
                <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <Briefcase className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  ตำแหน่ง: {hrProfile.position || 'ยังไม่ระบุ'}
                </span>
                <span className="hidden sm:inline">•</span>
                <span className="font-semibold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  อายุงาน: {tenureText}
                </span>
                <span className="hidden sm:inline">•</span>
                <span className="font-mono text-slate-400">@{user.username || 'member'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setReloadCount((c) => c + 1)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className={clsx('w-3.5 h-3.5', isRefreshingAny && 'animate-spin')} />
              <span>รีเฟรช</span>
            </button>

            {renderActionButton('personal')}
          </div>
        </div>

        {profileError && (
          <div className="mt-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
            <span>{profileError}</span>
            <button
              type="button"
              onClick={() => setReloadCount((c) => c + 1)}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold text-[11px] cursor-pointer"
            >
              ลองใหม่
            </button>
          </div>
        )}
      </div>

      {/* ข้อความแจ้งเตือนและป้ายรอ HR อนุมัติข้อมูลส่วนตัว (เห็นได้ทุกแท็บ) */}
      {profileStatus?.lastStatus === 'pending' && (
        <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3">
            <span className="p-2 rounded-xl bg-amber-500 text-white shrink-0">
              <Clock className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs sm:text-sm font-extrabold">สถานะคำขอ: รออนุมัติ</div>
              <p className="text-xs text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                คุณได้ส่งคำขอแก้ไขข้อมูลแล้ว ขณะนี้อยู่ระหว่างรอแอดมิน HR ตรวจสอบและอนุมัติ
              </p>
            </div>
          </div>
          {profileStatus.submittedAt && (
            <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300 shrink-0">
              ส่งเมื่อ {new Date(profileStatus.submittedAt).toLocaleString('th-TH')}
            </span>
          )}
        </div>
      )}

      {profileStatus?.lastStatus === 'rejected' && (
        <div className="p-4 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3">
            <span className="p-2 rounded-xl bg-rose-600 text-white shrink-0">
              <AlertCircle className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs sm:text-sm font-extrabold">
                ไม่อนุมัติ: {profileStatus.rejectReason || 'แอดมินไม่อนุมัติคำขอแก้ไข'}
              </div>
              <p className="text-xs text-rose-800/90 dark:text-rose-300/90 mt-0.5">
                คุณสามารถตรวจสอบข้อมูลและกด &quot;ขอแก้ไข&quot; เพื่อส่งคำขอใหม่ได้
              </p>
            </div>
          </div>
          {profileStatus.decidedAt && (
            <span className="text-[11px] font-mono text-rose-700 dark:text-rose-300 shrink-0">
              แจ้งเมื่อ {new Date(profileStatus.decidedAt).toLocaleString('th-TH')}
            </span>
          )}
        </div>
      )}

      {submitNotice && (
        <div
          className={clsx(
            'p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2',
            submitNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            {submitNotice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="break-words">{submitNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setSubmitNotice(null)}
            className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. ปุ่มใหญ่ 4 ปุ่ม: ขอลา, ขอ OT, เบิกล่วงหน้า, ตารางกะ (คอม 4 ช่อง / มือถือ 2x2) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => openModalForCategory('leave', 'new')}
          className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-teal-400 dark:hover:border-teal-600 hover:bg-teal-50/40 dark:hover:bg-teal-950/30 shadow-2xs flex items-center gap-3 text-left transition active:scale-[0.98] cursor-pointer group min-w-0"
        >
          <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-teal-50 dark:bg-teal-950/80 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
            <CalendarOff className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white group-hover:text-teal-700 dark:group-hover:text-teal-300 truncate">
              ขอลา
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              ลาป่วย กิจ พักร้อน
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => openModalForCategory('ot', 'new')}
          className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-600 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/30 shadow-2xs flex items-center gap-3 text-left transition active:scale-[0.98] cursor-pointer group min-w-0"
        >
          <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
            <Clock className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white group-hover:text-indigo-700 dark:group-hover:text-indigo-300 truncate">
              ขอ OT
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              บันทึกทำล่วงเวลา
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => openModalForCategory('advance', 'new')}
          className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/30 shadow-2xs flex items-center gap-3 text-left transition active:scale-[0.98] cursor-pointer group min-w-0"
        >
          <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
            <Banknote className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-300 truncate">
              เบิกล่วงหน้า
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              ตัดรอบทุกวันที่ 25
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={openShiftModal}
          className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-600 hover:bg-sky-50/40 dark:hover:bg-sky-950/30 shadow-2xs flex items-center gap-3 text-left transition active:scale-[0.98] cursor-pointer group min-w-0"
        >
          <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-sky-50 dark:bg-sky-950/80 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
            <CalendarCheck className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white group-hover:text-sky-700 dark:group-hover:text-sky-300 truncate">
              ตารางกะ
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              เช็คกะและวันหยุด
            </div>
          </div>
        </button>
      </div>

      {/* 3. แท็บ 4 แท็บ: ภาพรวม, คำขอ, สลิป, ส่วนตัว (จำไว้ใน URL ?tab=...) */}
      <div
        role="tablist"
        aria-label="หมวดหมู่ข้อมูลของฉัน"
        className="grid grid-cols-4 gap-1 p-1 bg-slate-100/90 dark:bg-slate-800/80 rounded-2xl border border-slate-200/70 dark:border-slate-700/60"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => handleSelectTab('overview')}
          className={clsx(
            'py-2 sm:py-2.5 px-1.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer min-w-0',
            activeTab === 'overview'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          )}
        >
          <LayoutGrid className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
          <span className="truncate">ภาพรวม</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'requests'}
          onClick={() => handleSelectTab('requests')}
          className={clsx(
            'py-2 sm:py-2.5 px-1.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer min-w-0',
            activeTab === 'requests'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          )}
        >
          <FileText className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
          <span className="truncate">คำขอ</span>
          {myPendingRequestsCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-extrabold bg-amber-500 text-white tabular-nums shrink-0">
              {myPendingRequestsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'payslips'}
          onClick={() => handleSelectTab('payslips')}
          className={clsx(
            'py-2 sm:py-2.5 px-1.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer min-w-0',
            activeTab === 'payslips'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          )}
        >
          <Receipt className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
          <span className="truncate">สลิป</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'personal'}
          onClick={() => handleSelectTab('personal')}
          className={clsx(
            'py-2 sm:py-2.5 px-1.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer min-w-0',
            activeTab === 'personal'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          )}
        >
          <User className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
          <span className="truncate">ส่วนตัว</span>
          {isPendingApproval && (
            <span
              className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
              title="มีคำขอแก้ไขข้อมูลส่วนตัวรออนุมัติ"
            />
          )}
        </button>
      </div>

      {/* 4. เนื้อหาแต่ละแท็บ */}
      {activeTab === 'overview' && (
        <OverviewTab
          employeeId={user.uid}
          hrProfile={hrProfile}
          tenureText={tenureText}
          currentCycle={currentCycle}
          cycleDays={cycleDays}
          myShiftsMap={myShiftsMap}
          nextCycleShiftsMap={nextCycleShiftsMap}
          nextCycleDays={nextCycleDays}
          shiftTemplates={shiftTemplates}
          loadingSchedule={loadingSchedule}
          scheduleError={scheduleError}
          requestsBundle={requestsBundle}
          unifiedRequests={unifiedRequests}
          onRetryAll={() => {
            loadMySchedule();
            loadAllRequests();
          }}
          onGoToRequestsTab={() => handleSelectTab('requests')}
          onOpenRequestModal={(cat) => openModalForCategory(cat, 'my')}
          onOpenShiftModal={openShiftModal}
        />
      )}

      {activeTab === 'requests' && (
        <RequestsTab
          requestsBundle={requestsBundle}
          unifiedRequests={unifiedRequests}
          onRefresh={loadAllRequests}
          onRetrySource={handleRetrySource}
          onOpenRequestModal={(cat) => openModalForCategory(cat, 'my')}
        />
      )}

      {activeTab === 'payslips' && (
        <div className="space-y-4">
          <GoogleVerifyBanner
            isVerifiedOwner={isVerifiedOwner}
            googleEmail={googleEmail}
            googleSigningIn={googleSigningIn}
            loadingFullPrivate={loadingFullPrivate}
            googleAuthError={googleAuthError}
            onSignIn={handleClickGoogleSignIn}
            onSignOut={handleGoogleSignOut}
          />
          <MyPayslipsSection isVerifiedOwner={isVerifiedOwner} hrProfile={hrProfile} />
        </div>
      )}

      {activeTab === 'personal' && (
        <PersonalInfoTab
          hrProfile={hrProfile}
          profileStatus={profileStatus}
          masked={masked}
          isVerifiedOwner={isVerifiedOwner}
          googleEmail={googleEmail}
          googleSigningIn={googleSigningIn}
          loadingFullPrivate={loadingFullPrivate}
          googleAuthError={googleAuthError}
          fullPrivateData={fullPrivateData}
          revealedSecrets={revealedSecrets}
          onGoogleSignIn={handleClickGoogleSignIn}
          onGoogleSignOut={handleGoogleSignOut}
          renderFillStatusBadge={renderFillStatusBadge}
          renderEyeToggleButton={renderEyeToggleButton}
          renderActionButton={renderActionButton}
        />
      )}

      {/* Warning Modal if HR Admin session is active on the same device */}
      {showAdminSessionWarnModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-amber-300 dark:border-amber-800 w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <span className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </span>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  คำเตือน: เครื่องนี้กำลังล็อกอินแอดมิน HR ค้างไว้
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  การเข้าสู่ระบบด้วย Google สำหรับพนักงานจะทำให้เซสชันแอดมิน HR ปัจจุบันออกจากระบบทันที
                  คุณต้องการดำเนินการต่อหรือไม่?
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowAdminSessionWarnModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={executeGoogleSignIn}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shadow-2xs"
              >
                ยืนยันและเข้าสู่ระบบด้วย Google
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Self-Service Form Modal */}
      {showFormModal && (
        <EmployeeSelfProfileFormModal
          employeeId={user.uid}
          employeeName={hrProfile.fullName || user.name}
          hasSubmittedFirstTime={hasSubmittedFirstTime}
          existingStatus={profileStatus}
          fallbackNickname={hrProfile.nickname || ''}
          initialFocusSection={initialFocusSection}
          onClose={() => setShowFormModal(false)}
          onSuccess={(newStatus, isFirstTime) => {
            setProfileStatus(newStatus);
            setReloadCount((c) => c + 1);
            setShowFormModal(false);
            setSubmitNotice({
              type: 'success',
              message: isFirstTime
                ? 'บันทึกข้อมูลพนักงานครั้งแรกเรียบร้อยแล้ว'
                : 'ส่งคำขอแก้ไขข้อมูลเรียบร้อยแล้ว กรุณารอแอดมิน HR อนุมัติ',
            });
          }}
        />
      )}
    </div>
  );
}

// ===============================================================
// Modal: Employee Self-Service Form (First-Time & Edit Request)
// ===============================================================

function EmployeeSelfProfileFormModal({
  employeeId,
  employeeName,
  hasSubmittedFirstTime,
  existingStatus,
  fallbackNickname,
  onClose,
  onSuccess,
}: {
  employeeId: string;
  employeeName: string;
  hasSubmittedFirstTime: boolean;
  existingStatus: ProfileStatusDoc | null;
  fallbackNickname: string;
  initialFocusSection: string | null;
  onClose: () => void;
  onSuccess: (updatedStatus: ProfileStatusDoc, isFirstTime: boolean) => void;
}) {
  const isEditMode = hasSubmittedFirstTime;
  const prevMasked = existingStatus?.maskedSummary;

  // Non-confidential fields can show current public values in edit mode;
  // ALL confidential fields start empty with placeholder "กรอกใหม่ถ้าต้องการเปลี่ยน"
  const [title, setTitle] = useState(isEditMode ? prevMasked?.title || '' : 'นาย');
  const [firstNameTh, setFirstNameTh] = useState(isEditMode ? prevMasked?.firstNameTh || '' : '');
  const [lastNameTh, setLastNameTh] = useState(isEditMode ? prevMasked?.lastNameTh || '' : '');
  const [firstNameEn, setFirstNameEn] = useState(isEditMode ? prevMasked?.firstNameEn || '' : '');
  const [lastNameEn, setLastNameEn] = useState(isEditMode ? prevMasked?.lastNameEn || '' : '');
  const [nickname, setNickname] = useState(
    isEditMode ? prevMasked?.nickname || fallbackNickname : fallbackNickname
  );
  const [birthDate, setBirthDate] = useState('');
  const [maritalStatus, setMaritalStatus] = useState(
    isEditMode ? prevMasked?.maritalStatus || '' : 'โสด'
  );

  // ข. บัตรประชาชน (Confidential -> always blank in edit mode)
  const [ssoNumber, setSsoNumber] = useState('');
  const [idCardExpiry, setIdCardExpiry] = useState('');
  const [address, setAddress] = useState('');

  // ค. ติดต่อ (Confidential -> always blank in edit mode)
  const [sameAsIdCardAddress, setSameAsIdCardAddress] = useState(false);
  const [currentAddress, setCurrentAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [lineId, setLineId] = useState('');

  // ง. ผู้ติดต่อฉุกเฉิน (Confidential -> always blank in edit mode)
  const [emergencyName, setEmergencyName] = useState('');
  const [emergencyRelation, setEmergencyRelation] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');

  // จ. บัญชีรับเงินเดือน (bankName & accountName are non-masked; accountNumber is confidential)
  const [bankName, setBankName] = useState(isEditMode ? prevMasked?.bankName || '' : '');
  const [accountName, setAccountName] = useState(isEditMode ? prevMasked?.accountName || '' : '');
  const [accountNumber, setAccountNumber] = useState('');

  // ฉ. ประกันสังคม (ไม่บังคับ)
  const [ssoHospital, setSsoHospital] = useState('');
  const [hadSsoBefore, setHadSsoBefore] = useState('');

  // ช. ลดหย่อนภาษี (ไม่บังคับ)
  const [spouseHasIncome, setSpouseHasIncome] = useState('');
  const [childrenCount, setChildrenCount] = useState<string>('');
  const [parentsSupportedCount, setParentsSupportedCount] = useState<string>('');
  const [lifeInsurancePerYear, setLifeInsurancePerYear] = useState<string>('');
  const [healthInsurancePerYear, setHealthInsurancePerYear] = useState<string>('');

  // ซ. การศึกษา (ไม่บังคับ)
  const [educationLevel, setEducationLevel] = useState('');
  const [educationInstitute, setEducationInstitute] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync currentAddress when sameAsIdCardAddress is checked
  useEffect(() => {
    if (sameAsIdCardAddress) {
      setCurrentAddress(address);
    }
  }, [sameAsIdCardAddress, address]);

  const todayStr = useMemo(() => {
    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }, []);

  const secretPlaceholder = (defaultPlaceholder: string) =>
    isEditMode ? 'กรอกใหม่ถ้าต้องการเปลี่ยน' : defaultPlaceholder;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanSso = ssoNumber.replace(/[\s-]/g, '');
    const cleanPhone = phone.replace(/[\s-]/g, '');
    const cleanEmergPhone = emergencyPhone.replace(/[\s-]/g, '');
    const cleanAccNum = accountNumber.replace(/[\s-]/g, '');
    const finalCurrentAddress = sameAsIdCardAddress ? address.trim() : currentAddress.trim();

    // 1. First-time mandatory check: ก, ข, ค, ง, จ must be filled completely
    if (!isEditMode) {
      if (
        !title.trim() ||
        !firstNameTh.trim() ||
        !lastNameTh.trim() ||
        !firstNameEn.trim() ||
        !lastNameEn.trim() ||
        !nickname.trim() ||
        !birthDate.trim() ||
        !maritalStatus.trim()
      ) {
        setErrorMsg('กรุณากรอกข้อมูลหมวด ก. ข้อมูลส่วนตัว ให้ครบทุกช่อง');
        return;
      }

      if (!cleanSso || !idCardExpiry.trim() || !address.trim()) {
        setErrorMsg('กรุณากรอกข้อมูลหมวด ข. บัตรประชาชน ให้ครบทุกช่อง');
        return;
      }

      if (!finalCurrentAddress || !cleanPhone || !email.trim() || !lineId.trim()) {
        setErrorMsg('กรุณากรอกข้อมูลหมวด ค. ข้อมูลการติดต่อ ให้ครบทุกช่อง');
        return;
      }

      if (!emergencyName.trim() || !emergencyRelation.trim() || !cleanEmergPhone) {
        setErrorMsg('กรุณากรอกข้อมูลหมวด ง. ผู้ติดต่อฉุกเฉิน ให้ครบทุกช่อง');
        return;
      }

      if (!bankName.trim() || !accountName.trim() || !cleanAccNum) {
        setErrorMsg('กรุณากรอกข้อมูลหมวด จ. บัญชีรับเงินเดือน ให้ครบทุกช่อง');
        return;
      }
    }

    // 2. Validation rules on filled fields
    if (cleanSso) {
      if (!validateThaiIdCard13Digits(cleanSso)) {
        setErrorMsg('เลขบัตรประชาชน 13 หลักไม่ถูกต้องตามสูตรตรวจสอบหลักที่ 13');
        return;
      }
    }

    if (cleanPhone) {
      if (!/^0\d{9}$/.test(cleanPhone)) {
        setErrorMsg('เบอร์มือถือต้องเป็นตัวเลข 10 หลัก และขึ้นต้นด้วยเลข 0');
        return;
      }
    }

    if (cleanEmergPhone) {
      if (!/^0\d{9}$/.test(cleanEmergPhone)) {
        setErrorMsg('เบอร์โทรผู้ติดต่อฉุกเฉินต้องเป็นตัวเลข 10 หลัก และขึ้นต้นด้วยเลข 0');
        return;
      }
    }

    if (cleanAccNum) {
      if (!/^\d{10,12}$/.test(cleanAccNum)) {
        setErrorMsg('เลขที่บัญชีธนาคารต้องเป็นตัวเลข 10 ถึง 12 หลัก');
        return;
      }
    }

    if (birthDate.trim()) {
      if (birthDate.trim() > todayStr) {
        setErrorMsg('วันเกิดต้องไม่เป็นวันในอนาคต');
        return;
      }
    }

    if (parentsSupportedCount.trim() !== '') {
      const pCount = Number(parentsSupportedCount);
      if (!Number.isFinite(pCount) || pCount < 0 || pCount > 4) {
        setErrorMsg('จำนวนบิดามารดาที่อุปการะต้องอยู่ระหว่าง 0 ถึง 4 คน');
        return;
      }
    }

    // Build payload
    const payload: EmployeeSelfSubmittedFields = {};

    if (!isEditMode) {
      payload.title = title.trim();
      payload.firstNameTh = firstNameTh.trim();
      payload.lastNameTh = lastNameTh.trim();
      payload.firstNameEn = firstNameEn.trim();
      payload.lastNameEn = lastNameEn.trim();
      payload.nickname = nickname.trim();
      payload.birthDate = birthDate.trim();
      payload.maritalStatus = maritalStatus.trim();

      payload.ssoNumber = cleanSso;
      payload.idCardExpiry = idCardExpiry.trim();
      payload.address = address.trim();

      payload.currentAddress = finalCurrentAddress;
      payload.phone = cleanPhone;
      payload.email = email.trim();
      payload.lineId = lineId.trim();

      payload.emergencyName = emergencyName.trim();
      payload.emergencyRelation = emergencyRelation.trim();
      payload.emergencyPhone = cleanEmergPhone;

      payload.bankName = bankName.trim();
      payload.accountName = accountName.trim();
      payload.accountNumber = cleanAccNum;

      if (ssoHospital.trim()) payload.ssoHospital = ssoHospital.trim();
      if (hadSsoBefore.trim()) payload.hadSsoBefore = hadSsoBefore.trim();

      if (spouseHasIncome.trim()) payload.spouseHasIncome = spouseHasIncome.trim();
      if (childrenCount.trim() !== '') payload.childrenCount = Math.max(0, parseInt(childrenCount, 10) || 0);
      if (parentsSupportedCount.trim() !== '') {
        payload.parentsSupportedCount = Math.min(4, Math.max(0, parseInt(parentsSupportedCount, 10) || 0));
      }
      if (lifeInsurancePerYear.trim() !== '') {
        payload.lifeInsurancePerYear = Math.max(0, parseFloat(lifeInsurancePerYear) || 0);
      }
      if (healthInsurancePerYear.trim() !== '') {
        payload.healthInsurancePerYear = Math.max(0, parseFloat(healthInsurancePerYear) || 0);
      }

      if (educationLevel.trim()) payload.educationLevel = educationLevel.trim();
      if (educationInstitute.trim()) payload.educationInstitute = educationInstitute.trim();
    } else {
      // Edit mode: include only fields that were changed or newly filled
      if (title.trim() && title.trim() !== (prevMasked?.title || '')) payload.title = title.trim();
      if (firstNameTh.trim() && firstNameTh.trim() !== (prevMasked?.firstNameTh || '')) {
        payload.firstNameTh = firstNameTh.trim();
      }
      if (lastNameTh.trim() && lastNameTh.trim() !== (prevMasked?.lastNameTh || '')) {
        payload.lastNameTh = lastNameTh.trim();
      }
      if (firstNameEn.trim() && firstNameEn.trim() !== (prevMasked?.firstNameEn || '')) {
        payload.firstNameEn = firstNameEn.trim();
      }
      if (lastNameEn.trim() && lastNameEn.trim() !== (prevMasked?.lastNameEn || '')) {
        payload.lastNameEn = lastNameEn.trim();
      }
      if (nickname.trim() && nickname.trim() !== (prevMasked?.nickname || fallbackNickname)) {
        payload.nickname = nickname.trim();
      }
      if (birthDate.trim()) payload.birthDate = birthDate.trim();
      if (maritalStatus.trim() && maritalStatus.trim() !== (prevMasked?.maritalStatus || '')) {
        payload.maritalStatus = maritalStatus.trim();
      }

      if (cleanSso) payload.ssoNumber = cleanSso;
      if (idCardExpiry.trim()) payload.idCardExpiry = idCardExpiry.trim();
      if (address.trim()) payload.address = address.trim();

      if (finalCurrentAddress) payload.currentAddress = finalCurrentAddress;
      if (cleanPhone) payload.phone = cleanPhone;
      if (email.trim()) payload.email = email.trim();
      if (lineId.trim()) payload.lineId = lineId.trim();

      if (emergencyName.trim()) payload.emergencyName = emergencyName.trim();
      if (emergencyRelation.trim()) payload.emergencyRelation = emergencyRelation.trim();
      if (cleanEmergPhone) payload.emergencyPhone = cleanEmergPhone;

      if (bankName.trim() && bankName.trim() !== (prevMasked?.bankName || '')) {
        payload.bankName = bankName.trim();
      }
      if (accountName.trim() && accountName.trim() !== (prevMasked?.accountName || '')) {
        payload.accountName = accountName.trim();
      }
      if (cleanAccNum) payload.accountNumber = cleanAccNum;

      if (ssoHospital.trim()) payload.ssoHospital = ssoHospital.trim();
      if (hadSsoBefore.trim()) payload.hadSsoBefore = hadSsoBefore.trim();

      if (spouseHasIncome.trim()) payload.spouseHasIncome = spouseHasIncome.trim();
      if (childrenCount.trim() !== '') payload.childrenCount = Math.max(0, parseInt(childrenCount, 10) || 0);
      if (parentsSupportedCount.trim() !== '') {
        payload.parentsSupportedCount = Math.min(4, Math.max(0, parseInt(parentsSupportedCount, 10) || 0));
      }
      if (lifeInsurancePerYear.trim() !== '') {
        payload.lifeInsurancePerYear = Math.max(0, parseFloat(lifeInsurancePerYear) || 0);
      }
      if (healthInsurancePerYear.trim() !== '') {
        payload.healthInsurancePerYear = Math.max(0, parseFloat(healthInsurancePerYear) || 0);
      }

      if (educationLevel.trim()) payload.educationLevel = educationLevel.trim();
      if (educationInstitute.trim()) payload.educationInstitute = educationInstitute.trim();

      if (Object.keys(payload).length === 0) {
        setErrorMsg('กรุณากรอกหรือแก้ไขข้อมูลอย่างน้อย 1 ช่องก่อนกดส่งคำขอแก้ไข');
        return;
      }
    }

    setSubmitting(true);
    try {
      const updatedStatus = await submitEmployeeProfileRequest({
        employeeId,
        employeeName,
        isFirstTime: !isEditMode,
        data: payload,
        existingStatus,
      });
      window.dispatchEvent(new CustomEvent('hr-profile-requests-updated'));
      onSuccess(updatedStatus, !isEditMode);
    } catch (err) {
      console.error('Error submitting profile request:', err);
      setErrorMsg('ไม่สามารถส่งข้อมูลได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl p-5 space-y-4 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400">
              <Edit3 className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {isEditMode
                  ? 'ขอแก้ไขข้อมูลส่วนบุคคล (รออนุมัติจากแอดมิน HR)'
                  : 'กรอกข้อมูลพนักงานครั้งแรก (บันทึกได้ทันที)'}
              </h3>
              <p className="text-[11px] text-slate-400">
                {isEditMode
                  ? 'ช่องข้อมูลลับจะเว้นว่างไว้เพื่อความปลอดภัย กรอกเฉพาะช่องที่คุณต้องการเปลี่ยน'
                  : 'กรุณากรอกหมวด ก, ข, ค, ง และ จ ให้ครบทุกช่อง (หมวด ฉ, ช, ซ ไม่บังคับ)'}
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

        <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 pr-1 space-y-5 text-xs">
          {/* ก. ข้อมูลส่วนตัว */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white flex items-center justify-between">
              <span>ก. ข้อมูลส่วนตัว {!isEditMode && <span className="text-rose-500">*</span>}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  คำนำหน้า
                </label>
                <select
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="">-- เลือก --</option>
                  <option value="นาย">นาย</option>
                  <option value="นาง">นาง</option>
                  <option value="นางสาว">นางสาว</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ชื่อจริง (ไทย)
                </label>
                <input
                  type="text"
                  value={firstNameTh}
                  onChange={(e) => setFirstNameTh(e.target.value)}
                  placeholder="เช่น สมชาย"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  นามสกุล (ไทย)
                </label>
                <input
                  type="text"
                  value={lastNameTh}
                  onChange={(e) => setLastNameTh(e.target.value)}
                  placeholder="เช่น ใจดี"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ชื่อจริง (อังกฤษ)
                </label>
                <input
                  type="text"
                  value={firstNameEn}
                  onChange={(e) => setFirstNameEn(e.target.value)}
                  placeholder="Somchai"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  นามสกุล (อังกฤษ)
                </label>
                <input
                  type="text"
                  value={lastNameEn}
                  onChange={(e) => setLastNameEn(e.target.value)}
                  placeholder="Jaidee"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ชื่อเล่น
                </label>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="เช่น ชาย"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  วันเกิด {isEditMode && '(กรอกใหม่ถ้าต้องการเปลี่ยน)'}
                </label>
                <input
                  type="date"
                  max={todayStr}
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  สถานภาพสมรส
                </label>
                <select
                  value={maritalStatus}
                  onChange={(e) => setMaritalStatus(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="">-- เลือก --</option>
                  <option value="โสด">โสด</option>
                  <option value="สมรส">สมรส</option>
                  <option value="หย่า">หย่า</option>
                  <option value="หม้าย">หม้าย</option>
                </select>
              </div>
            </div>
          </div>

          {/* ข. บัตรประชาชน */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white">
              ข. บัตรประชาชน {!isEditMode && <span className="text-rose-500">*</span>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  เลขบัตรประชาชน 13 หลัก
                </label>
                <input
                  type="text"
                  maxLength={13}
                  value={ssoNumber}
                  onChange={(e) => setSsoNumber(e.target.value.replace(/\D/g, ''))}
                  placeholder={secretPlaceholder('กรอกเลขบัตรประชาชน 13 หลัก')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  วันหมดอายุบัตร {isEditMode && '(กรอกใหม่ถ้าต้องการเปลี่ยน)'}
                </label>
                <input
                  type="date"
                  value={idCardExpiry}
                  onChange={(e) => setIdCardExpiry(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ที่อยู่ตามบัตรประชาชน
                </label>
                <textarea
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={secretPlaceholder('บ้านเลขที่ หมู่ ซอย ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด รหัสไปรษณีย์')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
          </div>

          {/* ค. ติดต่อ */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white">
              ค. ข้อมูลการติดต่อ {!isEditMode && <span className="text-rose-500">*</span>}
            </div>
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    ที่อยู่ปัจจุบัน
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sameAsIdCardAddress}
                      onChange={(e) => setSameAsIdCardAddress(e.target.checked)}
                      className="rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>เหมือนที่อยู่ตามบัตร</span>
                  </label>
                </div>
                <textarea
                  rows={2}
                  disabled={sameAsIdCardAddress}
                  value={sameAsIdCardAddress ? address : currentAddress}
                  onChange={(e) => setCurrentAddress(e.target.value)}
                  placeholder={secretPlaceholder('กรอกที่อยู่ปัจจุบันที่ติดต่อได้')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    เบอร์มือถือ (10 หลัก ขึ้นต้นด้วย 0)
                  </label>
                  <input
                    type="text"
                    maxLength={10}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                    placeholder={secretPlaceholder('เช่น 0812345678')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    อีเมลส่วนตัว
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={secretPlaceholder('example@email.com')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    LINE ID
                  </label>
                  <input
                    type="text"
                    value={lineId}
                    onChange={(e) => setLineId(e.target.value)}
                    placeholder={secretPlaceholder('ระบุ LINE ID')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ง. ผู้ติดต่อฉุกเฉิน */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white">
              ง. ผู้ติดต่อฉุกเฉิน {!isEditMode && <span className="text-rose-500">*</span>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ชื่อ-นามสกุล ผู้ติดต่อฉุกเฉิน
                </label>
                <input
                  type="text"
                  value={emergencyName}
                  onChange={(e) => setEmergencyName(e.target.value)}
                  placeholder={secretPlaceholder('ระบุชื่อผู้ติดต่อฉุกเฉิน')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ความสัมพันธ์
                </label>
                <input
                  type="text"
                  value={emergencyRelation}
                  onChange={(e) => setEmergencyRelation(e.target.value)}
                  placeholder={secretPlaceholder('เช่น บิดา, มารดา, คู่สมรส, พี่น้อง')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  เบอร์โทรฉุกเฉิน (10 หลัก)
                </label>
                <input
                  type="text"
                  maxLength={10}
                  value={emergencyPhone}
                  onChange={(e) => setEmergencyPhone(e.target.value.replace(/\D/g, ''))}
                  placeholder={secretPlaceholder('เช่น 0891234567')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
            </div>
          </div>

          {/* จ. บัญชีรับเงินเดือน */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white">
              จ. บัญชีรับเงินเดือน {!isEditMode && <span className="text-rose-500">*</span>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ธนาคาร
                </label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="เช่น กสิกรไทย, ไทยพาณิชย์"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ชื่อบัญชี
                </label>
                <input
                  type="text"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="ชื่อ-นามสกุล หน้าสมุดบัญชี"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  เลขที่บัญชี (10–12 หลัก)
                </label>
                <input
                  type="text"
                  maxLength={12}
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))}
                  placeholder={secretPlaceholder('กรอกเลขบัญชี 10-12 หลัก')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
            </div>
          </div>

          {/* ฉ. ประกันสังคม (ไม่บังคับ) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white">
              ฉ. ประกันสังคม <span className="text-[11px] font-normal text-slate-400">(ไม่บังคับ)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  โรงพยาบาลประกันสังคมที่ต้องการ
                </label>
                <input
                  type="text"
                  value={ssoHospital}
                  onChange={(e) => setSsoHospital(e.target.value)}
                  placeholder={secretPlaceholder('ระบุชื่อโรงพยาบาลตามสิทธิ์ สปส.')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  เคยมีประกันสังคมมาก่อนหรือไม่
                </label>
                <select
                  value={hadSsoBefore}
                  onChange={(e) => setHadSsoBefore(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="">-- เลือก --</option>
                  <option value="เคยมี">เคยมี</option>
                  <option value="ไม่เคย">ไม่เคย</option>
                </select>
              </div>
            </div>
          </div>

          {/* ช. ลดหย่อนภาษี (ไม่บังคับ) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <div className="font-bold text-slate-900 dark:text-white">
                ช. ลดหย่อนภาษี <span className="text-[11px] font-normal text-slate-400">(ไม่บังคับ)</span>
              </div>
              <div className="text-[11px] font-semibold text-teal-600 dark:text-teal-400">
                ใช้คำนวณภาษีหัก ณ ที่จ่ายในอนาคต
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  คู่สมรสมีรายได้หรือไม่
                </label>
                <select
                  value={spouseHasIncome}
                  onChange={(e) => setSpouseHasIncome(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="">-- เลือก --</option>
                  <option value="ไม่มีคู่สมรส">ไม่มีคู่สมรส</option>
                  <option value="มีรายได้">มีรายได้</option>
                  <option value="ไม่มีรายได้">ไม่มีรายได้</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  จำนวนบุตร (คน)
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={childrenCount}
                  onChange={(e) => setChildrenCount(e.target.value)}
                  placeholder={secretPlaceholder('0')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  จำนวนบิดามารดาที่อุปการะ (0–4 คน)
                </label>
                <input
                  type="number"
                  min={0}
                  max={4}
                  value={parentsSupportedCount}
                  onChange={(e) => setParentsSupportedCount(e.target.value)}
                  placeholder={secretPlaceholder('0 - 4')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  เบี้ยประกันชีวิต/ปี (บาท)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={lifeInsurancePerYear}
                  onChange={(e) => setLifeInsurancePerYear(e.target.value)}
                  placeholder={secretPlaceholder('0')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  เบี้ยประกันสุขภาพ/ปี (บาท)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={healthInsurancePerYear}
                  onChange={(e) => setHealthInsurancePerYear(e.target.value)}
                  placeholder={secretPlaceholder('0')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
            </div>
          </div>

          {/* ซ. การศึกษา (ไม่บังคับ) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white">
              ซ. การศึกษา <span className="text-[11px] font-normal text-slate-400">(ไม่บังคับ)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  วุฒิการศึกษาสูงสุด
                </label>
                <input
                  type="text"
                  value={educationLevel}
                  onChange={(e) => setEducationLevel(e.target.value)}
                  placeholder={secretPlaceholder('เช่น ปริญญาตรี, ปวส., ม.6')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  ชื่อสถานศึกษา
                </label>
                <input
                  type="text"
                  value={educationInstitute}
                  onChange={(e) => setEducationInstitute(e.target.value)}
                  placeholder={secretPlaceholder('ระบุชื่อมหาวิทยาลัย / สถาบัน')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'กำลังส่งข้อมูล...'
                  : isEditMode
                  ? 'ส่งคำขอแก้ไขข้อมูล'
                  : 'บันทึกข้อมูลครั้งแรก'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
