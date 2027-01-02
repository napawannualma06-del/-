import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  AccessRequestApproveMode,
  approveAccessRequestBatch,
  CONFIGURABLE_PERMISSION_KEYS,
  CONFIGURABLE_SYSTEM_ROLES,
  countTotalSuperAdmins,
  fetchAllEmployeeLoginLinks,
  fetchAllUserPermissions,
  fetchAllUserRoles,
  fetchHRProfiles,
  fetchPendingAccessRequests,
  fetchRoleAuditLogs,
  fetchRolePermissionsConfig,
  getLocalTodayYMD,
  HR_PRIVATE_IDLE_TIMEOUT_MS,
  isHrAdminEmail,
  isResignedBefore,
  lockHrAdminEmailSession,
  maskEmailForDisplay,
  PRIMARY_ADMIN_USER_ID,
  purgeLegacyPinFieldsFromUsers,
  PurgeLegacyPinResult,
  LEGACY_PIN_FIELDS,
  rejectAccessRequest,
  repairLoginIndexFromEmployeeLogins,
  RepairLoginIndexResult,
  resolveDuplicateLoginIndexEmail,
  reverifyGoogleSessionForUnlock,
  revokeUserRoleWithAudit,
  saveRolePermissionsConfigWithAudit,
  saveUserRoleWithAudit,
  setUserOverridesWithAudit,
  signInHrAdminEmail,
  SYSTEM_ROLE_LABELS,
  VALID_SYSTEM_ROLES,
} from '../lib/hrService';
import {
  PERMISSION_RULES,
  resolveRolePermissionValue,
  usePermissions,
} from '../lib/permissions';
import { getRoleBadgeStyle } from '../lib/roleStyles';
import { useStore } from '../store/useStore';
import {
  AccessRequestDoc,
  ConfigurablePermissionKey,
  ConfigurableSystemRole,
  HRProfile,
  RoleAuditDoc,
  RolePermissionsConfigDoc,
  RolePermissionsMatrix,
  SystemRole,
  UserPermissionDoc,
  UserRoleDoc,
} from '../types';

interface UnifiedRoleRow {
  email: string;
  displayName: string;
  position?: string;
  employeeId?: string;
  isLinkedEmployee: boolean;
  hasUserRoleDoc: boolean;
  currentRole: SystemRole;
  updatedAt: number;
  updatedBy: string;
}

const PERMISSION_GROUPS: ReadonlyArray<{
  groupTitle: string;
  items: readonly ConfigurablePermissionKey[];
}> = [
  { groupTitle: 'เคสและแดชบอร์ด', items: ['viewAdminDashboard', 'manageCases'] },
  { groupTitle: 'OT', items: ['viewOTAdmin', 'approveOT'] },
  { groupTitle: 'ตารางกะ', items: ['viewShiftsAdmin', 'manageShifts'] },
  { groupTitle: 'แอดวานซ์', items: ['viewAdvanceAdmin', 'approveAdvance'] },
  { groupTitle: 'ลา', items: ['viewAllLeave', 'approveLeave'] },
  { groupTitle: 'เงินเดือนและข้อมูลลับ', items: ['viewHRPrivate', 'editHRPrivate'] },
  { groupTitle: 'ปัญหาเทคนิค', items: ['viewAllTechnicalIssues', 'manageTechnicalIssues'] },
];

const VIEW_TO_EDIT_PAIR: Partial<Record<ConfigurablePermissionKey, ConfigurablePermissionKey>> = {
  viewOTAdmin: 'approveOT',
  viewShiftsAdmin: 'manageShifts',
  viewAdvanceAdmin: 'approveAdvance',
  viewAllLeave: 'approveLeave',
  viewHRPrivate: 'editHRPrivate',
  viewAllTechnicalIssues: 'manageTechnicalIssues',
};

const EDIT_TO_VIEW_PAIR: Partial<Record<ConfigurablePermissionKey, ConfigurablePermissionKey>> = {
  approveOT: 'viewOTAdmin',
  manageShifts: 'viewShiftsAdmin',
  approveAdvance: 'viewAdvanceAdmin',
  approveLeave: 'viewAllLeave',
  editHRPrivate: 'viewHRPrivate',
  manageTechnicalIssues: 'viewAllTechnicalIssues',
};

type FullRolePermissionsMatrix = Record<
  ConfigurableSystemRole,
  Record<ConfigurablePermissionKey, boolean>
>;

function getConfigurablePermissionLabel(key: ConfigurablePermissionKey): string {
  if (key === 'editHRPrivate') {
    return 'แก้ข้อมูลลับ ทำเงินเดือน และจัดการพนักงาน';
  }
  return PERMISSION_RULES[key].menuName;
}

function buildFullMatrix(configRoles?: RolePermissionsMatrix | null): FullRolePermissionsMatrix {
  const result = {} as FullRolePermissionsMatrix;
  for (const role of CONFIGURABLE_SYSTEM_ROLES) {
    const roleMap = {} as Record<ConfigurablePermissionKey, boolean>;
    for (const key of CONFIGURABLE_PERMISSION_KEYS) {
      roleMap[key] = resolveRolePermissionValue(role, key, configRoles);
    }
    result[role] = roleMap;
  }
  return result;
}

function resolveEffectiveUserOverrides(
  permDoc?: UserPermissionDoc | null
): Partial<Record<ConfigurablePermissionKey, boolean>> {
  const merged: Partial<Record<ConfigurablePermissionKey, boolean>> = {
    ...(permDoc?.overrides || {}),
  };
  if (permDoc?.approveAdvance === true && merged.approveAdvance === undefined) {
    merged.approveAdvance = true;
  }
  return merged;
}

export function formatRoleLabel(role: string): string {
  if (role in SYSTEM_ROLE_LABELS) {
    return SYSTEM_ROLE_LABELS[role as SystemRole];
  }
  if (role === 'role_perms') return 'ตารางสิทธิ์ตามระดับ';
  if (role === 'user_perms') return 'ปรับสิทธิ์รายคน';
  if (role === 'advance_on') return 'เปิดอนุมัติแอดวานซ์';
  if (role === 'advance_off') return 'ปิดอนุมัติแอดวานซ์';
  if (role === 'pending_request') return 'คำขอสิทธิ์ใหม่';
  if (role === 'rejected') return 'ปฏิเสธคำขอ';
  if (role === 'revoked') return 'ถอนสิทธิ์';
  if (role === 'none') return 'ยังไม่มีสิทธิ์';
  return role || '-';
}

function getAuditBadgeStyle(role: string): string {
  if (role === 'role_perms') {
    return 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800';
  }
  if (role === 'user_perms') {
    return 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800';
  }
  if (role === 'advance_on') {
    return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
  }
  if (role === 'advance_off') {
    return 'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700';
  }
  return getRoleBadgeStyle(role);
}

/**
 * UI-only wrapper สำหรับตารางรายชื่อสิทธิ์เพื่อแสดงเงาจางที่ขอบขวาเมื่อเลื่อนแนวนอนได้
 */
function RoleTableScrollWrapper({ children }: { children: React.ReactNode }) {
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
      className="group/scroll relative border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden"
      data-can-scroll-left={scrollState.canScrollLeft ? 'true' : 'false'}
      data-can-scroll-right={scrollState.canScrollRight ? 'true' : 'false'}
    >
      <div ref={scrollRef} onScroll={updateScrollState} className="overflow-x-auto">
        {children}
      </div>
      {scrollState.canScrollRight && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-0 right-0 z-20 w-8 bg-gradient-to-l from-zinc-900/15 via-zinc-900/5 to-transparent dark:from-black/55 dark:via-black/20 dark:to-transparent md:hidden"
        />
      )}
    </div>
  );
}

export function RoleManagementPage() {
  const { user, registeredUsers, fetchRegisteredUsers } = useStore();
  const {
    loading: permissionsLoading,
    manageRoles: isSuperAdminAccess,
    liveRole,
    isHrAdminUnlocked,
    authEmail,
  } = usePermissions();

  const [isGoogleRoleManuallyLocked, setIsGoogleRoleManuallyLocked] = useState<boolean>(false);
  const lastRoleActivityRef = useRef<number>(Date.now());

  const isFirebaseSuperVerified =
    !permissionsLoading &&
    isSuperAdminAccess &&
    liveRole === 'super' &&
    (isHrAdminUnlocked || !isGoogleRoleManuallyLocked);

  const currentActorEmail = (auth.currentUser?.email || authEmail || '').trim().toLowerCase();
  const canEditCustomPermissions =
    isFirebaseSuperVerified && isHrAdminEmail(currentActorEmail);

  const googleLoginEmail =
    user?.authMethod === 'google' && user?.email ? user.email.trim().toLowerCase() : null;

  const [activeTab, setActiveTab] = useState<'manage' | 'audit' | 'guide'>('manage');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Inline HR Admin Unlock form state
  const [unlockEmail, setUnlockEmail] = useState<string>('');
  const [unlockPassword, setUnlockPassword] = useState<string>('');
  const [showUnlockPassword, setShowUnlockPassword] = useState<boolean>(false);
  const [unlockSubmitting, setUnlockSubmitting] = useState<boolean>(false);
  const [googleUnlockSubmitting, setGoogleUnlockSubmitting] = useState<boolean>(false);
  const [unlockErrorMsg, setUnlockErrorMsg] = useState<string | null>(null);

  const [userRolesMap, setUserRolesMap] = useState<Record<string, UserRoleDoc>>({});
  const [userPermissionsMap, setUserPermissionsMap] = useState<Record<string, UserPermissionDoc>>({});
  const [rolePermissionsConfig, setRolePermissionsConfig] =
    useState<RolePermissionsConfigDoc | null>(null);
  const [employeeLinksMap, setEmployeeLinksMap] = useState<Record<string, string>>({});
  const [hrProfilesMap, setHrProfilesMap] = useState<Record<string, HRProfile>>({});
  const [pendingRequests, setPendingRequests] = useState<AccessRequestDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<RoleAuditDoc[]>([]);

  // Draft role selections per email in the main table
  const [draftRoles, setDraftRoles] = useState<Record<string, SystemRole>>({});
  // Draft approval settings per email in the pending requests box (3 modes)
  const [requestModes, setRequestModes] = useState<Record<string, AccessRequestApproveMode>>({});
  const [requestDisplayNames, setRequestDisplayNames] = useState<Record<string, string>>({});
  const [requestTargetEmployeeIds, setRequestTargetEmployeeIds] = useState<Record<string, string>>({});
  const [requestRoles, setRequestRoles] = useState<Record<string, SystemRole>>({});
  // Saving indicator per email
  const [savingEmail, setSavingEmail] = useState<string | null>(null);
  const [editingOverridesRow, setEditingOverridesRow] = useState<UnifiedRoleRow | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Login index repair & duplicate conflict resolution state (super admin only)
  const [repairingIndex, setRepairingIndex] = useState<boolean>(false);
  const [repairResult, setRepairResult] = useState<RepairLoginIndexResult | null>(null);
  const [selectedKeepByEmail, setSelectedKeepByEmail] = useState<Record<string, string>>({});
  const [resolvingDupEmail, setResolvingDupEmail] = useState<string | null>(null);

  // Legacy PIN fields purge state (super admin only)
  const [showPurgePinConfirm, setShowPurgePinConfirm] = useState<boolean>(false);
  const [purgingLegacyPins, setPurgingLegacyPins] = useState<boolean>(false);
  const [purgePinResult, setPurgePinResult] = useState<PurgeLegacyPinResult | null>(null);

  const loadAllData = useCallback(async () => {
    if (!isFirebaseSuperVerified) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const [
        rolesRes,
        permissionsRes,
        roleConfigRes,
        pendingRes,
        auditRes,
        hrDocRes,
        linksRes,
      ] = await Promise.all([
        fetchAllUserRoles(),
        fetchAllUserPermissions().catch(() => ({} as Record<string, UserPermissionDoc>)),
        fetchRolePermissionsConfig().catch(() => null),
        fetchPendingAccessRequests(),
        fetchRoleAuditLogs(),
        fetchHRProfiles().catch(() => ({ profiles: {} })),
        fetchAllEmployeeLoginLinks().catch(() => ({} as Record<string, string>)),
      ]);

      setUserRolesMap(rolesRes);
      setUserPermissionsMap(permissionsRes);
      setRolePermissionsConfig(roleConfigRes);
      setPendingRequests(pendingRes);
      setAuditLogs(auditRes);
      setHrProfilesMap(hrDocRes.profiles || {});
      setEmployeeLinksMap(linksRes);

      // Initialize draft state for pending requests
      setRequestModes((prev) => {
        const next = { ...prev };
        pendingRes.forEach((req) => {
          if (!next[req.email]) next[req.email] = 'new_employee';
        });
        return next;
      });
      setRequestDisplayNames((prev) => {
        const next = { ...prev };
        pendingRes.forEach((req) => {
          if (next[req.email] === undefined) {
            next[req.email] = (req.displayName || req.email.split('@')[0]).trim();
          }
        });
        return next;
      });
      setRequestRoles((prev) => {
        const next: Record<string, SystemRole> = { ...prev };
        pendingRes.forEach((req) => {
          if (!next[req.email]) {
            next[req.email] = 'employee';
          }
        });
        return next;
      });
    } catch (err: any) {
      console.error('Error loading role management data:', err);
      setErrorMsg(err?.message || 'ไม่สามารถโหลดข้อมูลการจัดการสิทธิ์ได้');
    } finally {
      setLoading(false);
    }
  }, [isFirebaseSuperVerified]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const handleLockAdminSession = useCallback(async (isAutoTimeout = false) => {
    await lockHrAdminEmailSession();
    setIsGoogleRoleManuallyLocked(true);
    setUserRolesMap({});
    setUserPermissionsMap({});
    setRolePermissionsConfig(null);
    setEditingOverridesRow(null);
    setPendingRequests([]);
    setAuditLogs([]);
    setEmployeeLinksMap({});
    if (isAutoTimeout) {
      setUnlockErrorMsg('ล็อกหน้าจัดการสิทธิ์อัตโนมัติเนื่องจากไม่มีการใช้งานเกิน 1 ชั่วโมง');
    }
  }, []);

  // Auto-lock after 1 hour of inactivity when Role Management is unlocked
  useEffect(() => {
    if (!isFirebaseSuperVerified) return;

    lastRoleActivityRef.current = Date.now();
    const updateActivity = () => {
      lastRoleActivityRef.current = Date.now();
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'click'];
    events.forEach((ev) => window.addEventListener(ev, updateActivity, { passive: true }));

    const timer = window.setInterval(() => {
      if (Date.now() - lastRoleActivityRef.current >= HR_PRIVATE_IDLE_TIMEOUT_MS) {
        handleLockAdminSession(true);
      }
    }, 15000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, updateActivity));
      window.clearInterval(timer);
    };
  }, [isFirebaseSuperVerified, handleLockAdminSession]);

  const handleUnlockWithGoogle = async () => {
    if (!googleLoginEmail) return;
    setGoogleUnlockSubmitting(true);
    setUnlockErrorMsg(null);
    try {
      await reverifyGoogleSessionForUnlock(googleLoginEmail);
      setIsGoogleRoleManuallyLocked(false);
      lastRoleActivityRef.current = Date.now();
    } catch (err: any) {
      const msg = err?.message || 'ไม่สามารถยืนยันตัวตนด้วย Google ได้';
      if (msg !== 'ยกเลิกการยืนยันตัวตนด้วย Google') {
        setUnlockErrorMsg(msg);
      }
    } finally {
      setGoogleUnlockSubmitting(false);
    }
  };

  const handleUnlockAdminSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockEmail.trim() || !unlockPassword) {
      setUnlockErrorMsg('กรุณากรอกอีเมลและรหัสผ่านให้ครบถ้วน');
      return;
    }
    setUnlockSubmitting(true);
    setUnlockErrorMsg(null);
    try {
      await signInHrAdminEmail(unlockEmail.trim(), unlockPassword);
      setIsGoogleRoleManuallyLocked(false);
      lastRoleActivityRef.current = Date.now();
      setUnlockPassword('');
      setUnlockEmail('');
    } catch (err: any) {
      console.error('Role Management Admin verification failed:', err);
      setUnlockPassword('');
      const code = err?.code || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setUnlockErrorMsg('อีเมลหรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
      } else if (code === 'auth/too-many-requests') {
        setUnlockErrorMsg('มีการลองผิดหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่');
      } else {
        setUnlockErrorMsg('ไม่สามารถยืนยันตัวตนได้ กรุณาตรวจสอบอีเมลและรหัสผ่าน');
      }
    } finally {
      setUnlockSubmitting(false);
    }
  };

  // Build unified rows: linked employees + user_roles documents
  const unifiedRows = useMemo<UnifiedRoleRow[]>(() => {
    const map = new Map<string, UnifiedRoleRow>();

    // 1. Add all employees who have linked their Gmail
    for (const [employeeId, rawEmail] of Object.entries(employeeLinksMap)) {
      const email = (rawEmail || '').trim().toLowerCase();
      if (!email) continue;
      const hrProf = hrProfilesMap[employeeId];
      const regUser = registeredUsers.find((u) => u.uid === employeeId);
      const displayName =
        (hrProf?.fullName || '').trim() ||
        (regUser?.name || '').trim() ||
        employeeId;
      const nickname = (hrProf?.nickname || '').trim();
      const fullLabel = nickname ? `${displayName} (${nickname})` : displayName;
      const roleDoc = userRolesMap[email];

      map.set(email, {
        email,
        displayName: fullLabel,
        position: hrProf?.position || '',
        employeeId,
        isLinkedEmployee: true,
        hasUserRoleDoc: Boolean(roleDoc),
        currentRole: roleDoc ? roleDoc.role : 'employee',
        updatedAt: roleDoc?.updatedAt || 0,
        updatedBy: roleDoc?.updatedBy || '',
      });
    }

    // 2. Add or merge all documents in user_roles
    for (const [rawEmail, roleDoc] of Object.entries(userRolesMap)) {
      const email = rawEmail.trim().toLowerCase();
      if (!email) continue;
      const existing = map.get(email);
      if (existing) {
        map.set(email, {
          ...existing,
          hasUserRoleDoc: true,
          currentRole: roleDoc.role,
          updatedAt: roleDoc.updatedAt,
          updatedBy: roleDoc.updatedBy,
        });
      } else {
        const empId = roleDoc.employeeId;
        const hrProf = empId ? hrProfilesMap[empId] : undefined;
        const regUser = empId ? registeredUsers.find((u) => u.uid === empId) : undefined;
        const displayName =
          (roleDoc.displayName || '').trim() ||
          (hrProf?.fullName || '').trim() ||
          (regUser?.name || '').trim() ||
          email.split('@')[0];

        map.set(email, {
          email,
          displayName,
          position: hrProf?.position || '',
          employeeId: empId,
          isLinkedEmployee: Boolean(empId && employeeLinksMap[empId]?.toLowerCase() === email),
          hasUserRoleDoc: true,
          currentRole: roleDoc.role,
          updatedAt: roleDoc.updatedAt,
          updatedBy: roleDoc.updatedBy,
        });
      }
    }

    const rows = Array.from(map.values());
    rows.sort((a, b) => {
      // Sort super admins first, then by displayName
      if (a.currentRole === 'super' && b.currentRole !== 'super') return -1;
      if (a.currentRole !== 'super' && b.currentRole === 'super') return 1;
      return a.displayName.localeCompare(b.displayName, 'th');
    });
    return rows;
  }, [employeeLinksMap, hrProfilesMap, registeredUsers, userRolesMap]);

  // Synchronize draftRoles whenever unifiedRows updates
  useEffect(() => {
    const next: Record<string, SystemRole> = {};
    unifiedRows.forEach((r) => {
      next[r.email] = r.currentRole;
    });
    setDraftRoles(next);
  }, [unifiedRows]);

  const totalSuperAdmins = useMemo(() => {
    return countTotalSuperAdmins(userRolesMap);
  }, [userRolesMap]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return unifiedRows;
    return unifiedRows.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        maskEmailForDisplay(r.email).toLowerCase().includes(q) ||
        SYSTEM_ROLE_LABELS[r.currentRole].toLowerCase().includes(q) ||
        (r.position || '').toLowerCase().includes(q)
    );
  }, [searchQuery, unifiedRows]);

  const handleSaveRole = async (row: UnifiedRoleRow) => {
    const selectedRole = draftRoles[row.email] || row.currentRole;
    setErrorMsg('');
    setSuccessMsg('');

    const currentActorEmail = (auth.currentUser?.email || authEmail || '').trim().toLowerCase();
    if (currentActorEmail && row.email === currentActorEmail) {
      setErrorMsg('ห้ามแก้สิทธิ์ของตัวเอง');
      return;
    }
    if (isHrAdminEmail(row.email)) {
      setErrorMsg('ห้ามแก้ไขหรือลบสิทธิ์ของอีเมลแอดมินหลัก');
      return;
    }
    if (row.currentRole === 'super' && selectedRole !== 'super' && totalSuperAdmins <= 2) {
      setErrorMsg('ห้ามเปลี่ยนหรือลบจนเหลือแอดมินสูงสุดน้อยกว่า 2 คน');
      return;
    }

    setSavingEmail(row.email);
    try {
      await saveUserRoleWithAudit({
        targetEmail: row.email,
        newRole: selectedRole,
        displayName: row.displayName,
        employeeId: row.employeeId,
        actorEmail: currentActorEmail || 'super_admin',
      });
      setSuccessMsg(
        `บันทึกสิทธิ์ "${SYSTEM_ROLE_LABELS[selectedRole]}" ให้ ${row.displayName} (${maskEmailForDisplay(row.email)}) เรียบร้อยแล้ว`
      );
      await loadAllData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการบันทึกสิทธิ์');
    } finally {
      setSavingEmail(null);
    }
  };

  const handleRevokeRole = async (row: UnifiedRoleRow) => {
    setErrorMsg('');
    setSuccessMsg('');

    const currentActorEmail = (auth.currentUser?.email || authEmail || '').trim().toLowerCase();
    if (currentActorEmail && row.email === currentActorEmail) {
      setErrorMsg('ห้ามแก้สิทธิ์ของตัวเอง');
      return;
    }
    if (isHrAdminEmail(row.email)) {
      setErrorMsg('ห้ามลบอีเมลแอดมินหลัก');
      return;
    }
    if (row.currentRole === 'super' && totalSuperAdmins <= 2) {
      setErrorMsg('ห้ามเปลี่ยนหรือลบจนเหลือแอดมินสูงสุดน้อยกว่า 2 คน');
      return;
    }

    setSavingEmail(row.email);
    try {
      await revokeUserRoleWithAudit({
        targetEmail: row.email,
        actorEmail: currentActorEmail || 'super_admin',
      });
      setSuccessMsg(
        `ถอนสิทธิ์พิเศษของ ${row.displayName} (${maskEmailForDisplay(row.email)}) เรียบร้อยแล้ว`
      );
      await loadAllData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการถอนสิทธิ์');
    } finally {
      setSavingEmail(null);
    }
  };

  const savedRoleMatrix = useMemo(
    () => buildFullMatrix(rolePermissionsConfig?.roles),
    [rolePermissionsConfig]
  );

  // รายชื่อพนักงานเดิมที่ยังไม่ได้ผูก Gmail (สำหรับตัวเลือก ข. ผูกกับพนักงานเดิม)
  const unlinkedEmployees = useMemo(() => {
    const todayYMD = getLocalTodayYMD();
    return (registeredUsers || [])
      .filter((u) => {
        if (u.accountStatus === 'rejected') return false;
        if (hrProfilesMap[u.uid]?.notEmployee) return false;
        if (isResignedBefore(hrProfilesMap[u.uid], todayYMD)) return false;
        const hasLinkedGmail = Boolean(
          employeeLinksMap[u.uid] && employeeLinksMap[u.uid].trim()
        );
        return !hasLinkedGmail;
      })
      .map((u) => {
        const hrProf = hrProfilesMap[u.uid];
        const fullName = (hrProf?.fullName || '').trim();
        const nickname = (hrProf?.nickname || '').trim();
        const baseName = fullName || u.name || u.username || u.uid;
        const label = nickname ? `${baseName} (${nickname}) - ${u.username || u.uid}` : `${baseName} (${u.username || u.uid})`;
        return {
          uid: u.uid,
          name: fullName || u.name || u.uid,
          label,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label, 'th'));
  }, [registeredUsers, hrProfilesMap, employeeLinksMap]);

  // ความพร้อมก่อนปิด PIN: พนักงานที่อนุมัติแล้วแต่ยังไม่ได้ผูก Gmail (ยกเว้นบัญชีหลัก Game และบัญชีสิทธิ์อย่างเดียว / ไม่ใช่พนักงาน / ลาออกแล้ว)
  const pinReadinessUnlinkedEmployees = useMemo(() => {
    const todayYMD = getLocalTodayYMD();
    return (registeredUsers || [])
      .filter((u) => {
        if (u.accountStatus === 'pending' || u.accountStatus === 'rejected') return false;
        if (u.uid === PRIMARY_ADMIN_USER_ID) return false;
        if ((u.username || '').trim().toLowerCase() === 'gametpl') return false;
        if (u.isRoleOnlyUser) return false;
        if (hrProfilesMap[u.uid]?.notEmployee) return false;
        if (isResignedBefore(hrProfilesMap[u.uid], todayYMD)) return false;
        const hasLinkedGmail = Boolean(
          employeeLinksMap[u.uid] && employeeLinksMap[u.uid].trim()
        );
        return !hasLinkedGmail;
      })
      .map((u) => {
        const hrProf = hrProfilesMap[u.uid];
        const fullName = (hrProf?.fullName || '').trim();
        const nickname = (hrProf?.nickname || '').trim();
        const displayName = fullName || u.name || u.username || u.uid;
        return {
          uid: u.uid,
          username: u.username || '',
          displayName,
          nickname,
          position: (hrProf?.position || '').trim(),
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'th'));
  }, [registeredUsers, hrProfilesMap, employeeLinksMap]);

  const formatEmployeeDisplay = useCallback(
    (empId: string) => {
      const hrProf = hrProfilesMap[empId];
      const regUser = registeredUsers.find((u) => u.uid === empId);
      const baseName = (hrProf?.fullName || '').trim() || (regUser?.name || '').trim() || empId;
      const nickname = (hrProf?.nickname || '').trim();
      const username = regUser?.username ? `@${regUser.username}` : empId;
      return nickname ? `${baseName} (${nickname}) · ${username}` : `${baseName} · ${username}`;
    },
    [hrProfilesMap, registeredUsers]
  );

  const handlePurgeLegacyPins = async () => {
    if (!isFirebaseSuperVerified || !isSuperAdminAccess) {
      setErrorMsg('เฉพาะแอดมินสูงสุดเท่านั้นที่สามารถล้างข้อมูล PIN เก่าได้');
      return;
    }
    setPurgingLegacyPins(true);
    setShowPurgePinConfirm(false);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const result = await purgeLegacyPinFieldsFromUsers();
      setPurgePinResult(result);
      setSuccessMsg(
        `ล้างข้อมูล PIN เก่าเสร็จสิ้น: ตรวจสอบ ${result.totalUsersScanned} บัญชี, อัปเดต ${result.updatedUsersCount} บัญชี, ลบฟิลด์ทั้งหมด ${result.totalFieldsRemoved} รายการ`
      );
      await fetchRegisteredUsers(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการล้างข้อมูล PIN เก่า');
    } finally {
      setPurgingLegacyPins(false);
    }
  };

  const handleRepairLoginIndex = async () => {
    if (!isFirebaseSuperVerified) {
      setErrorMsg('กรุณายืนยันตัวตนแอดมินสูงสุดก่อนซ่อมสมุดจับคู่');
      return;
    }
    setRepairingIndex(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const currentActorEmail = (auth.currentUser?.email || authEmail || '').trim().toLowerCase();
      const result = await repairLoginIndexFromEmployeeLogins(currentActorEmail || 'super_admin');
      setRepairResult(result);
      const nextKeep: Record<string, string> = {};
      result.duplicates.forEach((dup) => {
        if (dup.employeeIds.length > 0) {
          nextKeep[dup.email] = dup.employeeIds[0];
        }
      });
      setSelectedKeepByEmail(nextKeep);
      setSuccessMsg(
        `ซ่อมสมุดจับคู่เสร็จสิ้น: เขียนใหม่ ${result.createdCount} รายการ, ข้าม ${result.skippedCount} รายการ, ซ้ำ ${result.duplicateCount} รายการ`
      );
      await loadAllData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการซ่อมสมุดจับคู่');
    } finally {
      setRepairingIndex(false);
    }
  };

  const handleResolveDuplicateEmail = async (dupEmail: string, employeeIds: string[]) => {
    if (!isFirebaseSuperVerified) {
      setErrorMsg('กรุณายืนยันตัวตนแอดมินสูงสุดก่อนดำเนินการ');
      return;
    }
    const keepEmployeeId = selectedKeepByEmail[dupEmail] || employeeIds[0];
    if (!keepEmployeeId) return;

    setResolvingDupEmail(dupEmail);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const currentActorEmail = (auth.currentUser?.email || authEmail || '').trim().toLowerCase();
      const unlinkEmployeeIds = employeeIds.filter((id) => id !== keepEmployeeId);
      await resolveDuplicateLoginIndexEmail({
        email: dupEmail,
        keepEmployeeId,
        unlinkEmployeeIds,
        actorEmail: currentActorEmail || 'super_admin',
      });

      setRepairResult((prev) => {
        if (!prev) return null;
        const remaining = prev.duplicates.filter((d) => d.email !== dupEmail);
        return {
          ...prev,
          createdCount: prev.createdCount + 1,
          duplicateCount: remaining.length,
          duplicates: remaining,
        };
      });
      setSuccessMsg(
        `แก้ไขรายการซ้ำ ${maskEmailForDisplay(dupEmail)} เรียบร้อยแล้ว (ผูกกับ ${formatEmployeeDisplay(
          keepEmployeeId
        )} และยกเลิกผูกอีก ${unlinkEmployeeIds.length} รายการ)`
      );
      await loadAllData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการแก้ไขรายการซ้ำ');
    } finally {
      setResolvingDupEmail(null);
    }
  };

  const handleApproveRequest = async (req: AccessRequestDoc) => {
    if (!isFirebaseSuperVerified) {
      setErrorMsg('กรุณายืนยันตัวตนแอดมินสูงสุดก่อนดำเนินการ');
      return;
    }

    const mode: AccessRequestApproveMode = requestModes[req.email] || 'new_employee';
    const rawRole = requestRoles[req.email];
    const selectedRole: SystemRole =
      mode === 'new_employee'
        ? rawRole === 'supervisor'
          ? 'supervisor'
          : 'employee'
        : mode === 'existing_employee'
        ? rawRole || 'employee'
        : rawRole && rawRole !== 'employee'
        ? rawRole
        : 'hr';

    const customName = (
      requestDisplayNames[req.email] ??
      req.displayName ??
      req.email.split('@')[0]
    ).trim();
    const selectedEmpId = (requestTargetEmployeeIds[req.email] || '').trim();

    if (mode === 'new_employee' && !customName) {
      setErrorMsg('กรุณากรอกชื่อที่แสดงสำหรับพนักงานใหม่');
      return;
    }
    if (mode === 'existing_employee' && !selectedEmpId) {
      setErrorMsg('กรุณาเลือกพนักงานเดิมที่ต้องการผูก Gmail');
      return;
    }

    const matchedEmp =
      mode === 'existing_employee'
        ? unlinkedEmployees.find((e) => e.uid === selectedEmpId)
        : undefined;
    const finalDisplayName =
      mode === 'existing_employee'
        ? matchedEmp?.name || req.displayName || req.email.split('@')[0]
        : customName;

    setErrorMsg('');
    setSuccessMsg('');
    setSavingEmail(req.email);
    try {
      const currentActorEmail = (auth.currentUser?.email || authEmail || '').trim().toLowerCase();
      const res = await approveAccessRequestBatch({
        mode,
        email: req.email,
        role: selectedRole,
        displayName: finalDisplayName,
        employeeId: mode === 'existing_employee' ? selectedEmpId : undefined,
        actorEmail: currentActorEmail || 'super_admin',
      });

      if (mode === 'new_employee') {
        setSuccessMsg(
          `สร้างบัญชีพนักงานใหม่ "${finalDisplayName}" (รหัส: ${res.employeeId || '-'}) ผูกกับ ${maskEmailForDisplay(
            req.email
          )} ด้วยสิทธิ์ "${SYSTEM_ROLE_LABELS[selectedRole]}" เรียบร้อยแล้ว`
        );
      } else if (mode === 'existing_employee') {
        setSuccessMsg(
          `ผูก ${maskEmailForDisplay(req.email)} กับพนักงานเดิม "${finalDisplayName}" (${selectedEmpId}) ด้วยสิทธิ์ "${SYSTEM_ROLE_LABELS[selectedRole]}" เรียบร้อยแล้ว`
        );
      } else {
        setSuccessMsg(
          `อนุมัติสิทธิ์อย่างเดียว "${SYSTEM_ROLE_LABELS[selectedRole]}" ให้ ${finalDisplayName} (${maskEmailForDisplay(
            req.email
          )}) เรียบร้อยแล้ว`
        );
      }
      await loadAllData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการอนุมัติคำขอ');
    } finally {
      setSavingEmail(null);
    }
  };

  const handleRejectRequest = async (req: AccessRequestDoc) => {
    setErrorMsg('');
    setSuccessMsg('');
    setSavingEmail(req.email);
    try {
      const currentActorEmail = (auth.currentUser?.email || authEmail || '').trim().toLowerCase();
      await rejectAccessRequest({
        email: req.email,
        actorEmail: currentActorEmail || 'super_admin',
      });
      setSuccessMsg(
        `ปฏิเสธคำขอสิทธิ์ของ ${req.displayName} (${maskEmailForDisplay(req.email)}) เรียบร้อยแล้ว`
      );
      await loadAllData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการปฏิเสธคำขอ');
    } finally {
      setSavingEmail(null);
    }
  };

  if (permissionsLoading) {
    return (
      <div className="py-16 flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-purple-600" />
      </div>
    );
  }

  if (!isSuperAdminAccess) {
    return (
      <div className="max-w-3xl mx-auto my-12 p-8 bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm text-center">
        <div className="w-14 h-14 rounded-2xl bg-purple-100 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mb-2">
          เฉพาะแอดมินสูงสุดเท่านั้น
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          หน้านี้เปิดให้เฉพาะแอดมิน HR ที่ปลดล็อกยืนยันตัวตนแล้ว หรือผู้ใช้ที่มีสิทธิ์ &ldquo;แอดมินสูงสุด (super)&rdquo; ที่ล็อกอินด้วย Google เท่านั้น
        </p>
      </div>
    );
  }

  if (!isFirebaseSuperVerified) {
    return (
      <div className="max-w-md mx-auto my-10 p-6 bg-white dark:bg-zinc-900 rounded-2xl border border-amber-300 dark:border-amber-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3 pb-3 border-b border-zinc-100 dark:border-zinc-800">
          <div className="w-11 h-11 rounded-xl bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              ยืนยันตัวตนแอดมินเพื่อจัดการสิทธิ์
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {googleLoginEmail
                ? 'กดยืนยันตัวตนด้วยบัญชี Google ที่ล็อกอินอยู่ หรือใช้อีเมลแอดมิน HR'
                : 'เข้าสู่ระบบด้วยอีเมลแอดมินที่ได้รับสิทธิ์ (ไม่จำรหัสผ่านในเครื่อง)'}
            </p>
          </div>
        </div>

        {googleLoginEmail && (
          <div className="space-y-2.5 pb-3 border-b border-zinc-100 dark:border-zinc-800">
            <button
              type="button"
              onClick={handleUnlockWithGoogle}
              disabled={googleUnlockSubmitting || unlockSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              <span className="w-5 h-5 rounded-md bg-white flex items-center justify-center shrink-0">
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
              </span>
              <span>
                {googleUnlockSubmitting
                  ? 'กำลังยืนยันด้วย Google...'
                  : `ยืนยันด้วย Google (${maskEmailForDisplay(googleLoginEmail)})`}
              </span>
            </button>
            <p className="text-[11px] text-zinc-400 text-center">
              หรือใช้ช่องกรอกอีเมลแอดมิน + รหัสผ่านด้านล่าง (ทางสำรองสำหรับคนที่เข้าด้วย PIN)
            </p>
          </div>
        )}

        <form onSubmit={handleUnlockAdminSession} className="space-y-3.5 text-xs" autoComplete="off">
          <div>
            <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
              อีเมลแอดมิน HR
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={unlockEmail}
                onChange={(e) => setUnlockEmail(e.target.value)}
                placeholder="admin@example.com"
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
              รหัสผ่าน
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showUnlockPassword ? 'text' : 'password'}
                required
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                placeholder="กรอกรหัสผ่านอีเมลแอดมิน"
                className="w-full pl-9 pr-9 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
              <button
                type="button"
                onClick={() => setShowUnlockPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 p-1"
                tabIndex={-1}
              >
                {showUnlockPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {unlockErrorMsg && (
            <div className="flex items-center gap-2 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{unlockErrorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={unlockSubmitting || googleUnlockSubmitting}
            className="w-full py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            <KeyRound className="w-4 h-4" />
            <span>{unlockSubmitting ? 'กำลังตรวจสอบ...' : 'ยืนยันตัวตนด้วยอีเมลแอดมิน'}</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      {/* Header Card */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-purple-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-bold text-zinc-900 dark:text-zinc-100">
                  จัดการสิทธิ์ผู้ใช้งาน (Role Management)
                </h1>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-semibold border bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  แอดมินสูงสุดทั้งหมด: {totalSuperAdmins} คน (รวมแอดมินหลัก 1 คน)
                </span>
              </div>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
                กำหนดสิทธิ์ให้กับพนักงานที่ผูก Gmail และอนุมัติคำขอสิทธิ์เข้าใช้งานใหม่ (ระบบบังคับมีแอดมินสูงสุดอย่างน้อย 2 คนเสมอ และห้ามแก้สิทธิ์ของตัวเอง)
              </p>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-2 self-start md:self-center">
            <button
              type="button"
              onClick={handleRepairLoginIndex}
              disabled={repairingIndex || loading || purgingLegacyPins}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Wrench className={`w-3.5 h-3.5 ${repairingIndex ? 'animate-spin' : ''}`} />
              {repairingIndex ? 'กำลังซ่อมสมุดจับคู่...' : 'ซ่อมสมุดจับคู่'}
            </button>
            {isSuperAdminAccess && (
              <button
                type="button"
                onClick={() => setShowPurgePinConfirm((prev) => !prev)}
                disabled={purgingLegacyPins || loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {purgingLegacyPins ? 'กำลังล้างข้อมูล PIN เก่า...' : 'ล้างข้อมูล PIN เก่า'}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleLockAdminSession(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              ล็อกสิทธิ์แอดมิน
            </button>
            <button
              type="button"
              onClick={loadAllData}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              รีเฟรชข้อมูล
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center flex-wrap gap-2 mt-6 pt-4 border-t border-zinc-100 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setActiveTab('manage')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
              activeTab === 'manage'
                ? 'bg-purple-600 text-white shadow-sm'
                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>จัดการสิทธิ์ & คำขอใหม่</span>
            {pendingRequests.length > 0 && (
              <span
                className={`px-1.5 py-0.2 rounded-md text-xs font-bold ${
                  activeTab === 'manage'
                    ? 'bg-white text-purple-700'
                    : 'bg-rose-500 text-white'
                }`}
              >
                {pendingRequests.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
              activeTab === 'audit'
                ? 'bg-purple-600 text-white shadow-sm'
                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
            }`}
          >
            <History className="w-4 h-4" />
            <span>ประวัติการเปลี่ยนสิทธิ์</span>
            <span className="text-xs opacity-75">({auditLogs.length})</span>
          </button>

          {isSuperAdminAccess && (
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                activeTab === 'guide'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>กำหนดสิทธิ์</span>
            </button>
          )}
        </div>
      </div>

      {/* Status Alerts */}
      {errorMsg && (
        <div className="flex items-center gap-2.5 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm font-medium">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2.5 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-sm font-medium">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Confirmation Box for Purging Legacy PIN Fields (Super Admin Only) */}
      {isSuperAdminAccess && showPurgePinConfirm && (
        <div className="bg-rose-50/90 dark:bg-rose-950/30 rounded-2xl border border-rose-300 dark:border-rose-800 p-5 shadow-sm space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="text-sm font-bold text-rose-900 dark:text-rose-200">
                ยืนยันการล้างข้อมูล PIN เก่าออกจาก users ทุกคน
              </h3>
              <p className="text-xs text-rose-800/90 dark:text-rose-300 leading-relaxed">
                ระบบจะลบฟิลด์ต่อไปนี้ออกจากเอกสารในคอลเลกชัน <code className="font-mono font-bold">users</code> ทุกคนด้วย{' '}
                <code className="font-mono font-bold">writeBatch</code>:{' '}
                <span className="font-mono">{LEGACY_PIN_FIELDS.join(', ')}</span>
              </p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowPurgePinConfirm(false)}
              disabled={purgingLegacyPins}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handlePurgeLegacyPins}
              disabled={purgingLegacyPins}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{purgingLegacyPins ? 'กำลังล้างข้อมูล...' : 'ยืนยันล้างข้อมูล PIN เก่า'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Summary Box for Legacy PIN Purge Result */}
      {purgePinResult && (
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-emerald-200 dark:border-emerald-900/70 p-5 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  สรุปผลการล้างข้อมูล PIN เก่า (users)
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  ลบฟิลด์ PIN/รหัสผ่านเก่าออกจากฐานข้อมูลด้วย writeBatch เรียบร้อยแล้ว
                </p>
              </div>
            </div>
            <div className="flex items-center flex-wrap gap-2 text-xs font-semibold">
              <span className="px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700">
                ตรวจสอบ {purgePinResult.totalUsersScanned} บัญชี
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                อัปเดต {purgePinResult.updatedUsersCount} บัญชี
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                ลบฟิลด์รวม {purgePinResult.totalFieldsRemoved} รายการ
              </span>
            </div>
          </div>

          {Object.keys(purgePinResult.removedFieldCounts).length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800">
              {Object.entries(purgePinResult.removedFieldCounts).map(([field, count]) => (
                <span
                  key={field}
                  className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700"
                >
                  {field}: {count}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Repair Login Index Summary & Duplicate Conflict Resolution */}
      {repairResult && (
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <Wrench className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  สรุปผลการซ่อมสมุดจับคู่ (login_index)
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  เทียบข้อมูลจาก employee_logins ทั้งหมด (ข้ามอีเมลแอดมินหลัก)
                </p>
              </div>
            </div>
            <div className="flex items-center flex-wrap gap-2 text-xs font-semibold">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                เขียนใหม่ {repairResult.createdCount} รายการ
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700">
                ข้าม {repairResult.skippedCount} รายการ
              </span>
              <span
                className={`px-2.5 py-1 rounded-lg border ${
                  repairResult.duplicateCount > 0
                    ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                    : 'bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700'
                }`}
              >
                ซ้ำ {repairResult.duplicateCount} รายการ
              </span>
            </div>
          </div>

          {repairResult.duplicates.length > 0 && (
            <div className="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  พบอีเมลที่ผูกซ้ำกับพนักงานหลายคน (ระบบไม่เขียนทับอัตโนมัติ กรุณาเลือกเจ้าของที่ถูกต้อง)
                </span>
              </div>
              {repairResult.duplicates.map((dup) => {
                const chosenId = selectedKeepByEmail[dup.email] || dup.employeeIds[0] || '';
                const isResolving = resolvingDupEmail === dup.email;
                return (
                  <div
                    key={dup.email}
                    className="p-4 rounded-xl bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/60 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Mail className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                        <span className="font-mono text-sm font-bold text-zinc-900 dark:text-zinc-100">
                          {dup.email}
                        </span>
                        <span className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                          ({dup.employeeIds.length} พนักงาน)
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isResolving || !chosenId}
                        onClick={() => handleResolveDuplicateEmail(dup.email, dup.employeeIds)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {isResolving ? 'กำลังบันทึก...' : 'ยืนยันเจ้าของที่เลือก & ยกเลิกคนอื่น'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {dup.employeeIds.map((empId) => (
                        <label
                          key={empId}
                          className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            chosenId === empId
                              ? 'bg-white dark:bg-zinc-900 border-rose-400 dark:border-rose-600 ring-1 ring-rose-400/40'
                              : 'bg-white/60 dark:bg-zinc-900/50 border-zinc-200 dark:border-zinc-800 hover:bg-white dark:hover:bg-zinc-900'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`dup_${dup.email}`}
                            value={empId}
                            checked={chosenId === empId}
                            onChange={() =>
                              setSelectedKeepByEmail((prev) => ({
                                ...prev,
                                [dup.email]: empId,
                              }))
                            }
                            className="accent-rose-600"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              {formatEmployeeDisplay(empId)}
                            </div>
                            <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                              UID: {empId}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'manage' ? (
        <div className="space-y-6">
          {/* Box: ความพร้อมก่อนปิด PIN (Super Admin Only) */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    pinReadinessUnlinkedEmployees.length === 0
                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                      ความพร้อมก่อนปิด PIN
                    </h2>
                    {pinReadinessUnlinkedEmployees.length === 0 ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        พร้อมปิด PIN
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-md text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                        ยังไม่ผูก Gmail {pinReadinessUnlinkedEmployees.length} คน
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    ตรวจสอบพนักงานที่อนุมัติแล้วแต่ยังไม่ได้ผูก Gmail (ยกเว้นบัญชีหลัก Game ที่ใช้ Google แอดมินหลัก)
                  </p>
                </div>
              </div>
            </div>

            {pinReadinessUnlinkedEmployees.length === 0 ? (
              <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="text-sm font-semibold">
                  พร้อมปิด PIN — พนักงานที่อนุมัติแล้วทุกคนผูก Gmail ครบถ้วนแล้ว
                </div>
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                {pinReadinessUnlinkedEmployees.map((emp) => (
                  <div
                    key={emp.uid}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 bg-zinc-50/50 dark:bg-zinc-900/40 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {emp.displayName}
                          {emp.nickname ? ` (${emp.nickname})` : ''}
                        </span>
                        {emp.position && (
                          <span className="text-xs text-zinc-500 dark:text-zinc-400">
                            · {emp.position}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                        {emp.username ? `@${emp.username} · ` : ''}
                        {emp.uid}
                      </div>
                    </div>
                    <Link
                      to="/hr"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white transition-colors shrink-0 self-start sm:self-center"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>ไปผูก Gmail</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Box: คำขอสิทธิ์ใหม่ (access_requests status == 'pending') */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 shadow-sm">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                      คำขอสิทธิ์ใหม่
                    </h2>
                    <span
                      className={`px-2 py-0.5 rounded-md text-xs font-bold ${
                        pendingRequests.length > 0
                          ? 'bg-rose-500 text-white'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      {pendingRequests.length} รายการ
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    ผู้ใช้ที่ล็อกอินด้วย Google แต่ยังไม่ได้ผูกกับพนักงานและยังไม่มีสิทธิ์ในระบบ
                  </p>
                </div>
              </div>
            </div>

            {pendingRequests.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl text-sm text-zinc-500 dark:text-zinc-400">
                ไม่มีคำขอสิทธิ์ใหม่ที่รออนุมัติ
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                {pendingRequests.map((req) => {
                  const isSelf = Boolean(authEmail && req.email === authEmail);
                  const isBusy = savingEmail === req.email;
                  const mode: AccessRequestApproveMode = requestModes[req.email] || 'new_employee';
                  const customName =
                    requestDisplayNames[req.email] !== undefined
                      ? requestDisplayNames[req.email]
                      : req.displayName || req.email.split('@')[0];
                  const selectedEmpId = requestTargetEmployeeIds[req.email] || '';
                  const rawRole = requestRoles[req.email];
                  const selectedRole: SystemRole =
                    mode === 'new_employee'
                      ? rawRole === 'supervisor'
                        ? 'supervisor'
                        : 'employee'
                      : mode === 'existing_employee'
                      ? rawRole || 'employee'
                      : rawRole && rawRole !== 'employee'
                      ? rawRole
                      : 'hr';

                  const localPart = (req.email.split('@')[0] || 'user')
                    .toLowerCase()
                    .replace(/[^a-z0-9]/g, '') || 'user';

                  return (
                    <div
                      key={req.email}
                      className="p-4 space-y-3.5 bg-amber-50/30 dark:bg-amber-950/10"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {req.photoURL ? (
                            <img
                              src={req.photoURL}
                              alt={req.displayName}
                              className="w-10 h-10 rounded-full object-cover border border-zinc-200 dark:border-zinc-700"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-amber-200 dark:bg-amber-900 text-amber-800 dark:text-amber-200 flex items-center justify-center font-bold text-sm">
                              {(req.displayName || req.email).slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <div className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                              {req.displayName}
                            </div>
                            <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                              {maskEmailForDisplay(req.email)}
                            </div>
                            {req.createdAt > 0 && (
                              <div className="text-[11px] text-zinc-400 dark:text-zinc-500 flex items-center gap-1 mt-0.5">
                                <Clock className="w-3 h-3" />
                                <span>
                                  ขอเมื่อ {new Date(req.createdAt).toLocaleString('th-TH')}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* ตัวเลือก 3 รูปแบบการอนุมัติ */}
                        <div className="inline-flex flex-wrap gap-1.5 bg-white dark:bg-zinc-800 p-1 rounded-xl border border-zinc-200 dark:border-zinc-700">
                          <button
                            type="button"
                            disabled={isBusy || isSelf}
                            onClick={() => {
                              setRequestModes((prev) => ({ ...prev, [req.email]: 'new_employee' }));
                              setRequestRoles((prev) => ({
                                ...prev,
                                [req.email]:
                                  prev[req.email] === 'supervisor' ? 'supervisor' : 'employee',
                              }));
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                              mode === 'new_employee'
                                ? 'bg-purple-600 text-white shadow-2xs'
                                : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700'
                            }`}
                          >
                            ก. พนักงานใหม่
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || isSelf}
                            onClick={() => {
                              setRequestModes((prev) => ({
                                ...prev,
                                [req.email]: 'existing_employee',
                              }));
                              setRequestRoles((prev) => ({
                                ...prev,
                                [req.email]: prev[req.email] || 'employee',
                              }));
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                              mode === 'existing_employee'
                                ? 'bg-purple-600 text-white shadow-2xs'
                                : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700'
                            }`}
                          >
                            ข. ผูกกับพนักงานเดิม
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || isSelf}
                            onClick={() => {
                              setRequestModes((prev) => ({ ...prev, [req.email]: 'role_only' }));
                              setRequestRoles((prev) => ({
                                ...prev,
                                [req.email]:
                                  prev[req.email] && prev[req.email] !== 'employee'
                                    ? prev[req.email]
                                    : 'hr',
                              }));
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                              mode === 'role_only'
                                ? 'bg-purple-600 text-white shadow-2xs'
                                : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700'
                            }`}
                          >
                            ค. สิทธิ์อย่างเดียว (HR/ผู้บริหาร/super)
                          </button>
                        </div>
                      </div>

                      {/* ฟอร์มตามรูปแบบที่เลือก */}
                      <div className="pt-2 border-t border-amber-200/60 dark:border-zinc-800 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {mode === 'new_employee' && (
                            <>
                              <div>
                                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                                  ชื่อพนักงานที่แสดง (รหัสอัตโนมัติ: emp_{localPart})
                                </label>
                                <input
                                  type="text"
                                  value={customName}
                                  disabled={isBusy || isSelf}
                                  onChange={(e) =>
                                    setRequestDisplayNames((prev) => ({
                                      ...prev,
                                      [req.email]: e.target.value,
                                    }))
                                  }
                                  placeholder="กรอกชื่อ-นามสกุล หรือชื่อเล่น"
                                  className="w-full px-3 py-1.5 rounded-xl text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                                  ระดับสิทธิ์เริ่มต้น
                                </label>
                                <select
                                  value={selectedRole}
                                  disabled={isBusy || isSelf}
                                  onChange={(e) =>
                                    setRequestRoles((prev) => ({
                                      ...prev,
                                      [req.email]: e.target.value as SystemRole,
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
                                >
                                  <option value="employee">
                                    {SYSTEM_ROLE_LABELS.employee} (employee)
                                  </option>
                                  <option value="supervisor">
                                    {SYSTEM_ROLE_LABELS.supervisor} (supervisor)
                                  </option>
                                </select>
                              </div>
                            </>
                          )}

                          {mode === 'existing_employee' && (
                            <>
                              <div>
                                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                                  เลือกพนักงานเดิมที่ยังไม่ได้ผูก Gmail ({unlinkedEmployees.length} คน)
                                </label>
                                <select
                                  value={selectedEmpId}
                                  disabled={isBusy || isSelf}
                                  onChange={(e) =>
                                    setRequestTargetEmployeeIds((prev) => ({
                                      ...prev,
                                      [req.email]: e.target.value,
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
                                >
                                  <option value="">-- เลือกพนักงานเดิม --</option>
                                  {unlinkedEmployees.map((emp) => (
                                    <option key={emp.uid} value={emp.uid}>
                                      {emp.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                                  ระดับสิทธิ์ในระบบ
                                </label>
                                <select
                                  value={selectedRole}
                                  disabled={isBusy || isSelf}
                                  onChange={(e) =>
                                    setRequestRoles((prev) => ({
                                      ...prev,
                                      [req.email]: e.target.value as SystemRole,
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
                                >
                                  {VALID_SYSTEM_ROLES.map((r) => (
                                    <option key={r} value={r}>
                                      {SYSTEM_ROLE_LABELS[r]} ({r})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </>
                          )}

                          {mode === 'role_only' && (
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                                เลือกสิทธิ์อย่างเดียว (ไม่สร้างและไม่ผูกบัญชีพนักงานคิวงาน)
                              </label>
                              <select
                                value={selectedRole}
                                disabled={isBusy || isSelf}
                                onChange={(e) =>
                                  setRequestRoles((prev) => ({
                                    ...prev,
                                    [req.email]: e.target.value as SystemRole,
                                  }))
                                }
                                className="w-full sm:w-72 px-3 py-1.5 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
                              >
                                {(['hr', 'executive', 'super', 'supervisor'] as const).map((r) => (
                                  <option key={r} value={r}>
                                    {SYSTEM_ROLE_LABELS[r]} ({r})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={
                              isBusy ||
                              isSelf ||
                              (mode === 'new_employee' && !customName.trim()) ||
                              (mode === 'existing_employee' && !selectedEmpId)
                            }
                            onClick={() => handleApproveRequest(req)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>อนุมัติ</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRejectRequest(req)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>ปฏิเสธ</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Table: พนักงานที่ผูก Gmail แล้วทั้งหมด + คนที่มี user_roles */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  รายชื่อผู้ใช้งานและสิทธิ์ ({filteredRows.length} คน)
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  แสดงพนักงานที่ผูก Gmail แล้วทั้งหมด (ค่าเริ่มต้น = พนักงาน) และผู้ที่มีเอกสารใน user_roles
                </p>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหาชื่อ หรือ Gmail..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>
            </div>

            <RoleTableScrollWrapper>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-50 dark:bg-zinc-800 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                    <th className="sticky left-0 z-10 bg-zinc-50 dark:bg-zinc-800 py-3 px-3 whitespace-nowrap group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(24,24,27,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                      ชื่อพนักงาน / ผู้ใช้
                    </th>
                    <th className="py-3 px-3 whitespace-nowrap">Gmail (ปิดบางส่วน)</th>
                    <th className="py-3 px-3 whitespace-nowrap">ประเภทบัญชี</th>
                    <th className="py-3 px-3 whitespace-nowrap">สิทธิ์ปัจจุบัน</th>
                    <th className="py-3 px-3 whitespace-nowrap">เลือกสิทธิ์</th>
                    <th className="py-3 px-3 whitespace-nowrap text-center">ปรับรายคน</th>
                    <th className="md:sticky md:right-0 md:z-10 bg-zinc-50 dark:bg-zinc-800 py-3 px-3 text-right whitespace-nowrap group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_10px_-6px_rgba(24,24,27,0.2)] dark:group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                      การจัดการ
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-zinc-500 text-xs">
                        กำลังโหลดข้อมูลสิทธิ์ผู้ใช้งาน...
                      </td>
                    </tr>
                  ) : filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-zinc-500 text-xs">
                        ไม่พบรายชื่อผู้ใช้งานที่ผูก Gmail หรือมีสิทธิ์ในระบบ
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => {
                      const isSelf = Boolean(authEmail && row.email === authEmail);
                      const isPrimaryAdmin = isHrAdminEmail(row.email);
                      const isBusy = savingEmail === row.email;
                      const draftRole = draftRoles[row.email] || row.currentRole;
                      const isDirty = draftRole !== row.currentRole || !row.hasUserRoleDoc;
                      const wouldDropBelowMinSuper =
                        row.currentRole === 'super' &&
                        draftRole !== 'super' &&
                        totalSuperAdmins <= 2;

                      return (
                        <tr
                          key={row.email}
                          className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40 transition-colors group"
                        >
                          <td className="sticky left-0 z-10 bg-white dark:bg-zinc-900 group-hover:bg-zinc-50 dark:group-hover:bg-zinc-800 py-3 px-3 max-w-[160px] sm:max-w-[230px] transition-colors group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_10px_-6px_rgba(24,24,27,0.2)] dark:group-data-[can-scroll-left=true]/scroll:shadow-[6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              {row.displayName}
                            </div>
                            {row.position && (
                              <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                                {row.position}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono text-xs text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                            {maskEmailForDisplay(row.email)}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            {row.isLinkedEmployee ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800 whitespace-nowrap">
                                ผูกกับพนักงานแล้ว
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-zinc-100 text-zinc-600 border border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700 whitespace-nowrap">
                                บัญชีสิทธิ์เฉพาะ (user_roles)
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${getRoleBadgeStyle(
                                row.currentRole
                              )}`}
                            >
                              {SYSTEM_ROLE_LABELS[row.currentRole]}
                            </span>
                            {!row.hasUserRoleDoc && (
                              <span className="ml-1.5 text-[11px] text-zinc-400 whitespace-nowrap">
                                (ค่าเริ่มต้น)
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3">
                            <select
                              value={draftRole}
                              disabled={isBusy || isSelf || isPrimaryAdmin}
                              onChange={(e) =>
                                setDraftRoles((prev) => ({
                                  ...prev,
                                  [row.email]: e.target.value as SystemRole,
                                }))
                              }
                              className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500 disabled:opacity-50"
                            >
                              {VALID_SYSTEM_ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {SYSTEM_ROLE_LABELS[r]} ({r})
                                </option>
                              ))}
                            </select>
                            {wouldDropBelowMinSuper && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                                ต้องมีแอดมินสูงสุดอย่างน้อย 2 คน
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {row.currentRole === 'super' || isPrimaryAdmin ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800 whitespace-nowrap">
                                ได้ทั้งหมด (super)
                              </span>
                            ) : (
                              (() => {
                                const effectiveOverrides = resolveEffectiveUserOverrides(
                                  userPermissionsMap[row.email]
                                );
                                const overrideCount = Object.keys(effectiveOverrides).length;
                                return (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setEditingOverridesRow(row)}
                                    title={
                                      canEditCustomPermissions
                                        ? 'คลิกเพื่อปรับสิทธิ์รายคน (14 ข้อ)'
                                        : 'ดูสิทธิ์รายคน (แก้ไขได้เฉพาะแอดมินหลักเท่านั้น)'
                                    }
                                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                                      overrideCount > 0
                                        ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700 hover:bg-indigo-100 dark:hover:bg-indigo-950/80'
                                        : 'bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-700'
                                    }`}
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                                    <span>ปรับรายคน</span>
                                    {overrideCount > 0 && (
                                      <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold bg-indigo-600 text-white">
                                        {overrideCount}
                                      </span>
                                    )}
                                  </button>
                                );
                              })()
                            )}
                          </td>

                          <td className="md:sticky md:right-0 md:z-10 bg-white dark:bg-zinc-900 group-hover:bg-zinc-50 dark:group-hover:bg-zinc-800 py-3 px-3 text-right whitespace-nowrap transition-colors group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_10px_-6px_rgba(24,24,27,0.2)] dark:group-data-[can-scroll-right=true]/scroll:md:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.7)]">
                            {isSelf ? (
                              <span className="text-xs font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                บัญชีของคุณ (ห้ามแก้สิทธิ์ตัวเอง)
                              </span>
                            ) : isPrimaryAdmin ? (
                              <span className="text-xs font-medium text-purple-600 dark:text-purple-400 whitespace-nowrap">
                                แอดมินหลัก (ห้ามแก้ไข/ลบ)
                              </span>
                            ) : (
                              <div className="inline-flex items-center justify-end gap-2 flex-nowrap whitespace-nowrap">
                                <button
                                  type="button"
                                  disabled={
                                    isBusy ||
                                    !isDirty ||
                                    wouldDropBelowMinSuper
                                  }
                                  onClick={() => handleSaveRole(row)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white shadow-sm transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
                                >
                                  <Save className="w-3.5 h-3.5 shrink-0" />
                                  <span>บันทึก</span>
                                </button>

                                {!row.isLinkedEmployee && row.hasUserRoleDoc && (
                                  <button
                                    type="button"
                                    disabled={
                                      isBusy ||
                                      (row.currentRole === 'super' && totalSuperAdmins <= 2)
                                    }
                                    onClick={() => handleRevokeRole(row)}
                                    title="ถอนสิทธิ์"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>ถอนสิทธิ์</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </RoleTableScrollWrapper>
          </div>
        </div>
      ) : activeTab === 'audit' ? (
        /* Tab 2: ประวัติการเปลี่ยนสิทธิ์ (role_audit) */
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 shadow-sm">
          <div className="mb-4">
            <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              ประวัติการเปลี่ยนสิทธิ์ (Role Audit Log)
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              บันทึกทุกครั้งที่มีการให้ เปลี่ยน หรือถอนสิทธิ์ผู้ใช้งาน (อ่านอย่างเดียว แก้ไขหรือลบไม่ได้)
            </p>
          </div>

          <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-zinc-50 dark:bg-zinc-800/70 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                  <th className="py-3 px-4 whitespace-nowrap">วัน-เวลา</th>
                  <th className="py-3 px-4 whitespace-nowrap">เป้าหมาย</th>
                  <th className="py-3 px-4 whitespace-nowrap">จากสิทธิ์เดิม</th>
                  <th className="py-3 px-4 whitespace-nowrap">เป็นสิทธิ์ใหม่</th>
                  <th className="py-3 px-4 min-w-[200px]">รายละเอียด</th>
                  <th className="py-3 px-4 whitespace-nowrap">ดำเนินการโดย</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-zinc-500 text-xs">
                      กำลังโหลดประวัติการเปลี่ยนสิทธิ์...
                    </td>
                  </tr>
                ) : auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-zinc-500 text-xs">
                      ยังไม่มีประวัติการเปลี่ยนสิทธิ์
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log, idx) => (
                    <tr
                      key={log.id || `${log.targetEmail}_${log.at}_${idx}`}
                      className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40"
                    >
                      <td className="py-3 px-4 text-xs text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                        {log.at ? new Date(log.at).toLocaleString('th-TH') : '-'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                        {log.targetEmail === 'all_roles'
                          ? 'ทุกตำแหน่ง (ตารางสิทธิ์)'
                          : maskEmailForDisplay(log.targetEmail)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${getAuditBadgeStyle(
                            log.fromRole
                          )}`}
                        >
                          {formatRoleLabel(log.fromRole)}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold border ${getAuditBadgeStyle(
                            log.toRole
                          )}`}
                        >
                          {formatRoleLabel(log.toRole)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-700 dark:text-zinc-300 max-w-md">
                        {log.detail || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                        {maskEmailForDisplay(log.byEmail)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'guide' && isSuperAdminAccess ? (
        /* Tab 3: กำหนดสิทธิ์ (ตารางติ๊ก 14 สิทธิ์ตามระดับ แก้ได้เฉพาะแอดมินหลัก) */
        <RolePermissionConfigSection
          canEdit={canEditCustomPermissions}
          savedConfig={rolePermissionsConfig}
          savedMatrix={savedRoleMatrix}
          onSaved={async (msg) => {
            setErrorMsg('');
            setSuccessMsg(msg);
            await loadAllData();
          }}
          onError={(msg) => {
            setSuccessMsg('');
            setErrorMsg(msg);
          }}
        />
      ) : null}

      {/* Modal ปรับสิทธิ์รายคน (14 ข้อ) */}
      {editingOverridesRow && (
        <IndividualOverridesModal
          row={editingOverridesRow}
          canEdit={canEditCustomPermissions}
          savedMatrix={savedRoleMatrix}
          savedDoc={userPermissionsMap[editingOverridesRow.email] || null}
          onClose={() => setEditingOverridesRow(null)}
          onSaved={async (msg) => {
            setEditingOverridesRow(null);
            setErrorMsg('');
            setSuccessMsg(msg);
            await loadAllData();
          }}
          onError={(msg) => {
            setSuccessMsg('');
            setErrorMsg(msg);
          }}
        />
      )}
    </div>
  );
}

const MATRIX_ROLE_COLUMNS: ReadonlyArray<{
  role: ConfigurableSystemRole;
  shortLabel: string;
}> = [
  { role: 'employee', shortLabel: 'พนักงาน' },
  { role: 'supervisor', shortLabel: 'หัวหน้า' },
  { role: 'hr', shortLabel: 'HR' },
  { role: 'executive', shortLabel: 'ผู้บริหาร' },
];

const BASELINE_EVERYONE_CAPABILITY = {
  menuName: 'สิทธิ์พื้นฐานที่ทุกคนทำได้',
  description:
    'คิวงาน แชท Agent แมส QR, ส่ง OT/เบิกเงิน/ลา/แจ้งปัญหาของตัวเอง, ดูตารางกะตัวเอง, แดชบอร์ดแท็บเคส',
};

interface MatrixDiffItem {
  role: ConfigurableSystemRole;
  key: ConfigurablePermissionKey;
  from: boolean;
  to: boolean;
}

function RolePermissionConfigSection({
  canEdit,
  savedConfig,
  savedMatrix,
  onSaved,
  onError,
}: {
  canEdit: boolean;
  savedConfig: RolePermissionsConfigDoc | null;
  savedMatrix: FullRolePermissionsMatrix;
  onSaved: (message: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const defaultMatrix = useMemo(() => buildFullMatrix(null), []);
  const [draftMatrix, setDraftMatrix] = useState<FullRolePermissionsMatrix>(savedMatrix);
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  // Sync draft when savedMatrix updates from Firestore
  useEffect(() => {
    setDraftMatrix(savedMatrix);
  }, [savedMatrix]);

  const changesList = useMemo<MatrixDiffItem[]>(() => {
    const list: MatrixDiffItem[] = [];
    for (const group of PERMISSION_GROUPS) {
      for (const key of group.items) {
        for (const col of MATRIX_ROLE_COLUMNS) {
          const fromVal = savedMatrix[col.role][key];
          const toVal = draftMatrix[col.role][key];
          if (fromVal !== toVal) {
            list.push({ role: col.role, key, from: fromVal, to: toVal });
          }
        }
      }
    }
    return list;
  }, [draftMatrix, savedMatrix]);

  const differsFromDefault = useMemo(() => {
    for (const role of CONFIGURABLE_SYSTEM_ROLES) {
      for (const key of CONFIGURABLE_PERMISSION_KEYS) {
        if (draftMatrix[role][key] !== defaultMatrix[role][key]) {
          return true;
        }
      }
    }
    return false;
  }, [draftMatrix, defaultMatrix]);

  const hasHrPrivateOpening = useMemo(
    () =>
      changesList.some(
        (c) =>
          c.to === true && (c.key === 'viewHRPrivate' || c.key === 'editHRPrivate')
      ),
    [changesList]
  );

  const handleToggleCell = (
    role: ConfigurableSystemRole,
    key: ConfigurablePermissionKey,
    checked: boolean
  ) => {
    if (!canEdit || saving) return;
    setDraftMatrix((prev) => {
      const nextRole = { ...prev[role], [key]: checked };
      // ติ๊กแก้/อนุมัติ ให้ติ๊กดูให้อัตโนมัติ
      if (checked) {
        const pairedView = EDIT_TO_VIEW_PAIR[key];
        if (pairedView) {
          nextRole[pairedView] = true;
        }
      } else {
        // เอาดูออก ให้เอาแก้/อนุมัติออกด้วย
        const pairedEdit = VIEW_TO_EDIT_PAIR[key];
        if (pairedEdit) {
          nextRole[pairedEdit] = false;
        }
      }
      return { ...prev, [role]: nextRole };
    });
  };

  const handleResetToDefault = () => {
    if (!canEdit || saving) return;
    setDraftMatrix(defaultMatrix);
  };

  const handleCancelDraft = () => {
    if (saving) return;
    setDraftMatrix(savedMatrix);
  };

  const buildSummaryText = (): string => {
    const groupedByRole = new Map<ConfigurableSystemRole, string[]>();
    for (const c of changesList) {
      const list = groupedByRole.get(c.role) || [];
      list.push(`${c.to ? 'เปิด' : 'ปิด'} ${getConfigurablePermissionLabel(c.key)}`);
      groupedByRole.set(c.role, list);
    }
    const parts: string[] = [];
    for (const [role, actions] of groupedByRole.entries()) {
      parts.push(`${SYSTEM_ROLE_LABELS[role]}: ${actions.join(', ')}`);
    }
    return parts.join(' | ');
  };

  const handleConfirmSave = async () => {
    if (!canEdit || changesList.length === 0) return;
    setSaving(true);
    try {
      await saveRolePermissionsConfigWithAudit({
        roles: draftMatrix,
        summary: buildSummaryText(),
        expectedUpdatedAt: savedConfig?.updatedAt ?? 0,
      });
      setShowConfirmModal(false);
      await onSaved(
        `บันทึกตารางกำหนดสิทธิ์ตามระดับเรียบร้อยแล้ว (เปลี่ยนแปลง ${changesList.length} ช่อง)`
      );
    } catch (err: any) {
      setShowConfirmModal(false);
      onError(err?.message || 'เกิดข้อผิดพลาดในการบันทึกตารางสิทธิ์');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-6 shadow-sm space-y-5">
      {/* Header & Action Buttons */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              กำหนดสิทธิ์การใช้งานระบบตามระดับ
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              ตารางนี้มีผลกับทั้งหน้าเว็บและกฎความปลอดภัย Firestore พร้อมกัน (แอดมินสูงสุดได้ทุกสิทธิ์เสมอ ล็อกไว้แก้ไขไม่ได้)
            </p>
            {savedConfig?.updatedAt ? (
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mt-1">
                บันทึกล่าสุดเมื่อ {new Date(savedConfig.updatedAt).toLocaleString('th-TH')} โดย{' '}
                <span className="font-mono">{maskEmailForDisplay(savedConfig.updatedBy)}</span>
              </p>
            ) : (
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mt-1">
                กำลังใช้ค่าเริ่มต้นของระบบ (ยังไม่มีการปรับแต่งตารางสิทธิ์กลาง)
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!canEdit ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
              <Eye className="w-3.5 h-3.5" />
              ดูอย่างเดียว (แก้ไขได้เฉพาะแอดมินหลัก)
            </span>
          ) : (
            <>
              <button
                type="button"
                disabled={!differsFromDefault || saving}
                onClick={handleResetToDefault}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>คืนค่าเริ่มต้น</span>
              </button>
              <button
                type="button"
                disabled={changesList.length === 0 || saving}
                onClick={handleCancelDraft}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors disabled:opacity-40 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>ยกเลิกที่แก้</span>
              </button>
              <button
                type="button"
                disabled={changesList.length === 0 || saving}
                onClick={() => setShowConfirmModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white shadow-sm transition-colors disabled:opacity-40 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  บันทึก{changesList.length > 0 ? ` (${changesList.length} ช่อง)` : ''}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Draft change indicator */}
      {canEdit && changesList.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-semibold">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              กำลังแก้ไขร่าง ({changesList.length} ช่อง — แสดงพื้นหลังสีเหลือง) กด &ldquo;บันทึก&rdquo; เพื่อยืนยันการใช้งานจริง
            </span>
          </div>
        </div>
      )}

      {/* Baseline Info */}
      <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/60 text-xs">
        <div className="font-bold text-emerald-900 dark:text-emerald-200">
          ✅ {BASELINE_EVERYONE_CAPABILITY.menuName}
        </div>
        <p className="text-emerald-700 dark:text-emerald-300/90 mt-0.5 leading-relaxed">
          {BASELINE_EVERYONE_CAPABILITY.description}
        </p>
      </div>

      {/* Desktop Matrix Table (md+) */}
      <div className="hidden md:block overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-xl">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-zinc-50 dark:bg-zinc-800/70 border-b border-zinc-200 dark:border-zinc-800 text-xs font-bold text-zinc-700 dark:text-zinc-200">
              <th className="py-3 px-4 min-w-[260px]">เมนู / สิทธิ์การใช้งาน</th>
              {MATRIX_ROLE_COLUMNS.map((col) => (
                <th key={col.role} className="py-3 px-3 text-center whitespace-nowrap">
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border ${getRoleBadgeStyle(
                      col.role
                    )}`}
                  >
                    {col.shortLabel}
                  </span>
                </th>
              ))}
              <th className="py-3 px-3 text-center whitespace-nowrap">
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border ${getRoleBadgeStyle(
                    'super'
                  )}`}
                >
                  <Lock className="w-3 h-3" />
                  แอดมินสูงสุด
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
            {PERMISSION_GROUPS.map((group) => (
              <React.Fragment key={group.groupTitle}>
                <tr className="bg-zinc-100/80 dark:bg-zinc-800/50">
                  <td
                    colSpan={6}
                    className="py-2 px-4 text-xs font-bold text-zinc-700 dark:text-zinc-200 tracking-wide"
                  >
                    {group.groupTitle}
                  </td>
                </tr>
                {group.items.map((key) => {
                  const rule = PERMISSION_RULES[key];
                  return (
                    <tr
                      key={key}
                      className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/30 transition-colors"
                    >
                      <td className="py-3 px-4 align-top">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {getConfigurablePermissionLabel(key)}
                        </div>
                        <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                          {rule.description}
                        </div>
                      </td>
                      {MATRIX_ROLE_COLUMNS.map((col) => {
                        const checked = draftMatrix[col.role][key];
                        const isChanged = checked !== savedMatrix[col.role][key];
                        return (
                          <td
                            key={col.role}
                            className={`py-3 px-3 text-center align-middle transition-colors ${
                              isChanged
                                ? 'bg-amber-100/90 dark:bg-amber-950/50 ring-1 ring-inset ring-amber-300 dark:ring-amber-700'
                                : ''
                            }`}
                          >
                            <label className="inline-flex items-center justify-center p-1.5 rounded-lg cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!canEdit || saving}
                                onChange={(e) =>
                                  handleToggleCell(col.role, key, e.target.checked)
                                }
                                aria-label={`${getConfigurablePermissionLabel(key)} สำหรับ${col.shortLabel}`}
                                className="w-4 h-4 rounded accent-purple-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                              />
                            </label>
                          </td>
                        );
                      })}
                      <td className="py-3 px-3 text-center align-middle whitespace-nowrap bg-purple-50/40 dark:bg-purple-950/10">
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold text-purple-700 dark:text-purple-300"
                          title="แอดมินสูงสุดได้ทุกสิทธิ์เสมอ (ล็อกไว้)"
                        >
                          <Lock className="w-3 h-3" />
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Grouped Cards (< md) */}
      <div className="md:hidden space-y-4">
        {PERMISSION_GROUPS.map((group) => (
          <div
            key={group.groupTitle}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-50/50 dark:bg-zinc-800/30"
          >
            <div className="px-4 py-2.5 bg-zinc-100 dark:bg-zinc-800 border-b border-zinc-200 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-100">
              {group.groupTitle}
            </div>
            <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
              {group.items.map((key) => {
                const rule = PERMISSION_RULES[key];
                return (
                  <div key={key} className="p-3.5 space-y-2.5 bg-white dark:bg-zinc-900">
                    <div>
                      <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {getConfigurablePermissionLabel(key)}
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                        {rule.description}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {MATRIX_ROLE_COLUMNS.map((col) => {
                        const checked = draftMatrix[col.role][key];
                        const isChanged = checked !== savedMatrix[col.role][key];
                        return (
                          <label
                            key={col.role}
                            className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                              isChanged
                                ? 'bg-amber-100/90 dark:bg-amber-950/50 border-amber-400 dark:border-amber-700'
                                : 'bg-zinc-50 dark:bg-zinc-800/60 border-zinc-200 dark:border-zinc-700'
                            } ${!canEdit || saving ? 'opacity-75' : 'cursor-pointer'}`}
                          >
                            <span className="text-zinc-800 dark:text-zinc-200 truncate">
                              {col.shortLabel}
                            </span>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!canEdit || saving}
                              onChange={(e) =>
                                handleToggleCell(col.role, key, e.target.checked)
                              }
                              className="w-4 h-4 rounded accent-purple-600 shrink-0"
                            />
                          </label>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-purple-50/70 dark:bg-purple-950/20 border border-purple-200/70 dark:border-purple-900/50 text-[11px] text-purple-800 dark:text-purple-300 font-semibold">
                      <span>แอดมินสูงสุด (super)</span>
                      <span className="inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        ได้เสมอ (ล็อก)
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Footer Note */}
      <div className="rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700/80 p-4 space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
        <div className="font-bold text-zinc-900 dark:text-zinc-100">หมายเหตุสำคัญ</div>
        <p>
          • <strong>จัดการพนักงาน &amp; บัญชีผู้ใช้</strong> ใช้สิทธิ์เดียวกับ{' '}
          <strong>แก้ข้อมูลลับ ทำเงินเดือน และจัดการพนักงาน</strong> เสมอ
        </p>
        <p>
          • <strong>จัดการสิทธิ์ (/roles)</strong> และ <strong>API เว็บหลัก</strong>{' '}
          สงวนสิทธิ์ไว้สำหรับ <strong>แอดมินสูงสุด (super)</strong> เท่านั้น
        </p>
        <p>
          • สิทธิ์ที่กำหนดในตารางนี้และสิทธิ์ปรับรายคนมีผลกับบัญชีที่ล็อกอินด้วย{' '}
          <strong>Google</strong> และบังคับใช้จริงใน Firestore Rules ด้วย
        </p>
      </div>

      {/* Confirmation Modal for Saving Role Matrix */}
      {showConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="role-matrix-confirm-title"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="role-matrix-confirm-title"
                  className="text-base font-bold text-zinc-900 dark:text-zinc-100"
                >
                  ยืนยันการบันทึกตารางกำหนดสิทธิ์
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  สรุปการเปลี่ยนแปลงทั้งหมด {changesList.length} รายการก่อนบันทึกจริง
                </p>
              </div>
            </div>

            {hasHrPrivateOpening && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 text-xs font-semibold leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <span>
                  คำเตือน: การเปิดสิทธิ์ข้อมูลลับ HR หรือแก้ไขข้อมูลลับ/เงินเดือน จะทำให้ผู้ที่ได้รับสิทธิ์นี้{' '}
                  <strong className="underline">จะเห็นเงินเดือน เลขบัตร และสลิปของทุกคน</strong>
                </span>
              </div>
            )}

            <div className="max-h-64 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800 bg-zinc-50/60 dark:bg-zinc-800/40">
              {changesList.map((item) => (
                <div
                  key={`${item.role}_${item.key}`}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-bold text-zinc-900 dark:text-zinc-100">
                      {SYSTEM_ROLE_LABELS[item.role]}
                    </span>
                    <span className="text-zinc-400 mx-1.5">·</span>
                    <span className="text-zinc-700 dark:text-zinc-300">
                      {getConfigurablePermissionLabel(item.key)}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md font-bold shrink-0 ${
                      item.to
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                    }`}
                  >
                    {item.to ? 'เปิด' : 'ปิด'}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmSave}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'กำลังบันทึก...' : 'ยืนยันบันทึกตารางสิทธิ์'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type OverrideChoice = 'inherit' | 'allow' | 'deny';

interface OverrideDiffItem {
  key: ConfigurablePermissionKey;
  fromChoice: OverrideChoice;
  toChoice: OverrideChoice;
  prevEffective: boolean;
  nextEffective: boolean;
}

function choiceFromBool(val: boolean | undefined): OverrideChoice {
  if (val === true) return 'allow';
  if (val === false) return 'deny';
  return 'inherit';
}

function formatChoiceLabel(choice: OverrideChoice, roleBaseline: boolean): string {
  if (choice === 'allow') return 'เปิด';
  if (choice === 'deny') return 'ปิด';
  return `ตามสิทธิ์ (${roleBaseline ? 'ได้' : 'ไม่ได้'})`;
}

function IndividualOverridesModal({
  row,
  canEdit,
  savedMatrix,
  savedDoc,
  onClose,
  onSaved,
  onError,
}: {
  row: UnifiedRoleRow;
  canEdit: boolean;
  savedMatrix: FullRolePermissionsMatrix;
  savedDoc: UserPermissionDoc | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const targetRole: ConfigurableSystemRole =
    row.currentRole === 'super' ? 'hr' : (row.currentRole as ConfigurableSystemRole);

  const initialOverrides = useMemo(
    () => resolveEffectiveUserOverrides(savedDoc),
    [savedDoc]
  );

  const [draftOverrides, setDraftOverrides] =
    useState<Partial<Record<ConfigurablePermissionKey, boolean>>>(initialOverrides);
  const [confirmStep, setConfirmStep] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    setDraftOverrides(initialOverrides);
    setConfirmStep(false);
  }, [initialOverrides, row.email]);

  const computeEffective = useCallback(
    (
      overridesMap: Partial<Record<ConfigurablePermissionKey, boolean>>,
      key: ConfigurablePermissionKey
    ): boolean => {
      if (typeof overridesMap[key] === 'boolean') {
        return overridesMap[key] as boolean;
      }
      return savedMatrix[targetRole][key];
    },
    [savedMatrix, targetRole]
  );

  const changesList = useMemo<OverrideDiffItem[]>(() => {
    const list: OverrideDiffItem[] = [];
    for (const group of PERMISSION_GROUPS) {
      for (const key of group.items) {
        const fromChoice = choiceFromBool(initialOverrides[key]);
        const toChoice = choiceFromBool(draftOverrides[key]);
        if (fromChoice !== toChoice) {
          list.push({
            key,
            fromChoice,
            toChoice,
            prevEffective: computeEffective(initialOverrides, key),
            nextEffective: computeEffective(draftOverrides, key),
          });
        }
      }
    }
    return list;
  }, [initialOverrides, draftOverrides, computeEffective]);

  const hasHrPrivateOpening = useMemo(
    () =>
      changesList.some(
        (c) =>
          (c.key === 'viewHRPrivate' || c.key === 'editHRPrivate') &&
          c.nextEffective === true &&
          c.prevEffective !== true
      ),
    [changesList]
  );

  const handleSetChoice = (key: ConfigurablePermissionKey, choice: OverrideChoice) => {
    if (!canEdit || saving) return;
    setDraftOverrides((prev) => {
      const next = { ...prev };
      const assign = (k: ConfigurablePermissionKey, c: OverrideChoice) => {
        if (c === 'inherit') {
          delete next[k];
        } else if (c === 'allow') {
          next[k] = true;
        } else {
          next[k] = false;
        }
      };

      assign(key, choice);

      // กฎติ๊กดูอัตโนมัติ:
      // 1) เปิดแก้/อนุมัติ -> เปิดดูอัตโนมัติ
      if (choice === 'allow') {
        const pairedView = EDIT_TO_VIEW_PAIR[key];
        if (pairedView) {
          next[pairedView] = true;
        }
      }
      // 2) ปิดดู -> ปิดแก้/อนุมัติอัตโนมัติ
      if (choice === 'deny') {
        const pairedEdit = VIEW_TO_EDIT_PAIR[key];
        if (pairedEdit) {
          next[pairedEdit] = false;
        }
      }
      // 3) คืนดูเป็น "ตามสิทธิ์" แต่สิทธิ์เดิมไม่ได้ดู และแก้ถูกเปิดไว้ -> คืนแก้เป็น "ตามสิทธิ์" ด้วย
      if (choice === 'inherit') {
        const pairedEdit = VIEW_TO_EDIT_PAIR[key];
        if (pairedEdit && !savedMatrix[targetRole][key] && next[pairedEdit] === true) {
          delete next[pairedEdit];
        }
      }

      return next;
    });
  };

  const handleResetAllToInherit = () => {
    if (!canEdit || saving) return;
    setDraftOverrides({});
  };

  const buildSummaryText = (): string => {
    return changesList
      .map((c) => {
        const actionLabel =
          c.toChoice === 'allow'
            ? 'เปิด'
            : c.toChoice === 'deny'
            ? 'ปิด'
            : 'คืนตามสิทธิ์';
        return `${actionLabel} ${getConfigurablePermissionLabel(c.key)}`;
      })
      .join(', ');
  };

  const handleConfirmSave = async () => {
    if (!canEdit || changesList.length === 0) return;
    setSaving(true);
    try {
      await setUserOverridesWithAudit({
        targetEmail: row.email,
        overrides: draftOverrides,
        summary: buildSummaryText(),
      });
      await onSaved(
        `บันทึกสิทธิ์รายคนให้ ${row.displayName} (${maskEmailForDisplay(
          row.email
        )}) เรียบร้อยแล้ว`
      );
    } catch (err: any) {
      onError(err?.message || 'เกิดข้อผิดพลาดในการบันทึกสิทธิ์รายคน');
    } finally {
      setSaving(false);
    }
  };

  const activeOverrideCount = Object.keys(draftOverrides).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="individual-overrides-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="individual-overrides-modal-title"
                className="text-base font-bold text-zinc-900 dark:text-zinc-100 truncate"
              >
                {confirmStep ? 'ยืนยันการปรับสิทธิ์รายคน' : `ปรับสิทธิ์รายคน: ${row.displayName}`}
              </h3>
              <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="font-mono">{maskEmailForDisplay(row.email)}</span>
                <span>·</span>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${getRoleBadgeStyle(
                    row.currentRole
                  )}`}
                >
                  ระดับปัจจุบัน: {SYSTEM_ROLE_LABELS[row.currentRole]}
                </span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  (ปรับเฉพาะคนอยู่ {activeOverrideCount} ข้อ)
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {!canEdit && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-semibold">
              <Eye className="w-4 h-4 shrink-0" />
              <span>ดูอย่างเดียว — เฉพาะแอดมินหลักเท่านั้นที่สามารถแก้ไขสิทธิ์รายคนได้</span>
            </div>
          )}

          {confirmStep ? (
            <div className="space-y-4">
              {hasHrPrivateOpening && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 text-xs font-semibold leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <span>
                    คำเตือน: การเปิดสิทธิ์ข้อมูลลับ HR หรือแก้ไขข้อมูลลับ/เงินเดือน จะทำให้บุคคลนี้{' '}
                    <strong className="underline">จะเห็นเงินเดือน เลขบัตร และสลิปของทุกคน</strong>
                  </span>
                </div>
              )}

              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800 bg-zinc-50/70 dark:bg-zinc-800/40">
                {changesList.map((item) => {
                  const baseline = savedMatrix[targetRole][item.key];
                  return (
                    <div
                      key={item.key}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {getConfigurablePermissionLabel(item.key)}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2 py-0.5 rounded-md bg-zinc-200/80 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-300">
                          {formatChoiceLabel(item.fromChoice, baseline)}
                        </span>
                        <span className="text-zinc-400">→</span>
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold ${
                            item.toChoice === 'allow'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : item.toChoice === 'deny'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                              : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                          }`}
                        >
                          {formatChoiceLabel(item.toChoice, baseline)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {PERMISSION_GROUPS.map((group) => (
                <div
                  key={group.groupTitle}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden"
                >
                  <div className="px-4 py-2 bg-zinc-100/90 dark:bg-zinc-800 text-xs font-bold text-zinc-700 dark:text-zinc-200 border-b border-zinc-200 dark:border-zinc-700">
                    {group.groupTitle}
                  </div>
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {group.items.map((key) => {
                      const roleBaseline = savedMatrix[targetRole][key];
                      const currentChoice = choiceFromBool(draftOverrides[key]);
                      const savedChoice = choiceFromBool(initialOverrides[key]);
                      const isModified = currentChoice !== savedChoice;
                      return (
                        <div
                          key={key}
                          className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                            isModified
                              ? 'bg-amber-50/90 dark:bg-amber-950/30'
                              : 'bg-white dark:bg-zinc-900'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                              {getConfigurablePermissionLabel(key)}
                            </div>
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                              สิทธิ์ตามระดับ ({SYSTEM_ROLE_LABELS[targetRole]}):{' '}
                              <span
                                className={
                                  roleBaseline
                                    ? 'font-bold text-emerald-700 dark:text-emerald-400'
                                    : 'font-bold text-zinc-500 dark:text-zinc-400'
                                }
                              >
                                {roleBaseline ? 'ได้' : 'ไม่ได้'}
                              </span>
                            </div>
                          </div>

                          <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 gap-1 shrink-0 self-start sm:self-center">
                            <button
                              type="button"
                              disabled={!canEdit || saving}
                              onClick={() => handleSetChoice(key, 'inherit')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer disabled:cursor-not-allowed ${
                                currentChoice === 'inherit'
                                  ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-2xs ring-1 ring-zinc-300 dark:ring-zinc-600'
                                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                              }`}
                            >
                              ตามสิทธิ์ ({roleBaseline ? 'ได้' : 'ไม่ได้'})
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit || saving}
                              onClick={() => handleSetChoice(key, 'allow')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer disabled:cursor-not-allowed ${
                                currentChoice === 'allow'
                                  ? 'bg-emerald-600 text-white shadow-2xs'
                                  : 'text-zinc-600 dark:text-zinc-400 hover:text-emerald-700 dark:hover:text-emerald-300'
                              }`}
                            >
                              เปิด
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit || saving}
                              onClick={() => handleSetChoice(key, 'deny')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer disabled:cursor-not-allowed ${
                                currentChoice === 'deny'
                                  ? 'bg-rose-600 text-white shadow-2xs'
                                  : 'text-zinc-600 dark:text-zinc-400 hover:text-rose-700 dark:hover:text-rose-300'
                              }`}
                            >
                              ปิด
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {confirmStep ? (
            <>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                เปลี่ยนแปลง {changesList.length} รายการ
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmStep(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  ย้อนกลับ
                </button>
                <button
                  type="button"
                  disabled={saving || !canEdit}
                  onClick={handleConfirmSave}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'กำลังบันทึก...' : 'ยืนยันบันทึกสิทธิ์รายคน'}
                </button>
              </div>
            </>
          ) : (
            <>
              <div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={activeOverrideCount === 0 || saving}
                    onClick={handleResetAllToInherit}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>รีเซ็ตเป็นตามสิทธิ์ทั้งหมด</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors cursor-pointer"
                >
                  {canEdit ? 'ยกเลิก' : 'ปิด'}
                </button>
                {canEdit && (
                  <button
                    type="button"
                    disabled={changesList.length === 0 || saving}
                    onClick={() => setConfirmStep(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      บันทึก{changesList.length > 0 ? ` (${changesList.length} ข้อ)` : ''}
                    </span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

