import React, { lazy, Suspense, useEffect, useState, useRef } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import { useStore, PIN_DISABLED_MESSAGE } from '../store/useStore';
import { Logo } from './Logo';
import { AnimalAvatar } from './AnimalAvatar';
import { ClockOutConfirmModal } from './ClockOutConfirmModal';
import { NotificationCenter, TechNotificationItem } from './NotificationCenter';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { playNotificationChime } from '../lib/sound';
import { 
  LogOut, 
  BarChart3, 
  ListTodo, 
  Bell, 
  Sun, 
  Moon,
  Briefcase,
  Smile,
  Wrench,
  CheckCircle2,
  Clock,
  X,
  ExternalLink,
  Zap,
  Banknote,
  ChevronDown,
  Layers,
  Bike,
  QrCode,
  Building2,
  CalendarCheck,
  CalendarOff,
  Users,
  User,
  Shield
} from 'lucide-react';
import { clsx } from 'clsx';
import { MobileBottomNav } from './MobileBottomNav';
import { useInactivityTracker } from '../hooks/useInactivityTracker';
import { InactivityWarningModal } from './InactivityWarningModal';
import { QuotaExceededBanner } from './QuotaExceededBanner';
import {
  fetchPendingAccessRequestsCount,
  fetchPendingProfileRequestsCount,
  SYSTEM_ROLE_LABELS,
} from '../lib/hrService';
import { usePermissions } from '../lib/permissions';
import { getRoleBadgeStyle } from '../lib/roleStyles';

const AvatarSelectorModal = lazy(() =>
  import('./AvatarSelectorModal').then((m) => ({ default: m.AvatarSelectorModal }))
);
const TechnicalIssueModal = lazy(() =>
  import('./TechnicalIssueModal').then((m) => ({ default: m.TechnicalIssueModal }))
);
const RefinanceGuideModal = lazy(() =>
  import('./RefinanceGuideModal').then((m) => ({ default: m.RefinanceGuideModal }))
);
const OvertimeModal = lazy(() =>
  import('./OvertimeModal').then((m) => ({ default: m.OvertimeModal }))
);
const AdvanceModal = lazy(() =>
  import('./AdvanceModal').then((m) => ({ default: m.AdvanceModal }))
);
const LeaveModal = lazy(() =>
  import('./LeaveModal').then((m) => ({ default: m.LeaveModal }))
);
const MessengerDirectoryModal = lazy(() =>
  import('./MessengerDirectoryModal').then((m) => ({ default: m.MessengerDirectoryModal }))
);
const EmployeeQRModal = lazy(() =>
  import('./EmployeeQRModal').then((m) => ({ default: m.EmployeeQRModal }))
);
const EmployeeShiftModal = lazy(() =>
  import('./EmployeeShiftModal').then((m) => ({ default: m.EmployeeShiftModal }))
);

function ModalLoadingFallback() {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-5 py-3.5 shadow-xl flex items-center gap-3 text-slate-600 dark:text-slate-300">
        <div className="animate-spin rounded-full h-5 w-5 border-2 border-indigo-600 border-t-transparent" />
        <span className="text-sm font-medium">กำลังโหลด...</span>
      </div>
    </div>
  );
}

interface TechStatusToast {
  id: string;
  issueId: string;
  notifKey: string;
  title: string;
  serialNumber: string;
  status: 'in_progress' | 'resolved';
  statusChangedBy?: string;
  adminNote?: string;
}

export function Layout() {
  const { user, logout, isDarkMode, toggleDarkMode, clockIn } = useStore();
  const {
    isWarning: isIdleWarning,
    remainingMs: idleRemainingMs,
    isAutoClockedOut,
    returnedCasesCount: autoReturnedCasesCount,
    resetActivity,
    dismissAutoClockOut,
  } = useInactivityTracker();
  const location = useLocation();
  const [isQuotaExceeded, setIsQuotaExceeded] = useState<boolean>(() => {
    return typeof window !== 'undefined' && sessionStorage.getItem('firestore_quota_exceeded') === 'true';
  });

  useEffect(() => {
    const handleQuotaEvent = () => setIsQuotaExceeded(true);
    const handleQuotaClearedEvent = () => setIsQuotaExceeded(false);
    window.addEventListener('firestore-quota-exceeded', handleQuotaEvent);
    window.addEventListener('firestore-quota-cleared', handleQuotaClearedEvent);
    return () => {
      window.removeEventListener('firestore-quota-exceeded', handleQuotaEvent);
      window.removeEventListener('firestore-quota-cleared', handleQuotaClearedEvent);
    };
  }, []);

  // บังคับออกจากระบบอัตโนมัติสำหรับผู้ที่เปิดเว็บค้างไว้ด้วย PIN
  useEffect(() => {
    if (!user) return;
    if (user.authMethod === 'pin' || (user.authMethod !== 'google' && user.authMethod !== 'password')) {
      logout(PIN_DISABLED_MESSAGE);
    }
  }, [user, logout]);

  // ออกจากระบบเองเมื่อไม่มีการใช้งาน 1 ชั่วโมง (สำหรับพนักงานที่เข้าด้วย Google แบบไม่ติ๊กเครื่องส่วนตัว หรือล็อกอิน Google ในหน้า /me)
  const lastSharedDeviceActivityRef = useRef<number>(Date.now());
  useEffect(() => {
    if (!user) return;

    lastSharedDeviceActivityRef.current = Date.now();

    const updateActivity = () => {
      lastSharedDeviceActivityRef.current = Date.now();
    };

    // การใช้งาน = ขยับเมาส์ คลิก พิมพ์ หรือแตะหน้าจอ รีเซ็ตเวลานับถอยหลังทุกครั้ง
    const activityEvents = ['mousemove', 'mousedown', 'click', 'keydown', 'touchstart'];
    activityEvents.forEach((ev) => window.addEventListener(ev, updateActivity, { passive: true }));

    const timer = window.setInterval(() => {
      const loginMode = localStorage.getItem('thaiplus_login_mode');
      if (loginMode === 'google_shared') {
        if (Date.now() - lastSharedDeviceActivityRef.current >= 60 * 60 * 1000) {
          logout();
        }
      }
    }, 15000);

    return () => {
      activityEvents.forEach((ev) => window.removeEventListener(ev, updateActivity));
      window.clearInterval(timer);
    };
  }, [user, logout]);

  const [notifGranted, setNotifGranted] = useState(false);
  const [showClockOutModal, setShowClockOutModal] = useState(false);
  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [showTechModal, setShowTechModal] = useState(false);
  const [showOTModal, setShowOTModal] = useState(false);
  const [otDefaultTab, setOtDefaultTab] = useState<'my' | 'admin' | 'new'>('my');
  const [myPendingOTCount, setMyPendingOTCount] = useState(0);
  const [adminPendingOTCount, setAdminPendingOTCount] = useState(0);
  const [showAdvanceModal, setShowAdvanceModal] = useState(false);
  const [advanceDefaultTab, setAdvanceDefaultTab] = useState<'my' | 'admin' | 'new'>('my');
  const [myPendingAdvanceCount, setMyPendingAdvanceCount] = useState(0);
  const [adminPendingAdvanceCount, setAdminPendingAdvanceCount] = useState(0);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveDefaultTab, setLeaveDefaultTab] = useState<'my' | 'new'>('my');
  const [myPendingLeaveCount, setMyPendingLeaveCount] = useState(0);
  const [adminPendingLeaveCount, setAdminPendingLeaveCount] = useState(0);
  const [showToolsDropdown, setShowToolsDropdown] = useState(false);
  const toolsDropdownRef = useRef<HTMLDivElement | null>(null);
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const userDropdownRef = useRef<HTMLDivElement | null>(null);
  const [showRefinanceModal, setShowRefinanceModal] = useState(false);
  const [refinanceModalModel, setRefinanceModalModel] = useState<string | undefined>(undefined);
  const [showMessengerModal, setShowMessengerModal] = useState(false);
  const [messengerInitialProvince, setMessengerInitialProvince] = useState<string>('all');
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [showEmployeeQRModal, setShowEmployeeQRModal] = useState(false);
  const [employeeQRDefaultTab, setEmployeeQRDefaultTab] = useState<'directory' | 'my_qr' | 'history'>('directory');
  const [selectedEmployeeQRId, setSelectedEmployeeQRId] = useState<string | undefined>(undefined);
  const [pendingTechCount, setPendingTechCount] = useState(0);
  const [pendingProfileReqCount, setPendingProfileReqCount] = useState(0);
  const [pendingAccessReqCount, setPendingAccessReqCount] = useState(0);
  const [activeTechToast, setActiveTechToast] = useState<TechStatusToast | null>(null);
  const [techNotifications, setTechNotifications] = useState<TechNotificationItem[]>([]);
  const [highlightTechIssueId, setHighlightTechIssueId] = useState<string | undefined>(undefined);
  const initialTechLoadRef = useRef(true);
  const knownTechStatusRef = useRef<Map<string, string>>(new Map());
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastBadgeLoadTimeRef = useRef<number>(0);
  const lastBadgeKeyRef = useRef<string>('');
  const isOffWork = user?.workStatus === 'off_work';

  const {
    effectiveSystemRole,
    viewAdminDashboard,
    canAccessHRPage,
    manageRoles,
    viewOTAdmin,
    approveOT,
    viewAdvanceAdmin,
    approveAdvance,
    viewAllLeave,
    approveLeave,
    viewAllTechnicalIssues,
    editHRPrivate,
  } = usePermissions();

  const canSeeAdminOT = viewOTAdmin || approveOT;
  const canSeeAdminAdvance = viewAdvanceAdmin || approveAdvance;
  const canSeeAdminLeave = viewAllLeave || approveLeave;

  const myPendingRequestsCount = myPendingOTCount + myPendingAdvanceCount + myPendingLeaveCount;
  const hrPendingTotalCount =
    pendingProfileReqCount + adminPendingOTCount + adminPendingAdvanceCount + adminPendingLeaveCount;
  const fallbackAdminApprovalCount = !canAccessHRPage
    ? (canSeeAdminOT ? adminPendingOTCount : 0) +
      (canSeeAdminAdvance ? adminPendingAdvanceCount : 0) +
      (canSeeAdminLeave ? adminPendingLeaveCount : 0)
    : 0;
  const toolsButtonBadgeCount = pendingTechCount + fallbackAdminApprovalCount;

  useEffect(() => {
    if (!manageRoles) {
      setPendingAccessReqCount(0);
      return;
    }
    const loadAccessReqBadge = async () => {
      try {
        const count = await fetchPendingAccessRequestsCount();
        setPendingAccessReqCount(count);
      } catch {
        // ignore permission error if auth is transitioning
      }
    };
    loadAccessReqBadge();
    window.addEventListener('role-access-requests-updated', loadAccessReqBadge);
    return () => {
      window.removeEventListener('role-access-requests-updated', loadAccessReqBadge);
    };
  }, [manageRoles]);

  // Read notification keys tracking
  const [readNotifKeys, setReadNotifKeys] = useState<Set<string>>(() => {
    if (!user?.uid) return new Set<string>();
    try {
      const raw = localStorage.getItem(`read_tech_notifs_${user.uid}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          return new Set<string>(arr.filter((x): x is string => typeof x === 'string'));
        }
      }
    } catch (e) {
      console.warn(e);
    }
    return new Set<string>();
  });
  const readNotifKeysRef = useRef<Set<string>>(readNotifKeys);
  readNotifKeysRef.current = readNotifKeys;

  // Sync readNotifKeys with localStorage on user change
  useEffect(() => {
    if (!user?.uid) {
      setReadNotifKeys(new Set<string>());
      return;
    }
    try {
      const raw = localStorage.getItem(`read_tech_notifs_${user.uid}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          setReadNotifKeys(new Set<string>(arr.filter((x): x is string => typeof x === 'string')));
        }
      }
    } catch (e) {
      console.warn(e);
    }
  }, [user?.uid]);

  const saveReadKeys = (newSet: Set<string>) => {
    setReadNotifKeys(newSet);
    readNotifKeysRef.current = newSet;
    if (user?.uid) {
      try {
        localStorage.setItem(`read_tech_notifs_${user.uid}`, JSON.stringify(Array.from(newSet)));
      } catch (e) {
        console.warn(e);
      }
    }
  };

  const handleMarkAsRead = (notifKey: string) => {
    const updated = new Set<string>(Array.from(readNotifKeysRef.current));
    updated.add(notifKey);
    saveReadKeys(updated);
    setTechNotifications((prev) =>
      prev.map((n) => (n.notifKey === notifKey ? { ...n, read: true } : n))
    );
  };

  const handleMarkAllAsRead = () => {
    const updated = new Set<string>(Array.from(readNotifKeysRef.current));
    techNotifications.forEach((n) => updated.add(n.notifKey));
    saveReadKeys(updated);
    setTechNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const refreshOTBadge = async () => {
    if (!user?.uid) return;
    try {
      const q = canSeeAdminOT
        ? query(collection(db, 'overtime_requests'), where('status', '==', 'pending'), limit(300))
        : query(collection(db, 'overtime_requests'), where('employeeId', '==', user.uid), limit(300));
      const snap = await getDocs(q);
      let myCount = 0;
      let adminCount = 0;
      snap.forEach((doc) => {
        const d = doc.data() as Record<string, any>;
        if (d.status !== 'pending') return;
        if (d.employeeId === user.uid) {
          myCount++;
        } else if (canSeeAdminOT) {
          adminCount++;
        }
      });
      setMyPendingOTCount(myCount);
      setAdminPendingOTCount(adminCount);
    } catch {
      // ignore permission error while auth is transitioning
    }
  };

  const refreshAdvanceBadge = async () => {
    if (!user?.uid) return;
    try {
      const q = canSeeAdminAdvance
        ? query(collection(db, 'advance_requests'), where('status', '==', 'pending'), limit(300))
        : query(collection(db, 'advance_requests'), where('employeeId', '==', user.uid), limit(300));
      const snap = await getDocs(q);
      let myCount = 0;
      let adminCount = 0;
      snap.forEach((doc) => {
        const d = doc.data() as Record<string, any>;
        if (d.status !== 'pending') return;
        if (d.employeeId === user.uid) {
          myCount++;
        } else if (canSeeAdminAdvance) {
          adminCount++;
        }
      });
      setMyPendingAdvanceCount(myCount);
      setAdminPendingAdvanceCount(adminCount);
    } catch {
      // ignore permission error while auth is transitioning
    }
  };

  const refreshLeaveBadge = async () => {
    if (!user?.uid) return;
    try {
      const q = canSeeAdminLeave
        ? query(collection(db, 'leave_requests'), where('status', '==', 'pending'), limit(300))
        : query(collection(db, 'leave_requests'), where('employeeId', '==', user.uid), limit(300));
      const snap = await getDocs(q);
      let myCount = 0;
      let adminCount = 0;
      snap.forEach((doc) => {
        const d = doc.data() as Record<string, any>;
        if (d.status !== 'pending') return;
        if (d.employeeId === user.uid) {
          myCount++;
        } else if (canSeeAdminLeave) {
          adminCount++;
        }
      });
      setMyPendingLeaveCount(myCount);
      setAdminPendingLeaveCount(adminCount);
    } catch {
      // ignore if rules not yet deployed or transitioning
    }
  };

  // Load pending badge counts using filtered queries (no continuous listeners, 5-minute cooldown)
  // Splits own pending requests (shown on /me) from others' pending approvals (shown on HR / approver menu)
  useEffect(() => {
    if (!user?.uid) {
      setPendingTechCount(0);
      setMyPendingOTCount(0);
      setAdminPendingOTCount(0);
      setMyPendingAdvanceCount(0);
      setAdminPendingAdvanceCount(0);
      setMyPendingLeaveCount(0);
      setAdminPendingLeaveCount(0);
      setPendingProfileReqCount(0);
      setTechNotifications([]);
      lastBadgeKeyRef.current = '';
      lastBadgeLoadTimeRef.current = 0;
      return;
    }

    const badgeKey = [
      user.uid,
      viewAllTechnicalIssues,
      canSeeAdminOT,
      canSeeAdminAdvance,
      canSeeAdminLeave,
      editHRPrivate,
    ].join('|');

    if (lastBadgeKeyRef.current !== badgeKey) {
      lastBadgeKeyRef.current = badgeKey;
      lastBadgeLoadTimeRef.current = 0;
    }

    const qTech = viewAllTechnicalIssues
      ? query(
          collection(db, 'technical_issues'),
          where('status', 'in', ['pending', 'in_progress'])
        )
      : query(
          collection(db, 'technical_issues'),
          where('reporterId', '==', user.uid)
        );

    const loadBadgeCounts = async () => {
      const now = Date.now();
      if (now - lastBadgeLoadTimeRef.current < 5 * 60 * 1000) {
        return;
      }
      lastBadgeLoadTimeRef.current = now;
      try {
        const snapTech = await getDocs(qTech);
        let count = 0;
        const notifsList: TechNotificationItem[] = [];

        snapTech.forEach((doc) => {
          const d = doc.data() as Record<string, any>;
          if (d.status === 'pending' || d.status === 'in_progress') {
            count++;
          }
          const isMyIssue = user && (d.reporterId === user.uid || (user.username && d.reporterUsername === user.username));
          if (isMyIssue && (d.status === 'in_progress' || d.status === 'resolved')) {
            const notifKey = `${doc.id}_${d.status}_${d.updatedAt || 0}`;
            notifsList.push({
              id: doc.id,
              title: d.title || 'ปัญหาเทคนิค',
              serialNumber: d.serialNumber || '-',
              status: d.status,
              statusChangedBy: d.statusChangedBy,
              adminNote: d.adminNote,
              updatedAt: d.updatedAt || d.createdAt || Date.now(),
              read: readNotifKeysRef.current.has(notifKey),
              notifKey,
            });
          }
        });
        notifsList.sort((a, b) => b.updatedAt - a.updatedAt);
        setTechNotifications(notifsList);
        setPendingTechCount(count);

        await Promise.all([
          refreshOTBadge(),
          refreshAdvanceBadge(),
          refreshLeaveBadge(),
        ]);

        if (editHRPrivate) {
          const pendingProfCount = await fetchPendingProfileRequestsCount().catch(() => 0);
          setPendingProfileReqCount(pendingProfCount);
        } else {
          setPendingProfileReqCount(0);
        }
      } catch (e) {
        console.warn('Load badge counts error:', e);
      }
    };

    loadBadgeCounts();

    const handleRefreshProfileReqBadge = async () => {
      if (editHRPrivate) {
        const c = await fetchPendingProfileRequestsCount().catch(() => 0);
        setPendingProfileReqCount(c);
      }
    };
    const handleRefreshOTBadge = () => {
      refreshOTBadge();
    };
    const handleRefreshAdvanceBadge = () => {
      refreshAdvanceBadge();
    };
    const handleRefreshLeaveBadge = () => {
      refreshLeaveBadge();
    };
    window.addEventListener('hr-profile-requests-updated', handleRefreshProfileReqBadge);
    window.addEventListener('ot-requests-updated', handleRefreshOTBadge);
    window.addEventListener('advance-requests-updated', handleRefreshAdvanceBadge);
    window.addEventListener('leave-requests-updated', handleRefreshLeaveBadge);
    return () => {
      window.removeEventListener('hr-profile-requests-updated', handleRefreshProfileReqBadge);
      window.removeEventListener('ot-requests-updated', handleRefreshOTBadge);
      window.removeEventListener('advance-requests-updated', handleRefreshAdvanceBadge);
      window.removeEventListener('leave-requests-updated', handleRefreshLeaveBadge);
    };
  }, [
    user?.uid,
    user?.username,
    user?.role,
    viewAllTechnicalIssues,
    canSeeAdminOT,
    canSeeAdminAdvance,
    canSeeAdminLeave,
    editHRPrivate,
  ]);

  useEffect(() => {
    if ('Notification' in window) {
      setNotifGranted(Notification.permission === 'granted');
    }
  }, []);

  useEffect(() => {
    const handleOpenRefinance = (e: any) => {
      if (e.detail?.model) {
        setRefinanceModalModel(e.detail.model);
      }
      setShowRefinanceModal(true);
    };

    const handleOpenOT = (e: any) => {
      if (e.detail?.tab === 'new' || e.detail?.tab === 'admin' || e.detail?.tab === 'my') {
        setOtDefaultTab(e.detail.tab);
      } else {
        setOtDefaultTab('my');
      }
      setShowOTModal(true);
    };

    const handleOpenAdvance = (e: any) => {
      if (e.detail?.tab === 'new' || e.detail?.tab === 'admin' || e.detail?.tab === 'my') {
        setAdvanceDefaultTab(e.detail.tab);
      } else {
        setAdvanceDefaultTab('my');
      }
      setShowAdvanceModal(true);
    };

    const handleOpenLeave = (e: any) => {
      if (e.detail?.tab === 'new' || e.detail?.tab === 'my') {
        setLeaveDefaultTab(e.detail.tab);
      } else {
        setLeaveDefaultTab('my');
      }
      setShowLeaveModal(true);
    };

    const handleOpenShift = () => {
      setShowShiftModal(true);
    };

    const handleOpenMessenger = (e: any) => {
      if (e.detail?.province) {
        setMessengerInitialProvince(e.detail.province);
      } else {
        setMessengerInitialProvince('all');
      }
      setShowMessengerModal(true);
    };

    const handleOpenEmployeeQR = (e: any) => {
      if (e.detail?.tab) {
        setEmployeeQRDefaultTab(e.detail.tab);
      } else {
        setEmployeeQRDefaultTab('directory');
      }
      if (e.detail?.employeeId) {
        setSelectedEmployeeQRId(e.detail.employeeId);
      }
      setShowEmployeeQRModal(true);
    };

    window.addEventListener('open-refinance-guide', handleOpenRefinance);
    window.addEventListener('open-ot-modal', handleOpenOT);
    window.addEventListener('open-advance-modal', handleOpenAdvance);
    window.addEventListener('open-leave-modal', handleOpenLeave);
    window.addEventListener('open-shift-modal', handleOpenShift);
    window.addEventListener('open-messenger-modal', handleOpenMessenger);
    window.addEventListener('open-employee-qr-modal', handleOpenEmployeeQR);
    return () => {
      window.removeEventListener('open-refinance-guide', handleOpenRefinance);
      window.removeEventListener('open-ot-modal', handleOpenOT);
      window.removeEventListener('open-advance-modal', handleOpenAdvance);
      window.removeEventListener('open-leave-modal', handleOpenLeave);
      window.removeEventListener('open-shift-modal', handleOpenShift);
      window.removeEventListener('open-messenger-modal', handleOpenMessenger);
      window.removeEventListener('open-employee-qr-modal', handleOpenEmployeeQR);
    };
  }, []);

  // Click outside to close tools or user dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (toolsDropdownRef.current && !toolsDropdownRef.current.contains(target)) {
        setShowToolsDropdown(false);
      }
      if (userDropdownRef.current && !userDropdownRef.current.contains(target)) {
        setShowUserDropdown(false);
      }
    };

    if (showToolsDropdown || showUserDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showToolsDropdown, showUserDropdown]);

  // Close dropdowns on route navigation
  useEffect(() => {
    setShowToolsDropdown(false);
    setShowUserDropdown(false);
  }, [location.pathname]);

  const handleRequestNotification = async () => {
    if ('Notification' in window) {
      const perm = await Notification.requestPermission();
      setNotifGranted(perm === 'granted');
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex flex-col text-slate-800 dark:text-slate-100 transition-colors duration-200">
      {/* Top Navbar */}
      <nav className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 sticky top-0 z-30 transition-colors">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-14 sm:h-16 gap-2 sm:gap-4">
            
            {/* Logo & Navigation */}
            <div className="flex items-center gap-3 lg:gap-6 shrink-0 min-w-0">
              <Link to="/" className="flex items-center gap-2.5 shrink-0 group" title="หน้าแรก">
                <Logo size="sm" className="shrink-0 scale-95 sm:scale-100 transition-transform group-hover:scale-105" />
                <div className="hidden lg:block border-l border-slate-200 dark:border-slate-800 pl-3 shrink-0">
                  <span className="font-bold text-sm text-slate-900 dark:text-white leading-tight block whitespace-nowrap tracking-tight">
                    ไทย พลัส+
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap block">
                    ระบบจัดการคิวงาน
                  </span>
                </div>
              </Link>
 
              {/* Unified Nav Links (iPad & Desktop - Mobile uses Bottom Dock) */}
              <div className="hidden md:flex items-center gap-1 bg-slate-100/80 dark:bg-slate-800/60 p-1 rounded-xl border border-slate-200/60 dark:border-slate-700/50 shrink-0">
                <Link
                  to="/"
                  className={clsx(
                    'inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer',
                    location.pathname === '/' 
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs font-bold' 
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  )}
                  title="คิวงาน"
                >
                  <ListTodo className="w-4 h-4 shrink-0" />
                  <span className="hidden xl:inline">คิวงาน</span>
                </Link>
 
                <Link
                  to="/admin"
                  className={clsx(
                    'inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer',
                    location.pathname === '/admin' 
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs font-bold' 
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  )}
                  title="แดชบอร์ด & สถิติ"
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                  <span className="hidden xl:inline">แดชบอร์ด</span>
                </Link>

                <button
                  type="button"
                  onClick={() => setShowShiftModal(true)}
                  className={clsx(
                    'inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer',
                    showShiftModal
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  )}
                  title="ตารางกะการทำงาน"
                >
                  <CalendarCheck className="w-4 h-4 shrink-0" />
                  <span className="hidden xl:inline">ตารางกะ</span>
                </button>

                {canAccessHRPage && (
                  <Link
                    to="/hr"
                    className={clsx(
                      'inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer',
                      location.pathname === '/hr' 
                        ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs font-bold' 
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    )}
                    title={
                      hrPendingTotalCount > 0
                        ? `ระบบพนักงาน HR (รออนุมัติทั้งหมด ${hrPendingTotalCount} รายการ)`
                        : 'ระบบพนักงาน HR'
                    }
                  >
                    <Users className="w-4 h-4 shrink-0" />
                    <span className="hidden xl:inline">HR</span>
                    {hrPendingTotalCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-rose-500 text-white tabular-nums">
                        {hrPendingTotalCount}
                      </span>
                    )}
                  </Link>
                )}

                {!user?.isRoleOnlyUser && (
                  <Link
                    to="/me"
                    className={clsx(
                      'inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer',
                      location.pathname === '/me'
                        ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs font-bold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    )}
                    title={
                      myPendingRequestsCount > 0
                        ? `ข้อมูลของฉัน (คำขอของฉันรออนุมัติ ${myPendingRequestsCount} รายการ)`
                        : 'ข้อมูลของฉัน (ลา, OT, เบิกเงิน, สลิป, โปรไฟล์)'
                    }
                  >
                    <User className="w-4 h-4 shrink-0" />
                    <span className="hidden xl:inline">ข้อมูลของฉัน</span>
                    {myPendingRequestsCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-white tabular-nums">
                        {myPendingRequestsCount}
                      </span>
                    )}
                  </Link>
                )}

                {manageRoles && (
                  <Link
                    to="/roles"
                    className={clsx(
                      'inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer',
                      location.pathname === '/roles'
                        ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-2xs font-bold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    )}
                    title="จัดการสิทธิ์ผู้ใช้งาน (เฉพาะแอดมินสูงสุด)"
                  >
                    <Shield className="w-4 h-4 shrink-0" />
                    <span className="hidden xl:inline">จัดการสิทธิ์</span>
                    {pendingAccessReqCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-rose-500 text-white tabular-nums">
                        {pendingAccessReqCount}
                      </span>
                    )}
                  </Link>
                )}

                {/* เมนูดรอปดาวน์รวมเครื่องมือและบริการ */}
                <div className="relative" ref={toolsDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setShowToolsDropdown(!showToolsDropdown)}
                    className={clsx(
                      'relative inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer',
                      showToolsDropdown
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : toolsButtonBadgeCount > 0
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    )}
                    title="บริการและเครื่องมือ (Agent, เรทผ่อน, แมสเซนเจอร์, QR, แจ้งปัญหา)"
                  >
                    <Layers className={clsx("w-4 h-4 shrink-0", showToolsDropdown ? "text-white" : "text-indigo-500")} />
                    <span className="hidden xl:inline">บริการ & คำขอ</span>
                    
                    {/* Badge รวมเตือนรายการรอดำเนินการ */}
                    {toolsButtonBadgeCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-rose-500 text-white tabular-nums">
                        {toolsButtonBadgeCount}
                      </span>
                    )}

                    <ChevronDown className={clsx(
                      "w-3.5 h-3.5 transition-transform duration-200 shrink-0 opacity-70 hidden xl:inline-block",
                      showToolsDropdown && "rotate-180"
                    )} />
                  </button>

                  {/* Dropdown Menu Panel */}
                  {showToolsDropdown && (
                    <div className="absolute left-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200/90 dark:border-slate-800 py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                      <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800/80 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        บริการและแบบฟอร์มพนักงาน
                      </div>

                      {/* 0. รายชื่อ Agent & บัญชีธนาคาร */}
                      <Link
                        to="/agents"
                        onClick={() => setShowToolsDropdown(false)}
                        className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 shrink-0">
                            <Building2 className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                              รายชื่อ Agent & บัญชีธนาคาร
                            </span>
                            <span className="text-[11px] text-slate-400 block truncate">
                              ข้อมูลตัวแทนและเลขบัญชีโอนเงิน
                            </span>
                          </div>
                        </div>
                      </Link>

                      {/* 1. ลิงก์ย้าย ลา OT เบิกเงิน ไปที่หน้า /me */}
                      {!user?.isRoleOnlyUser && (
                        <Link
                          to="/me"
                          onClick={() => setShowToolsDropdown(false)}
                          className="w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 transition group cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 shrink-0">
                              <User className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300 block leading-snug group-hover:text-indigo-600 dark:group-hover:text-indigo-200">
                                ลา OT เบิกเงิน ย้ายไปที่ข้อมูลของฉันแล้ว
                              </span>
                              <span className="text-[11px] text-slate-400 block truncate">
                                แตะเพื่อเปิดหน้าข้อมูลของฉัน
                              </span>
                            </div>
                          </div>

                          {myPendingRequestsCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white shrink-0 tabular-nums">
                              {myPendingRequestsCount}
                            </span>
                          )}
                        </Link>
                      )}

                      {/* ทางเข้าสำรองสำหรับผู้อนุมัติที่ไม่มีสิทธิ์เข้าหน้า HR */}
                      {!canAccessHRPage && canSeeAdminAdvance && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowToolsDropdown(false);
                            setAdvanceDefaultTab('admin');
                            setShowAdvanceModal(true);
                          }}
                          className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 shrink-0">
                              <Banknote className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
                                อนุมัติเบิกเงินแอดวานซ์
                              </span>
                              <span className="text-[11px] text-slate-400 block truncate">
                                ตรวจสอบและอนุมัติคำขอเบิกเงิน
                              </span>
                            </div>
                          </div>
                          {adminPendingAdvanceCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white shrink-0 tabular-nums">
                              {adminPendingAdvanceCount}
                            </span>
                          )}
                        </button>
                      )}

                      {!canAccessHRPage && canSeeAdminOT && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowToolsDropdown(false);
                            setOtDefaultTab('admin');
                            setShowOTModal(true);
                          }}
                          className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 shrink-0">
                              <Clock className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                                อนุมัติคำขอ OT
                              </span>
                              <span className="text-[11px] text-slate-400 block truncate">
                                ตรวจสอบและอนุมัติเวลาล่วงเวลา
                              </span>
                            </div>
                          </div>
                          {adminPendingOTCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white shrink-0 tabular-nums">
                              {adminPendingOTCount}
                            </span>
                          )}
                        </button>
                      )}

                      {!canAccessHRPage && canSeeAdminLeave && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowToolsDropdown(false);
                            setLeaveDefaultTab('my');
                            setShowLeaveModal(true);
                          }}
                          className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="p-2 rounded-xl bg-teal-50 dark:bg-teal-950/80 text-teal-600 dark:text-teal-400 shrink-0">
                              <CalendarOff className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-teal-600 dark:group-hover:text-teal-400">
                                ตรวจสอบคำขอลางาน
                              </span>
                              <span className="text-[11px] text-slate-400 block truncate">
                                รายการใบลารออนุมัติ
                              </span>
                            </div>
                          </div>
                          {adminPendingLeaveCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-600 text-white shrink-0 tabular-nums">
                              {adminPendingLeaveCount}
                            </span>
                          )}
                        </button>
                      )}

                      {/* 4. ตารางรีไฟแนนซ์ iPhone */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowToolsDropdown(false);
                          setRefinanceModalModel(undefined);
                          setShowRefinanceModal(true);
                        }}
                        className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 shrink-0">
                            <Zap className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-amber-600 dark:group-hover:text-amber-400">
                              ตารางรีไฟแนนซ์ iPhone
                            </span>
                            <span className="text-[11px] text-slate-400 block truncate">
                              คำนวณค่างวดผ่อน & สุขภาพแบต
                            </span>
                          </div>
                        </div>
                      </button>

                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                      {/* 4. รายชื่อแมสเซนเจอร์ Thunder Cloud */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowToolsDropdown(false);
                          setMessengerInitialProvince('all');
                          setShowMessengerModal(true);
                        }}
                        className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="p-2 rounded-xl bg-sky-50 dark:bg-sky-950/80 text-sky-600 dark:text-sky-400 shrink-0">
                            <Bike className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-sky-600 dark:group-hover:text-sky-400">
                              รายชื่อแมสเซนเจอร์
                            </span>
                            <span className="text-[11px] text-slate-400 block truncate">
                              ติดต่อแมส 98+ คน ทุกพื้นที่ทั่วประเทศ
                            </span>
                          </div>
                        </div>
                      </button>

                      {/* 5. ระบบ QR Code พนักงาน */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowToolsDropdown(false);
                          setEmployeeQRDefaultTab('directory');
                          setShowEmployeeQRModal(true);
                        }}
                        className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="p-2 rounded-xl bg-purple-50 dark:bg-purple-950/80 text-purple-600 dark:text-purple-400 shrink-0">
                            <QrCode className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-purple-600 dark:group-hover:text-purple-400">
                              QR Code พนักงาน
                            </span>
                            <span className="text-[11px] text-slate-400 block truncate">
                              โอนเงินคืน · ฝากซื้อของ · เพิ่ม QR
                            </span>
                          </div>
                        </div>
                      </button>

                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                      {/* 6. แจ้งปัญหาเทคนิค */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowToolsDropdown(false);
                          setShowTechModal(true);
                        }}
                        className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400 shrink-0">
                            <Wrench className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-rose-600 dark:group-hover:text-rose-400">
                              แจ้งปัญหาเทคนิค
                            </span>
                            <span className="text-[11px] text-slate-400 block truncate">
                              รายงานระบบขัดข้องหรือตัวเครื่อง
                            </span>
                          </div>
                        </div>

                        {pendingTechCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500 text-white shrink-0 tabular-nums">
                            {pendingTechCount}
                          </span>
                        )}
                      </button>

                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                      {/* 7. ออกจากระบบ */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowToolsDropdown(false);
                          logout();
                        }}
                        className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-rose-50 dark:hover:bg-rose-950/40 transition group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400 shrink-0">
                            <LogOut className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-rose-600 dark:text-rose-400 block">
                              ออกจากระบบ
                            </span>
                            <span className="text-[11px] text-slate-400 block truncate">
                              สลับผู้ใช้ / ออกจากบัญชีปัจจุบัน
                            </span>
                          </div>
                        </div>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
 
            {/* User Profile & Actions */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Employee Work Shift Status (เข้างาน / เลิกงาน) */}
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    if (isOffWork) {
                      clockIn();
                    } else {
                      setShowClockOutModal(true);
                    }
                  }}
                  className={clsx(
                    "h-9 px-2.5 sm:px-3 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap",
                    isOffWork
                      ? "border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                      : "border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80"
                  )}
                  title={isOffWork ? "ขณะนี้หยุดงาน (คลิกเพื่อเข้างาน)" : "ขณะนี้เข้างานอยู่ (คลิกเพื่อบันทึกเลิกงาน)"}
                >
                  <span className={clsx(
                    "w-2 h-2 rounded-full shrink-0",
                    isOffWork ? "bg-slate-400" : "bg-emerald-500"
                  )} />
                  <span className="hidden sm:inline">
                    {isOffWork ? 'หยุด' : 'เข้างานอยู่'}
                  </span>
                </button>
              )}

              {/* Notification Center */}
              <NotificationCenter
                notifications={techNotifications}
                unreadCount={techNotifications.filter((n) => !n.read).length}
                onMarkAsRead={handleMarkAsRead}
                onMarkAllAsRead={handleMarkAllAsRead}
                onOpenIssue={(issueId) => {
                  setHighlightTechIssueId(issueId);
                  setShowTechModal(true);
                }}
                onOpenAllIssues={() => {
                  setHighlightTechIssueId(undefined);
                  setShowTechModal(true);
                }}
                notifGranted={notifGranted}
                onRequestNotificationPermission={handleRequestNotification}
              />

              {/* Dark Mode Toggle */}
              <button
                type="button"
                onClick={toggleDarkMode}
                className="w-9 h-9 rounded-xl border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center justify-center cursor-pointer shrink-0"
                title={isDarkMode ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด'}
                aria-label="Toggle Dark Mode"
              >
                {isDarkMode ? (
                  <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                ) : (
                  <Moon className="w-4 h-4 text-slate-600 shrink-0" />
                )}
              </button>
 
              {/* User Profile & Actions Dropdown */}
              {user && (
                <div className="relative pl-1.5 sm:pl-2 border-l border-slate-200/80 dark:border-slate-800 shrink-0" ref={userDropdownRef}>
                  <button
                    id="open-avatar-selector-btn"
                    type="button"
                    onClick={() => setShowUserDropdown(!showUserDropdown)}
                    className={clsx(
                      "group flex items-center gap-1.5 sm:gap-2 p-1 rounded-xl transition cursor-pointer text-left shrink-0",
                      showUserDropdown
                        ? "bg-slate-100 dark:bg-slate-800 ring-2 ring-indigo-500/20"
                        : "hover:bg-slate-100 dark:hover:bg-slate-800/80"
                    )}
                    title={user?.name ? `${user.name} (${SYSTEM_ROLE_LABELS[effectiveSystemRole]}) - เมนูผู้ใช้` : "เมนูผู้ใช้"}
                    aria-expanded={showUserDropdown}
                    aria-haspopup="true"
                  >
                    <div className="relative shrink-0">
                      <AnimalAvatar 
                        avatarEmoji={user?.avatarEmoji}
                        identifier={user?.username || user?.uid || 'user'} 
                        name={user?.name || 'User'} 
                        size="sm" 
                      />
                    </div>

                    {/* ชื่อผู้ใช้ + ป้ายสิทธิ์: แสดงเต็มเฉพาะจอกว้างมาก (2xl ขึ้นไป) */}
                    <div className="hidden 2xl:block text-left mr-0.5 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[110px] block leading-tight group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                          {user?.name}
                        </span>
                        <span
                          className={clsx(
                            'inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold border leading-tight shrink-0',
                            getRoleBadgeStyle(effectiveSystemRole)
                          )}
                        >
                          {SYSTEM_ROLE_LABELS[effectiveSystemRole]}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 block leading-tight">
                        @{user?.username || 'member'}
                      </span>
                    </div>

                    <ChevronDown className={clsx(
                      "w-3.5 h-3.5 text-slate-400 transition-transform duration-200 shrink-0",
                      showUserDropdown && "rotate-180"
                    )} />
                  </button>

                  {/* Dropdown Menu Panel */}
                  {showUserDropdown && (
                    <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200/90 dark:border-slate-800 py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                      {/* ส่วนบนสุด: ชื่อผู้ใช้ + ป้ายสิทธิ์ */}
                      <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
                        <div className="relative shrink-0">
                          <AnimalAvatar 
                            avatarEmoji={user?.avatarEmoji}
                            identifier={user?.username || user?.uid || 'user'} 
                            name={user?.name || 'User'} 
                            size="md" 
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate block">
                              {user?.name}
                            </span>
                            <span
                              className={clsx(
                                'inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold border leading-tight shrink-0',
                                getRoleBadgeStyle(effectiveSystemRole)
                              )}
                            >
                              {SYSTEM_ROLE_LABELS[effectiveSystemRole]}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 block truncate mt-0.5">
                            @{user?.username || 'member'} {user?.email ? `· ${user.email}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setShowUserDropdown(false);
                              setShowAvatarModal(true);
                            }}
                            className="mt-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 font-semibold cursor-pointer"
                          >
                            <Smile className="w-3 h-3 shrink-0" />
                            <span>เปลี่ยนรูปตัวการ์ตูน</span>
                          </button>
                        </div>
                      </div>

                      {/* เมนูตัวเลือก */}
                      <div className="py-1">
                        {/* 1. ข้อมูลของฉัน */}
                        {!user?.isRoleOnlyUser && (
                          <Link
                            to="/me"
                            onClick={() => setShowUserDropdown(false)}
                            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition group cursor-pointer"
                          >
                            <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 shrink-0">
                              <User className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                                ข้อมูลของฉัน
                              </span>
                              <span className="text-[11px] text-slate-400 block truncate">
                                โปรไฟล์พนักงาน สลิปเงินเดือน เอกสารภาษี
                              </span>
                            </div>
                          </Link>
                        )}
                      </div>

                      {/* 3. ออกจากระบบ (ล่างสุดสีแดง) */}
                      <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => {
                            setShowUserDropdown(false);
                            logout();
                          }}
                          className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition group cursor-pointer"
                        >
                          <span className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400 shrink-0">
                            <LogOut className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-rose-600 dark:text-rose-400 block">
                              ออกจากระบบ
                            </span>
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 block truncate">
                              สลับผู้ใช้ / ออกจากบัญชีปัจจุบัน
                            </span>
                          </div>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </nav>

      {/* Main Page Area */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 pb-28 md:py-6">
        {isQuotaExceeded && location.pathname !== '/' && (
          <div className="mb-4">
            <QuotaExceededBanner />
          </div>
        )}
        <Outlet
          context={{
            profile: pendingProfileReqCount,
            ot: adminPendingOTCount,
            advance: adminPendingAdvanceCount,
            leave: adminPendingLeaveCount,
          }}
        />
      </main>

      {/* Avatar Customization Modal */}
      {user && showAvatarModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <AvatarSelectorModal
            isOpen={showAvatarModal}
            onClose={() => setShowAvatarModal(false)}
          />
        </Suspense>
      )}

      {/* Clock Out Confirmation Modal */}
      {user && (
        <ClockOutConfirmModal
          isOpen={showClockOutModal}
          onClose={() => setShowClockOutModal(false)}
          employeeId={user.uid}
          employeeName={user.name}
          isSelf={true}
          onSuccess={(res) => {
            if (res.returnedCasesCount > 0) {
              alert(`บันทึกเลิกงานเรียบร้อยแล้ว ส่งเคสคืนกลับไป "รอรับเคส" จำนวน ${res.returnedCasesCount} เคส`);
            }
          }}
        />
      )}

      {/* Auto Clock-Out & Inactivity Warning Modal */}
      <InactivityWarningModal
        isWarning={isIdleWarning}
        remainingMs={idleRemainingMs}
        isAutoClockedOut={isAutoClockedOut}
        returnedCasesCount={autoReturnedCasesCount}
        onResetActivity={resetActivity}
        onDismissAutoClockOut={dismissAutoClockOut}
      />

      {/* Technical Issues Modal */}
      {user && showTechModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <TechnicalIssueModal
            isOpen={showTechModal}
            onClose={() => {
              setShowTechModal(false);
              setHighlightTechIssueId(undefined);
            }}
            highlightIssueId={highlightTechIssueId}
          />
        </Suspense>
      )}

      {/* Refinance Rates & Installment Guide Modal */}
      {showRefinanceModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <RefinanceGuideModal
            isOpen={showRefinanceModal}
            onClose={() => setShowRefinanceModal(false)}
            initialModel={refinanceModalModel}
          />
        </Suspense>
      )}

      {/* Messenger Directory Modal (Thunder Cloud 98 couriers) */}
      {showMessengerModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <MessengerDirectoryModal
            isOpen={showMessengerModal}
            onClose={() => setShowMessengerModal(false)}
            initialProvince={messengerInitialProvince}
          />
        </Suspense>
      )}

      {/* Overtime Request & Approval Modal */}
      {user && showOTModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <OvertimeModal
            isOpen={showOTModal}
            onClose={() => {
              setShowOTModal(false);
              window.dispatchEvent(new CustomEvent('me-modal-closed', { detail: { type: 'ot' } }));
              refreshOTBadge();
            }}
            defaultTab={otDefaultTab}
          />
        </Suspense>
      )}

      {/* Advance Request & Approval Modal (with slip attachment) */}
      {user && showAdvanceModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <AdvanceModal
            isOpen={showAdvanceModal}
            onClose={() => {
              setShowAdvanceModal(false);
              window.dispatchEvent(new CustomEvent('me-modal-closed', { detail: { type: 'advance' } }));
              refreshAdvanceBadge();
            }}
            defaultTab={advanceDefaultTab}
          />
        </Suspense>
      )}

      {/* Employee Leave Request Modal */}
      {user && showLeaveModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <LeaveModal
            isOpen={showLeaveModal}
            onClose={() => {
              setShowLeaveModal(false);
              window.dispatchEvent(new CustomEvent('me-modal-closed', { detail: { type: 'leave' } }));
              refreshLeaveBadge();
            }}
            defaultTab={leaveDefaultTab}
          />
        </Suspense>
      )}

      {/* Employee QR Code & Peer Repayment Modal */}
      {showEmployeeQRModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <EmployeeQRModal
            isOpen={showEmployeeQRModal}
            onClose={() => {
              setShowEmployeeQRModal(false);
              setSelectedEmployeeQRId(undefined);
            }}
            initialEmployeeId={selectedEmployeeQRId}
            initialTab={employeeQRDefaultTab}
          />
        </Suspense>
      )}

      {/* Employee Shift Schedule Modal */}
      {user && showShiftModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <EmployeeShiftModal
            isOpen={showShiftModal}
            onClose={() => setShowShiftModal(false)}
          />
        </Suspense>
      )}

      {/* Floating Status Notification for Employee */}
      {activeTechToast && (
        <div className="fixed top-20 right-3 sm:right-6 z-50 max-w-sm sm:max-w-md w-[calc(100vw-1.5rem)] animate-in slide-in-from-top-4 fade-in duration-300">
          <div
            className={clsx(
              'p-4 rounded-2xl shadow-2xl border backdrop-blur-md transition-all',
              activeTechToast.status === 'in_progress'
                ? 'bg-sky-50/95 dark:bg-sky-950/95 border-sky-300 dark:border-sky-800 text-sky-950 dark:text-sky-100 shadow-sky-500/10'
                : 'bg-emerald-50/95 dark:bg-emerald-950/95 border-emerald-300 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100 shadow-emerald-500/10'
            )}
          >
            <div className="flex items-start gap-3">
              <div
                className={clsx(
                  'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs',
                  activeTechToast.status === 'in_progress'
                    ? 'bg-sky-500 text-white animate-pulse'
                    : 'bg-emerald-500 text-white'
                )}
              >
                {activeTechToast.status === 'in_progress' ? (
                  <Clock className="w-5 h-5" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
              </div>

              <div className="flex-1 min-w-0 pr-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={clsx(
                      'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider',
                      activeTechToast.status === 'in_progress'
                        ? 'bg-sky-200 dark:bg-sky-900 text-sky-800 dark:text-sky-200'
                        : 'bg-emerald-200 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200'
                    )}
                  >
                    {activeTechToast.status === 'in_progress' ? '🛠️ แอดมินรับเรื่องแล้ว' : '✅ แก้ไขเสร็จสิ้นแล้ว'}
                  </span>
                  {activeTechToast.statusChangedBy && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      โดย {activeTechToast.statusChangedBy}
                    </span>
                  )}
                </div>

                <h4 className="font-bold text-sm mt-1 truncate text-slate-900 dark:text-white">
                  {activeTechToast.title}
                </h4>

                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">
                  SN: <span className="font-mono font-semibold">{activeTechToast.serialNumber}</span>
                  {activeTechToast.adminNote ? ` • "${activeTechToast.adminNote}"` : ''}
                </p>

                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleMarkAsRead(activeTechToast.notifKey);
                      setHighlightTechIssueId(activeTechToast.issueId);
                      setShowTechModal(true);
                      setActiveTechToast(null);
                    }}
                    className={clsx(
                      'px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs',
                      activeTechToast.status === 'in_progress'
                        ? 'bg-sky-600 hover:bg-sky-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    )}
                  >
                    <span>เปิดดูรายละเอียด</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTechToast(null)}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer"
                  >
                    ปิด
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveTechToast(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer"
                title="ปิดการแจ้งเตือน"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Dock & Action Drawer */}
      {user && (
        <MobileBottomNav
          user={user}
          myPendingRequestsCount={myPendingRequestsCount}
          hrPendingTotalCount={hrPendingTotalCount}
          adminPendingOTCount={adminPendingOTCount}
          adminPendingAdvanceCount={adminPendingAdvanceCount}
          adminPendingLeaveCount={adminPendingLeaveCount}
          pendingTechCount={pendingTechCount}
          pendingAccessReqCount={pendingAccessReqCount}
          onOpenOT={() => {
            setOtDefaultTab(canSeeAdminOT ? 'admin' : 'my');
            setShowOTModal(true);
          }}
          onOpenAdvance={() => {
            setAdvanceDefaultTab(canSeeAdminAdvance ? 'admin' : 'my');
            setShowAdvanceModal(true);
          }}
          onOpenLeave={() => {
            setLeaveDefaultTab('my');
            setShowLeaveModal(true);
          }}
          onOpenRefinance={() => {
            setRefinanceModalModel(undefined);
            setShowRefinanceModal(true);
          }}
          onOpenMessenger={() => {
            setMessengerInitialProvince('all');
            setShowMessengerModal(true);
          }}
          onOpenEmployeeQR={() => {
            setEmployeeQRDefaultTab('directory');
            setShowEmployeeQRModal(true);
          }}
          onOpenTech={() => {
            setShowTechModal(true);
          }}
          onToggleDarkMode={toggleDarkMode}
          isDarkMode={isDarkMode}
          onClockToggle={() => {
            if (isOffWork) {
              clockIn();
            } else {
              setShowClockOutModal(true);
            }
          }}
          isOffWork={isOffWork}
          onLogout={logout}
        />
      )}
    </div>
  );
}
