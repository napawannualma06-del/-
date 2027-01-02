import { useEffect, useState } from 'react';
import { onAuthStateChanged, User as FirebaseAuthUser } from 'firebase/auth';
import { auth } from './firebase';
import {
  fetchUserPermissionByEmail,
  fetchUserRoleByEmail,
  isEmployeeGoogleAuthUser,
  isHrAdminAuthUser,
  isHrAdminEmail,
  signOutEmployeeGoogleSession,
} from './hrService';
import { isUserAdmin, useStore } from '../store/useStore';
import { SystemRole, UserProfile } from '../types';

export interface LiveAuthRoleState {
  loading: boolean;
  fbUser: FirebaseAuthUser | null;
  isHrAdminUnlocked: boolean;
  isGoogleAuthActive: boolean;
  authEmail: string;
  liveGoogleRole: SystemRole;
  extraApproveAdvance: boolean;
}

let currentState: LiveAuthRoleState = {
  loading: true,
  fbUser: auth.currentUser,
  isHrAdminUnlocked: isHrAdminAuthUser(auth.currentUser),
  isGoogleAuthActive: isEmployeeGoogleAuthUser(auth.currentUser),
  authEmail: (auth.currentUser?.email || '').trim().toLowerCase(),
  liveGoogleRole: 'employee',
  extraApproveAdvance: false,
};

const listeners = new Set<(state: LiveAuthRoleState) => void>();
let isInitialized = false;
let fetchSeq = 0;
let isSigningOutMismatchedGoogle = false;

function signOutMismatchedGoogleSessionOnce() {
  if (isSigningOutMismatchedGoogle) return;
  isSigningOutMismatchedGoogle = true;
  signOutEmployeeGoogleSession().finally(() => {
    isSigningOutMismatchedGoogle = false;
  });
}

function notifyListeners() {
  listeners.forEach((fn) => fn(currentState));
}

async function refreshLiveAuthRole(fbUser: FirebaseAuthUser | null) {
  const seq = ++fetchSeq;
  const hrUnlocked = isHrAdminAuthUser(fbUser);
  const googleActive = isEmployeeGoogleAuthUser(fbUser);
  const email = (fbUser?.email || '').trim().toLowerCase();

  if (googleActive && email) {
    if (isHrAdminEmail(email)) {
      if (seq !== fetchSeq) return;
      currentState = {
        loading: false,
        fbUser,
        isHrAdminUnlocked: hrUnlocked,
        isGoogleAuthActive: true,
        authEmail: email,
        liveGoogleRole: 'super',
        extraApproveAdvance: false,
      };
    } else {
      try {
        const [roleDoc, permDoc] = await Promise.all([
          fetchUserRoleByEmail(email),
          fetchUserPermissionByEmail(email).catch(() => null),
        ]);
        if (seq !== fetchSeq) return;
        currentState = {
          loading: false,
          fbUser,
          isHrAdminUnlocked: hrUnlocked,
          isGoogleAuthActive: true,
          authEmail: email,
          liveGoogleRole: roleDoc?.role || 'employee',
          extraApproveAdvance: Boolean(permDoc?.approveAdvance),
        };
      } catch {
        if (seq !== fetchSeq) return;
        currentState = {
          loading: false,
          fbUser,
          isHrAdminUnlocked: hrUnlocked,
          isGoogleAuthActive: true,
          authEmail: email,
          liveGoogleRole: 'employee',
          extraApproveAdvance: false,
        };
      }
    }
  } else {
    if (seq !== fetchSeq) return;
    currentState = {
      loading: false,
      fbUser,
      isHrAdminUnlocked: hrUnlocked,
      isGoogleAuthActive: false,
      authEmail: email,
      liveGoogleRole: 'employee',
      extraApproveAdvance: false,
    };
  }
  notifyListeners();
}

function ensureAuthRoleSubscription() {
  if (isInitialized) return;
  isInitialized = true;

  onAuthStateChanged(auth, (fbUser) => {
    refreshLiveAuthRole(fbUser);
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('role-access-requests-updated', () => {
      refreshLiveAuthRole(auth.currentUser);
    });
  }
}

export type PermissionKey =
  | 'viewAdminDashboard'
  | 'manageCases'
  | 'viewOTAdmin'
  | 'approveOT'
  | 'viewShiftsAdmin'
  | 'manageShifts'
  | 'viewAdvanceAdmin'
  | 'approveAdvance'
  | 'viewAllLeave'
  | 'approveLeave'
  | 'viewHRPrivate'
  | 'editHRPrivate'
  | 'manageUsers'
  | 'viewAllTechnicalIssues'
  | 'manageTechnicalIssues'
  | 'manageRoles'
  | 'manageApiIntegration';

export interface PermissionRuleDefinition {
  roles: readonly SystemRole[];
  readOnlyRoles?: readonly SystemRole[];
  menuName: string;
  description: string;
}

/**
 * ตารางกฎสิทธิ์กลาง (Single Source of Truth)
 * ใช้ทั้งใน computePermissions, getRoleCapabilities และตาราง "คู่มือสิทธิ์" ในหน้า /roles
 */
export const PERMISSION_RULES: Record<PermissionKey, PermissionRuleDefinition> = {
  viewAdminDashboard: {
    roles: ['supervisor', 'hr', 'executive', 'super'],
    readOnlyRoles: ['executive'],
    menuName: 'แดชบอร์ดภาพรวม',
    description: 'ดูสถิติเคสทั้งทีม ตารางผลงาน และยอดรออนุมัติภาพรวม (OT/เบิกเงิน)',
  },
  manageCases: {
    roles: ['supervisor', 'super'],
    menuName: 'จัดการเคส (คิวงาน / แดชบอร์ด)',
    description: 'โอนเคส คืนเคส ปิดเคส หรือลบ/ยกเลิกเคสในคิวงาน',
  },
  viewOTAdmin: {
    roles: ['supervisor', 'hr', 'executive', 'super'],
    readOnlyRoles: ['executive'],
    menuName: 'OT รวมทุกคน (หน้า HR)',
    description: 'ดูรายการขอทำ OT ของพนักงานทั้งหมดในระบบ',
  },
  approveOT: {
    roles: ['supervisor', 'hr', 'super'],
    menuName: 'อนุมัติ / แก้ไข OT',
    description: 'อนุมัติ ปฏิเสธ แก้วันที่หรือประเภท OT และลบรายการ OT',
  },
  viewShiftsAdmin: {
    roles: ['supervisor', 'hr', 'executive', 'super'],
    readOnlyRoles: ['executive'],
    menuName: 'ตารางกะส่วนจัดการ (หน้า HR)',
    description: 'ดูตารางกะและรูปแบบกะการทำงานของพนักงานทั้งทีม',
  },
  manageShifts: {
    roles: ['supervisor', 'hr', 'super'],
    menuName: 'จัดตารางกะ / แก้กะงาน',
    description: 'กำหนด แก้ไข และบันทึกตารางกะการทำงานของพนักงาน',
  },
  viewAdvanceAdmin: {
    roles: ['hr', 'executive', 'super'],
    readOnlyRoles: ['executive'],
    menuName: 'เบิกเงินรวมทุกคน (หน้า HR)',
    description: 'ดูรายการขอเบิกเงินล่วงหน้าของพนักงานทั้งหมด',
  },
  approveAdvance: {
    roles: ['hr', 'super'],
    menuName: 'อนุมัติเบิกเงิน & แนบสลิป',
    description: 'อนุมัติ ปฏิเสธ และแนบสลิปโอนเงินเบิกล่วงหน้า',
  },
  viewAllLeave: {
    roles: ['supervisor', 'hr', 'executive', 'super'],
    readOnlyRoles: ['executive'],
    menuName: 'ลางานรวมทุกคน (หน้า HR)',
    description: 'ดูรายการขอลางานและสรุปวันลาของพนักงานทั้งหมดในระบบ',
  },
  approveLeave: {
    roles: ['supervisor', 'hr', 'super'],
    menuName: 'อนุมัติ / ยกเลิกการลางาน',
    description: 'อนุมัติ ไม่อนุมัติ และยกเลิกใบลาที่อนุมัติแล้วพร้อมอัปเดตตารางกะ',
  },
  viewHRPrivate: {
    roles: ['hr', 'executive', 'super'],
    readOnlyRoles: ['executive'],
    menuName: 'ข้อมูลลับ HR / เงินเดือน / 50 ทวิ',
    description: 'ดูเงินเดือน เลขบัตร ปชช. สลิปเงินเดือน 50 ทวิ และสรุปรายปี',
  },
  editHRPrivate: {
    roles: ['hr', 'super'],
    menuName: 'แก้ไขข้อมูลลับ HR & ทำเงินเดือน',
    description: 'แก้ไขข้อมูลลับ อนุมัติคำขอแก้ประวัติ ยืนยัน/ลบสลิปเงินเดือนและ 50 ทวิ',
  },
  manageUsers: {
    roles: ['hr', 'super'],
    menuName: 'จัดการพนักงาน & บัญชีผู้ใช้',
    description: 'อนุมัติผู้สมัครใหม่ ผูก Gmail รีเซ็ตรหัสผ่าน และจัดการ QR พนักงาน',
  },
  viewAllTechnicalIssues: {
    roles: ['supervisor', 'executive', 'super'],
    readOnlyRoles: ['executive'],
    menuName: 'ปัญหาเทคนิครวมทุกคน',
    description: 'ดูรายการแจ้งปัญหาด้านเทคนิคของพนักงานทุกคนในระบบ',
  },
  manageTechnicalIssues: {
    roles: ['supervisor', 'super'],
    menuName: 'จัดการปัญหาเทคนิค',
    description: 'เปลี่ยนสถานะงานซ่อม บันทึกหมายเหตุแอดมิน และลบรายการปัญหา',
  },
  manageRoles: {
    roles: ['super'],
    menuName: 'จัดการสิทธิ์ผู้ใช้งาน (/roles)',
    description: 'กำหนด/ถอนสิทธิ์ อนุมัติคำขอสิทธิ์ Google ซ่อมสมุดจับคู่ และดูประวัติ',
  },
  manageApiIntegration: {
    roles: ['super'],
    menuName: 'API เว็บหลัก (แดชบอร์ด)',
    description: 'จัดการ API Key และทดสอบการเชื่อมต่อยืนยันเคสกับเว็บหลัก',
  },
};

export interface RoleCapabilityItem {
  key: PermissionKey;
  menuName: string;
  description: string;
  access: 'full' | 'read_only';
}

/**
 * คืนรายการสิทธิ์ทั้งหมดของระดับสิทธิ์ที่ระบุ โดยอ่านจาก PERMISSION_RULES ตัวเดียว
 */
export function getRoleCapabilities(role: SystemRole): RoleCapabilityItem[] {
  const keys = Object.keys(PERMISSION_RULES) as PermissionKey[];
  const capabilities: RoleCapabilityItem[] = [];
  for (const key of keys) {
    const rule = PERMISSION_RULES[key];
    if (rule.roles.includes(role)) {
      const isReadOnly = Boolean(rule.readOnlyRoles?.includes(role));
      capabilities.push({
        key,
        menuName: rule.menuName,
        description: rule.description,
        access: isReadOnly ? 'read_only' : 'full',
      });
    }
  }
  return capabilities;
}

export interface PermissionsResult {
  loading: boolean;
  isLegacyAdmin: boolean;
  isHrAdminUnlocked: boolean;
  isGoogleAuthActive: boolean;
  authEmail: string;
  /**
   * ระดับสิทธิ์สดจาก Firebase Auth + user_roles/{email} (ถ้าหลุด Google session หรืออ่านไม่ได้ = 'employee')
   */
  liveRole: SystemRole;
  /**
   * ป้ายสิทธิ์ที่แสดงมุมขวาบนข้างชื่อ
   */
  effectiveSystemRole: SystemRole;
  /**
   * กฎรวม: can(roles) = isUserAdmin(user) || isHrAdminAuthUser(fbUser) || liveRole อยู่ใน roles
   */
  can: (allowedRoles: readonly SystemRole[]) => boolean;

  // ตารางสิทธิ์ตาม PERMISSION_RULES
  viewAdminDashboard: boolean;
  manageCases: boolean;
  viewOTAdmin: boolean;
  approveOT: boolean;
  viewShiftsAdmin: boolean;
  manageShifts: boolean;
  viewAdvanceAdmin: boolean;
  approveAdvance: boolean;
  viewAllLeave: boolean;
  approveLeave: boolean;
  viewHRPrivate: boolean;
  editHRPrivate: boolean;
  manageUsers: boolean;
  manageRoles: boolean;
  manageApiIntegration: boolean;
  viewAllTechnicalIssues: boolean;
  manageTechnicalIssues: boolean;
  canAccessHRPage: boolean;

  // ช่วยเช็คการปลดล็อกหน้า HR / เงินเดือน ด้วย Google ตามข้อ 3
  canAutoUnlockHRByGoogle: boolean;
  isExecutiveReadOnly: boolean;
  refreshPermissions: () => Promise<void>;
}

export function computePermissions(
  user: UserProfile | null | undefined,
  authState: LiveAuthRoleState
): PermissionsResult {
  const isLegacyAdmin = isUserAdmin(user);
  const {
    isHrAdminUnlocked,
    isGoogleAuthActive,
    authEmail,
    liveGoogleRole,
    extraApproveAdvance,
    loading,
  } = authState;

  const userStoreEmail = (user?.email || '').trim().toLowerCase();
  const isMatchingGoogleUser = Boolean(
    user &&
      user.authMethod === 'google' &&
      isGoogleAuthActive &&
      userStoreEmail &&
      authEmail &&
      userStoreEmail === authEmail
  );

  // ถ้ามี user ล็อกอินอยู่ใน store (เช่น ล็อกอินด้วย PIN หรือเป็นคนละบัญชี) แต่มี Google session ของคนอื่นค้างอยู่ใน Firebase Auth
  // ให้สั่ง signOut ของ Google session นั้นทิ้ง เพื่อไม่ให้ฐานข้อมูลเห็นเป็นคนนั้น
  if (user && isGoogleAuthActive && !isMatchingGoogleUser) {
    signOutMismatchedGoogleSessionOnce();
  }

  const resolvedGoogleRole: SystemRole =
    isMatchingGoogleUser && isHrAdminEmail(authEmail) ? 'super' : liveGoogleRole;

  // ห้ามเชื่อ user.systemRole ใน localStorage: ใช้ liveGoogleRole ได้เฉพาะเมื่อ user.authMethod === 'google' และอีเมลตรงกับ authEmail เท่านั้น
  const liveRole: SystemRole = isHrAdminUnlocked
    ? 'super'
    : isMatchingGoogleUser
    ? resolvedGoogleRole
    : 'employee';

  const effectiveSystemRole: SystemRole = isHrAdminUnlocked
    ? 'super'
    : isMatchingGoogleUser
    ? resolvedGoogleRole
    : isLegacyAdmin
    ? 'super'
    : 'employee';

  const can = (allowedRoles: readonly SystemRole[]): boolean => {
    if (isLegacyAdmin || isHrAdminUnlocked) return true;
    return allowedRoles.includes(liveRole);
  };

  // 1. viewAdminDashboard (แดชบอร์ดภาพรวม): supervisor, hr, executive(ดูอย่างเดียว), super
  const viewAdminDashboard = can(PERMISSION_RULES.viewAdminDashboard.roles);

  // 2. manageCases (ลบ/โอน/แก้เคสใน Queue, CreditCheckDutyStation, AdminDashboard): supervisor, super
  const manageCases = can(PERMISSION_RULES.manageCases.roles);

  // 3. approveOT + แก้วันที่ OT + ตารางกะ: supervisor, hr, super; executive ดูได้แต่ไม่มีปุ่มอนุมัติ/แก้
  const viewOTAdmin = can(PERMISSION_RULES.viewOTAdmin.roles);
  const approveOT = can(PERMISSION_RULES.approveOT.roles);
  const viewShiftsAdmin = can(PERMISSION_RULES.viewShiftsAdmin.roles);
  const manageShifts = can(PERMISSION_RULES.manageShifts.roles);

  // 4. approveAdvance + แนบสลิปโอน: hr, super หรือสิทธิ์พิเศษรายคน (approveAdvance); executive ดูอย่างเดียว
  const hasExtraAdvance = isMatchingGoogleUser && Boolean(extraApproveAdvance);
  const viewAdvanceAdmin = can(PERMISSION_RULES.viewAdvanceAdmin.roles) || hasExtraAdvance;
  const approveAdvance = can(PERMISSION_RULES.approveAdvance.roles) || hasExtraAdvance;

  // 4.5 ลางาน: supervisor, hr, super อนุมัติ/ยกเลิกได้; executive ดูอย่างเดียว
  const viewAllLeave = can(PERMISSION_RULES.viewAllLeave.roles);
  const approveLeave = can(PERMISSION_RULES.approveLeave.roles);

  // 5. viewHRPrivate / payroll / 50 ทวิ / สรุปรายปี: hr, super เขียนได้; executive ดูอย่างเดียว ไม่มีปุ่มบันทึก/ยืนยัน/ลบ
  const viewHRPrivate = can(PERMISSION_RULES.viewHRPrivate.roles);
  const editHRPrivate = can(PERMISSION_RULES.editHRPrivate.roles);

  // 6. manageUsers (แท็บจัดการพนักงาน, UserManagementModal, อนุมัติผู้สมัคร, รีเซ็ตรหัส, EmployeeQRModal ส่วนแอดมิน, ChangePasswordModal ส่วนแอดมิน): hr, super
  const manageUsers = can(PERMISSION_RULES.manageUsers.roles);

  // 7. manageRoles (/roles) และ AdminApiIntegration (API key): super เท่านั้น
  const manageRoles = can(PERMISSION_RULES.manageRoles.roles);
  const manageApiIntegration = can(PERMISSION_RULES.manageApiIntegration.roles);

  // 8. TechnicalIssueModal ส่วนแอดมิน (บันทึกแอดมิน/เปลี่ยนสถานะ): supervisor, super
  const viewAllTechnicalIssues = can(PERMISSION_RULES.viewAllTechnicalIssues.roles);
  const manageTechnicalIssues = can(PERMISSION_RULES.manageTechnicalIssues.roles);

  // 9. HRPage: เข้าได้ถ้ามีสิทธิ์อย่างน้อย 1 แท็บ
  const canAccessHRPage =
    viewHRPrivate || viewShiftsAdmin || viewOTAdmin || viewAdvanceAdmin || viewAllLeave || manageUsers;

  // ข้อ 3: คนที่เข้าด้วย Google (user.authMethod === 'google' และอีเมลตรงกับ authEmail) และมีสิทธิ์ hr, super หรือ executive ให้ปลดล็อกหน้า HR/เงินเดือนได้โดยไม่ต้องใส่รหัสผ่านแอดมิน
  const canAutoUnlockHRByGoogle =
    isMatchingGoogleUser &&
    (resolvedGoogleRole === 'hr' ||
      resolvedGoogleRole === 'super' ||
      resolvedGoogleRole === 'executive');

  const isExecutiveReadOnly =
    !isLegacyAdmin && !isHrAdminUnlocked && liveRole === 'executive';

  return {
    loading,
    isLegacyAdmin,
    isHrAdminUnlocked,
    isGoogleAuthActive,
    authEmail,
    liveRole,
    effectiveSystemRole,
    can,
    viewAdminDashboard,
    manageCases,
    viewOTAdmin,
    approveOT,
    viewShiftsAdmin,
    manageShifts,
    viewAdvanceAdmin,
    approveAdvance,
    viewAllLeave,
    approveLeave,
    viewHRPrivate,
    editHRPrivate,
    manageUsers,
    manageRoles,
    manageApiIntegration,
    viewAllTechnicalIssues,
    manageTechnicalIssues,
    canAccessHRPage,
    canAutoUnlockHRByGoogle,
    isExecutiveReadOnly,
    refreshPermissions: () => refreshLiveAuthRole(auth.currentUser),
  };
}

/**
 * สำหรับเรียกเช็คสิทธิ์นอก React Component (เช่น ใน useStore actions)
 */
export function getCurrentPermissions(user?: UserProfile | null): PermissionsResult {
  ensureAuthRoleSubscription();
  const resolvedUser = user !== undefined ? user : useStore.getState().user;
  return computePermissions(resolvedUser, currentState);
}

/**
 * React Hook สำหรับเช็คสิทธิ์สดจาก Firebase Auth (Google) + user_roles/{email} + แอดมินเดิม
 */
export function usePermissions(): PermissionsResult {
  ensureAuthRoleSubscription();
  const user = useStore((s) => s.user);
  const [authState, setAuthState] = useState<LiveAuthRoleState>(currentState);

  useEffect(() => {
    ensureAuthRoleSubscription();
    setAuthState(currentState);
    const listener = (nextState: LiveAuthRoleState) => {
      setAuthState(nextState);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return computePermissions(user, authState);
}
