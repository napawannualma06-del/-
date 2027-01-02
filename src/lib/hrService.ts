import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
  reauthenticateWithPopup,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User as FirebaseAuthUser,
} from 'firebase/auth';
import { ANIMAL_LIST } from '../components/AnimalAvatar';
import { auth, db } from './firebase';
import {
  AccessRequestDoc,
  AccessRequestStatus,
  ConfigurablePermissionKey,
  ConfigurableSystemRole,
  EmployeeLoginDoc,
  EmployeeSelfSubmittedFields,
  HRPrivateData,
  HRProfile,
  HRProfilesDoc,
  ProfileMaskedSummary,
  ProfileRequestDoc,
  ProfileStatusDoc,
  RoleAuditDoc,
  RolePermissionsConfigDoc,
  RolePermissionsMatrix,
  SystemRole,
  UserPermissionDoc,
  UserRoleDoc,
} from '../types';

export const DEFAULT_PROBATION_DAYS = 119;
export const DEFAULT_SSO_RATE_PERCENT = 5;
export const DEFAULT_SSO_CAP_AMOUNT = 875;
export const HR_PRIVATE_IDLE_TIMEOUT_MS = 60 * 60 * 1000; // 1 ชั่วโมง (เดิม 15 นาที)

export function getDefaultHRProfile(fallbackName = ''): HRProfile {
  return {
    fullName: fallbackName,
    nickname: '',
    position: '',
    startDate: '',
    probationDays: DEFAULT_PROBATION_DAYS,
    probationEndDate: '',
    probationStatus: 'probation',
    notEmployee: false,
    employeeCode: '',
  };
}

/**
 * คืนวันที่ปัจจุบันตามเวลาท้องถิ่นในรูปแบบ YYYY-MM-DD (ห้ามใช้ toISOString เพื่อกันเขตเวลาเพี้ยน)
 */
export function getLocalTodayYMD(nowDate: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${nowDate.getFullYear()}-${pad(nowDate.getMonth() + 1)}-${pad(nowDate.getDate())}`;
}

/**
 * ตรวจสอบว่าพนักงานลาออกก่อนวันที่ dateStr (YYYY-MM-DD) หรือไม่
 * - คืนค่า true เมื่อ lastWorkingDate มีรูปแบบ YYYY-MM-DD และ lastWorkingDate < dateStr
 * - ถ้าไม่มี lastWorkingDate หรือรูปแบบไม่ถูกต้อง หรือ lastWorkingDate >= dateStr คืนค่า false
 */
export function isResignedBefore(
  profile: Partial<HRProfile> | null | undefined,
  dateStr: string
): boolean {
  const last = (profile?.lastWorkingDate || '').trim();
  const target = (dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(last)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) return false;
  return last < target;
}

export interface EmployeeCodeAssignmentPreviewItem {
  uid: string;
  name: string;
  fullName: string;
  startDate: string;
  assignedCode: string;
}

export interface EmployeeCodeSkippedItem {
  uid: string;
  name: string;
  fullName: string;
}

export interface EmployeeCodePlanResult {
  prefix: string;
  maxExistingNumber: number;
  assignments: EmployeeCodeAssignmentPreviewItem[];
  missingStartDate: EmployeeCodeSkippedItem[];
  alreadyAssignedCount: number;
}

/**
 * คำนวณแผนการออกรหัสพนักงานเรียงตามอายุงาน (วันเริ่มงานเก่า -> ใหม่, ถ้าวันเริ่มงานเท่ากันเรียงตามชื่อ)
 * - คัดเฉพาะคนที่ notEmployee === false และยังไม่มี employeeCode
 * - คนที่ยังไม่มี startDate ข้ามไปและรวมรายชื่อแจ้งเตือน
 * - เลขถัดไป = เลขสูงสุดที่มีอยู่ + 1 เติม 0 ให้ครบ 3 หลัก เช่น TDE-001
 */
export function buildEmployeeCodeAssignmentPlan(
  employees: Array<{ uid: string; name: string }>,
  profiles: Record<string, HRProfile>,
  rawPrefix = 'TDE'
): EmployeeCodePlanResult {
  const cleanPrefix = (rawPrefix || 'TDE').trim() || 'TDE';

  let maxExistingNumber = 0;
  Object.values(profiles).forEach((prof) => {
    const code = (prof?.employeeCode || '').trim();
    if (!code) return;
    const match = code.match(/(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (Number.isFinite(num) && num > maxExistingNumber) {
        maxExistingNumber = num;
      }
    }
  });

  const eligible: Array<{
    uid: string;
    name: string;
    fullName: string;
    sortName: string;
    startDate: string;
  }> = [];
  const missingStartDate: EmployeeCodeSkippedItem[] = [];
  let alreadyAssignedCount = 0;

  employees.forEach((emp) => {
    const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
    if (p.notEmployee) return;

    const existingCode = (p.employeeCode || '').trim();
    if (existingCode) {
      alreadyAssignedCount += 1;
      return;
    }

    const startDate = (p.startDate || '').trim();
    const displayFullName = (p.fullName || '').trim() || emp.name;
    if (!startDate) {
      missingStartDate.push({
        uid: emp.uid,
        name: emp.name,
        fullName: displayFullName,
      });
      return;
    }

    eligible.push({
      uid: emp.uid,
      name: emp.name,
      fullName: displayFullName,
      sortName: displayFullName,
      startDate,
    });
  });

  eligible.sort((a, b) => {
    const dateCmp = a.startDate.localeCompare(b.startDate);
    if (dateCmp !== 0) return dateCmp;
    return a.sortName.localeCompare(b.sortName, 'th');
  });

  const assignments: EmployeeCodeAssignmentPreviewItem[] = eligible.map((item, idx) => {
    const nextNum = maxExistingNumber + idx + 1;
    const assignedCode = `${cleanPrefix}-${String(nextNum).padStart(3, '0')}`;
    return {
      uid: item.uid,
      name: item.name,
      fullName: item.fullName,
      startDate: item.startDate,
      assignedCode,
    };
  });

  return {
    prefix: cleanPrefix,
    maxExistingNumber,
    assignments,
    missingStartDate,
    alreadyAssignedCount,
  };
}

/**
 * บันทึกรหัสพนักงานที่ออกใหม่ทั้งหมดพร้อมกันด้วย writeBatch
 */
export async function batchSaveAssignedEmployeeCodes(
  currentProfiles: Record<string, HRProfile>,
  assignments: EmployeeCodeAssignmentPreviewItem[],
  employeesMap: Record<string, { uid: string; name: string }>,
  updatedBy: string
): Promise<Record<string, HRProfile>> {
  const nextProfiles: Record<string, HRProfile> = { ...currentProfiles };

  assignments.forEach((item) => {
    const fallbackName = employeesMap[item.uid]?.name || item.name;
    const base = nextProfiles[item.uid] || getDefaultHRProfile(fallbackName);
    nextProfiles[item.uid] = {
      ...base,
      employeeCode: item.assignedCode,
    };
  });

  const batch = writeBatch(db);
  const hrProfilesRef = doc(db, 'system_settings', 'hr_profiles');
  batch.set(
    hrProfilesRef,
    {
      profiles: nextProfiles,
      linkedGmails: deleteField(),
      updatedAt: Date.now(),
      updatedBy,
    },
    { mergeFields: ['profiles', 'updatedAt', 'updatedBy', 'linkedGmails'] }
  );
  await batch.commit();

  return nextProfiles;
}

/**
 * โหลดข้อมูลพื้นฐานพนักงานจาก system_settings/hr_profiles ครั้งเดียวด้วย getDoc
 * ถ้ายังไม่มีเอกสาร (ครั้งแรก) จะคืนค่า { profiles: {}, allowPinLogin: true }
 * ถ้าเกิด error ในการดึงข้อมูล จะ throw ออกไปเพื่อให้หน้าจอแสดงข้อความแจ้งเตือนและปิดปุ่มบันทึก
 */
export async function fetchHRProfiles(): Promise<HRProfilesDoc> {
  try {
    const snap = await getDoc(doc(db, 'system_settings', 'hr_profiles'));
    if (snap.exists()) {
      const data = snap.data() as HRProfilesDoc;
      return {
        profiles: data.profiles && typeof data.profiles === 'object' ? data.profiles : {},
        allowPinLogin: typeof data.allowPinLogin === 'boolean' ? data.allowPinLogin : true,
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
    }
    return { profiles: {}, allowPinLogin: true };
  } catch (err) {
    console.error('Error fetching HR profiles:', err);
    throw err;
  }
}

/**
 * บันทึกข้อมูลพื้นฐานพนักงานลง system_settings/hr_profiles
 */
export async function saveHRProfiles(
  profiles: Record<string, HRProfile>,
  updatedBy: string
): Promise<void> {
  const cleanProfiles: Record<string, HRProfile> = {};
  Object.entries(profiles).forEach(([uid, prof]) => {
    if (!prof || typeof prof !== 'object') return;
    const entry: Record<string, any> = {};
    Object.entries(prof).forEach(([k, v]) => {
      if (v === undefined) return;
      if (k === 'lastWorkingDate' && (typeof v !== 'string' || !v.trim())) return;
      entry[k] = k === 'lastWorkingDate' && typeof v === 'string' ? v.trim() : v;
    });
    cleanProfiles[uid] = entry as HRProfile;
  });

  await setDoc(
    doc(db, 'system_settings', 'hr_profiles'),
    {
      profiles: cleanProfiles,
      linkedGmails: deleteField(),
      updatedAt: Date.now(),
      updatedBy,
    },
    { mergeFields: ['profiles', 'updatedAt', 'updatedBy', 'linkedGmails'] }
  );
}

/**
 * บันทึกสวิตช์ "อนุญาตให้พนักงานเข้าด้วย PIN" ลงใน system_settings/hr_profiles
 */
export async function saveAllowPinLoginSetting(
  allowPinLogin: boolean,
  updatedBy: string
): Promise<void> {
  await setDoc(
    doc(db, 'system_settings', 'hr_profiles'),
    {
      allowPinLogin,
      linkedGmails: deleteField(),
      updatedAt: Date.now(),
      updatedBy,
    },
    { merge: true }
  );
}

/**
 * คำนวณวันผ่านโปรอัตโนมัติ = วันเริ่มงาน (YYYY-MM-DD) + probationDays
 */
export function calculateProbationEndDate(
  startDateStr: string,
  probationDays: number = DEFAULT_PROBATION_DAYS
): string {
  if (!startDateStr) return '';
  const parts = startDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '';

  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (isNaN(d.getTime())) return '';

  const daysToAdd = Number.isFinite(probationDays) ? probationDays : DEFAULT_PROBATION_DAYS;
  d.setDate(d.getDate() + daysToAdd);

  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * คำนวณอายุงาน (ปี เดือน วัน) จากวันเริ่มงานถึงปัจจุบัน
 */
export function calculateTenureText(startDateStr: string, nowDate = new Date()): string {
  if (!startDateStr) return '-';
  const parts = startDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '-';

  const start = new Date(parts[0], parts[1] - 1, parts[2]);
  const today = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());

  if (isNaN(start.getTime())) return '-';
  if (start > today) {
    return '0 ปี 0 เดือน 0 วัน';
  }

  let years = today.getFullYear() - start.getFullYear();
  let months = today.getMonth() - start.getMonth();
  let days = today.getDate() - start.getDate();

  if (days < 0) {
    months -= 1;
    // จำนวนวันของเดือนก่อนหน้าของ today
    const prevMonthLastDay = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
    days += prevMonthLastDay;
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  return `${years} ปี ${months} เดือน ${days} วัน`;
}

export interface ProbationBadgeInfo {
  key: 'passed' | 'completed_pending' | 'near' | 'probation';
  label: string;
  badgeClass: string;
  daysLeft?: number;
}

/**
 * ประเมินป้ายสถานะการทดลองงาน:
 * - "ผ่านโปรแล้ว" เมื่อ probationStatus === 'passed'
 * - "ครบโปรแล้ว รอยืนยัน" เมื่อเลยวันผ่านโปรแต่ยังไม่กดยืนยันผ่านโปร
 * - "ใกล้ครบโปร (เหลือ X วัน)" เมื่อเหลือไม่เกิน 15 วัน (0..15 วัน)
 * - "ทดลองงาน" เมื่ออยู่ในช่วงทดลองงานปกติ
 */
export function getProbationBadgeInfo(
  profile?: Partial<HRProfile>,
  nowDate = new Date()
): ProbationBadgeInfo {
  if (profile?.probationStatus === 'passed') {
    return {
      key: 'passed',
      label: 'ผ่านโปรแล้ว',
      badgeClass:
        'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
    };
  }

  const endDateStr = profile?.probationEndDate;
  if (endDateStr) {
    const parts = endDateStr.split('-').map(Number);
    if (parts.length === 3 && !parts.some(isNaN)) {
      const endObj = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
      const todayObj = new Date(
        nowDate.getFullYear(),
        nowDate.getMonth(),
        nowDate.getDate(),
        0,
        0,
        0,
        0
      );
      const diffMs = endObj.getTime() - todayObj.getTime();
      const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));

      if (diffDays < 0) {
        return {
          key: 'completed_pending',
          label: 'ครบโปรแล้ว รอยืนยัน',
          badgeClass:
            'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
          daysLeft: diffDays,
        };
      }

      if (diffDays <= 15) {
        return {
          key: 'near',
          label: `ใกล้ครบโปร (เหลือ ${diffDays} วัน)`,
          badgeClass:
            'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
          daysLeft: diffDays,
        };
      }
    }
  }

  return {
    key: 'probation',
    label: 'ทดลองงาน',
    badgeClass:
      'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
  };
}

/**
 * ส่งออกข้อมูลพื้นฐานพนักงานเป็นไฟล์ Excel CSV (UTF-8 BOM)
 */
export function exportHRProfilesToCsv(
  employees: Array<{ uid: string; name: string; username?: string }>,
  profiles: Record<string, HRProfile>
): void {
  const headers = [
    'ชื่อในระบบ',
    'Username',
    'ชื่อ-นามสกุลจริง',
    'ชื่อเล่น',
    'ตำแหน่ง',
    'วันเริ่มงาน',
    'อายุงาน',
    'จำนวนวันทดลองงาน',
    'วันผ่านโปร',
    'สถานะโปร',
  ];

  const escapeCsv = (val: string | number | undefined | null) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return `"${str}"`;
  };

  const rows = employees.map((emp) => {
    const p = profiles[emp.uid] || getDefaultHRProfile(emp.name);
    const tenure = calculateTenureText(p.startDate);
    const badge = getProbationBadgeInfo(p);

    return [
      escapeCsv(emp.name),
      escapeCsv(emp.username ? `@${emp.username}` : '-'),
      escapeCsv(p.fullName || '-'),
      escapeCsv(p.nickname || '-'),
      escapeCsv(p.position || '-'),
      escapeCsv(p.startDate || '-'),
      escapeCsv(tenure),
      escapeCsv(p.probationDays ?? DEFAULT_PROBATION_DAYS),
      escapeCsv(p.probationEndDate || '-'),
      escapeCsv(badge.label),
    ];
  });

  const BOM = '\uFEFF';
  const csvContent = BOM + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');

  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  const dateTag = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `HR_Employees_${dateTag}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ===============================================================
// HR Confidential Private Data Operations (hr_private/{employeeId})
// ===============================================================

export function getDefaultHRPrivateData(fallbackAccountName = ''): HRPrivateData {
  return {
    bankName: '',
    accountNumber: '',
    accountName: fallbackAccountName,
    salary: 0,
    ssoNumber: '',
    ssoStatus: 'enrolled',
    ssoRatePercent: DEFAULT_SSO_RATE_PERCENT,
    ssoCapAmount: DEFAULT_SSO_CAP_AMOUNT,
    address: '',
    title: '',
    firstNameTh: '',
    lastNameTh: '',
    firstNameEn: '',
    lastNameEn: '',
    birthDate: '',
    maritalStatus: '',
    idCardExpiry: '',
    currentAddress: '',
    phone: '',
    email: '',
    lineId: '',
    emergencyName: '',
    emergencyRelation: '',
    emergencyPhone: '',
    ssoHospital: '',
    hadSsoBefore: '',
    spouseHasIncome: '',
    childrenCount: 0,
    parentsSupportedCount: 0,
    lifeInsurancePerYear: 0,
    healthInsurancePerYear: 0,
    educationLevel: '',
    educationInstitute: '',
  };
}

/**
 * โหลดข้อมูลลับ HR รายบุคคลจาก hr_private/{employeeId} ด้วย getDoc ครั้งเดียว
 * ห้ามดึงทั้ง collection
 * ถ้ายังไม่มีเอกสาร จะคืนค่าเริ่มต้น
 * ถ้าไม่มีสิทธิ์หรือโหลดไม่สำเร็จ จะ throw error ออกไปเพื่อให้แสดงข้อความและปิดปุ่มบันทึก
 */
export async function fetchHRPrivateEmployee(
  employeeId: string,
  fallbackAccountName = ''
): Promise<HRPrivateData> {
  try {
    const snap = await getDoc(doc(db, 'hr_private', employeeId));
    if (snap.exists()) {
      const data = snap.data() as Partial<HRPrivateData>;
      return {
        bankName: data.bankName ?? '',
        accountNumber: data.accountNumber ?? '',
        accountName: data.accountName ?? fallbackAccountName,
        salary: typeof data.salary === 'number' ? data.salary : Number(data.salary) || 0,
        ssoNumber: data.ssoNumber ?? '',
        ssoStatus: data.ssoStatus === 'not_enrolled' ? 'not_enrolled' : 'enrolled',
        ssoRatePercent:
          typeof data.ssoRatePercent === 'number'
            ? data.ssoRatePercent
            : DEFAULT_SSO_RATE_PERCENT,
        ssoCapAmount:
          typeof data.ssoCapAmount === 'number'
            ? data.ssoCapAmount
            : DEFAULT_SSO_CAP_AMOUNT,
        address: typeof data.address === 'string' ? data.address : '',
        title: typeof data.title === 'string' ? data.title : '',
        firstNameTh: typeof data.firstNameTh === 'string' ? data.firstNameTh : '',
        lastNameTh: typeof data.lastNameTh === 'string' ? data.lastNameTh : '',
        firstNameEn: typeof data.firstNameEn === 'string' ? data.firstNameEn : '',
        lastNameEn: typeof data.lastNameEn === 'string' ? data.lastNameEn : '',
        birthDate: typeof data.birthDate === 'string' ? data.birthDate : '',
        maritalStatus: typeof data.maritalStatus === 'string' ? data.maritalStatus : '',
        idCardExpiry: typeof data.idCardExpiry === 'string' ? data.idCardExpiry : '',
        currentAddress: typeof data.currentAddress === 'string' ? data.currentAddress : '',
        phone: typeof data.phone === 'string' ? data.phone : '',
        email: typeof data.email === 'string' ? data.email : '',
        lineId: typeof data.lineId === 'string' ? data.lineId : '',
        emergencyName: typeof data.emergencyName === 'string' ? data.emergencyName : '',
        emergencyRelation: typeof data.emergencyRelation === 'string' ? data.emergencyRelation : '',
        emergencyPhone: typeof data.emergencyPhone === 'string' ? data.emergencyPhone : '',
        ssoHospital: typeof data.ssoHospital === 'string' ? data.ssoHospital : '',
        hadSsoBefore: typeof data.hadSsoBefore === 'string' ? data.hadSsoBefore : '',
        spouseHasIncome: typeof data.spouseHasIncome === 'string' ? data.spouseHasIncome : '',
        childrenCount:
          typeof data.childrenCount === 'number'
            ? data.childrenCount
            : Number(data.childrenCount) || 0,
        parentsSupportedCount:
          typeof data.parentsSupportedCount === 'number'
            ? data.parentsSupportedCount
            : Number(data.parentsSupportedCount) || 0,
        lifeInsurancePerYear:
          typeof data.lifeInsurancePerYear === 'number'
            ? data.lifeInsurancePerYear
            : Number(data.lifeInsurancePerYear) || 0,
        healthInsurancePerYear:
          typeof data.healthInsurancePerYear === 'number'
            ? data.healthInsurancePerYear
            : Number(data.healthInsurancePerYear) || 0,
        educationLevel: typeof data.educationLevel === 'string' ? data.educationLevel : '',
        educationInstitute:
          typeof data.educationInstitute === 'string' ? data.educationInstitute : '',
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
    }
    return getDefaultHRPrivateData(fallbackAccountName);
  } catch (err) {
    console.error(`Error fetching hr_private/${employeeId}:`, err);
    throw err;
  }
}

/**
 * บันทึกข้อมูลลับ HR รายบุคคลลงใน hr_private/{employeeId} เท่านั้น
 * ห้ามบันทึกไว้ใน system_settings หรือ collection อื่นเด็ดขาด
 */
export async function saveHRPrivateEmployee(
  employeeId: string,
  data: HRPrivateData,
  updatedBy: string
): Promise<void> {
  const payload: HRPrivateData = {
    bankName: (data.bankName || '').trim(),
    accountNumber: (data.accountNumber || '').trim(),
    accountName: (data.accountName || '').trim(),
    salary: Number(data.salary) || 0,
    ssoNumber: (data.ssoNumber || '').trim(),
    ssoStatus: data.ssoStatus === 'not_enrolled' ? 'not_enrolled' : 'enrolled',
    ssoRatePercent:
      Number.isFinite(Number(data.ssoRatePercent)) && Number(data.ssoRatePercent) >= 0
        ? Number(data.ssoRatePercent)
        : DEFAULT_SSO_RATE_PERCENT,
    ssoCapAmount:
      Number.isFinite(Number(data.ssoCapAmount)) && Number(data.ssoCapAmount) >= 0
        ? Number(data.ssoCapAmount)
        : DEFAULT_SSO_CAP_AMOUNT,
    address: (data.address || '').trim(),
    title: (data.title || '').trim(),
    firstNameTh: (data.firstNameTh || '').trim(),
    lastNameTh: (data.lastNameTh || '').trim(),
    firstNameEn: (data.firstNameEn || '').trim(),
    lastNameEn: (data.lastNameEn || '').trim(),
    birthDate: (data.birthDate || '').trim(),
    maritalStatus: (data.maritalStatus || '').trim(),
    idCardExpiry: (data.idCardExpiry || '').trim(),
    currentAddress: (data.currentAddress || '').trim(),
    phone: (data.phone || '').trim(),
    email: (data.email || '').trim(),
    lineId: (data.lineId || '').trim(),
    emergencyName: (data.emergencyName || '').trim(),
    emergencyRelation: (data.emergencyRelation || '').trim(),
    emergencyPhone: (data.emergencyPhone || '').trim(),
    ssoHospital: (data.ssoHospital || '').trim(),
    hadSsoBefore: (data.hadSsoBefore || '').trim(),
    spouseHasIncome: (data.spouseHasIncome || '').trim(),
    childrenCount: Math.max(0, Math.floor(Number(data.childrenCount) || 0)),
    parentsSupportedCount: Math.min(
      4,
      Math.max(0, Math.floor(Number(data.parentsSupportedCount) || 0))
    ),
    lifeInsurancePerYear: Math.max(0, Number(data.lifeInsurancePerYear) || 0),
    healthInsurancePerYear: Math.max(0, Number(data.healthInsurancePerYear) || 0),
    educationLevel: (data.educationLevel || '').trim(),
    educationInstitute: (data.educationInstitute || '').trim(),
    updatedAt: Date.now(),
    updatedBy,
  };

  await setDoc(doc(db, 'hr_private', employeeId), payload);
}

/**
 * คำนวณยอดหักประกันสังคมต่อเดือน = min(salary × % ÷ 100, เพดาน)
 */
export function calculateMonthlySSODeduction(
  salary: number,
  ratePercent: number = DEFAULT_SSO_RATE_PERCENT,
  capAmount: number = DEFAULT_SSO_CAP_AMOUNT
): number {
  const cleanSalary = Math.max(0, Number(salary) || 0);
  const cleanRate = Math.max(0, Number(ratePercent) || 0);
  const cleanCap = Math.max(0, Number(capAmount) || 0);

  const raw = (cleanSalary * cleanRate) / 100;
  const result = Math.min(raw, cleanCap);
  return Math.round(result * 100) / 100;
}

/**
 * ซ่อนตัวเลขบางส่วนของเลขบัญชีหรือเลขประกันสังคม เช่น xxx-x-x1234-x
 */
export function maskSensitiveNumber(rawValue: string): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return '-';

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length === 10) {
    // รูปแบบเลขบัญชีธนาคาร 10 หลัก: xxx-x-x1234-x
    const visible4 = digitsOnly.slice(5, 9);
    return `xxx-x-x${visible4}-x`;
  }

  if (digitsOnly.length === 13) {
    // รูปแบบเลขประกันสังคม / เลขบัตร 13 หลัก: x-xxxx-x1234-xx-x
    const visible4 = digitsOnly.slice(6, 10);
    return `x-xxxx-x${visible4}-xx-x`;
  }

  if (trimmed.length <= 4) {
    return 'xxxx';
  }

  // กรณีความยาวอื่นๆ แสดงเฉพาะ 4 ตัวท้ายหรือก่อนตัวสุดท้าย
  const last4 = trimmed.slice(-4);
  return `${'x'.repeat(Math.max(3, trimmed.length - 4))}${last4}`;
}

/**
 * ยืนยันตัวตนแอดมิน HR ด้วยอีเมลและรหัสผ่านผ่าน Firebase Auth (ไม่จำรหัสผ่านไว้ในเครื่อง)
 */
export async function signInHrAdminEmail(
  email: string,
  password: string
): Promise<FirebaseAuthUser> {
  // ใช้ inMemoryPersistence เพื่อไม่ให้จำสถานะล็อกอินอีเมลค้างในเครื่อง
  try {
    await setPersistence(auth, inMemoryPersistence);
  } catch {
    // fallback if persistence change is restricted
  }
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

/**
 * ล็อกข้อมูลลับและออกจากระบบอีเมลทันที พร้อมคืนค่าการเชื่อมต่อปกติของแอป
 * (หากล็อกอินหลักด้วย Google จะล็อกเฉพาะหน้าจอข้อมูลลับโดยไม่ signOut บัญชี Google หลัก)
 */
export async function lockHrAdminEmailSession(): Promise<void> {
  if (
    auth.currentUser &&
    isEmployeeGoogleAuthUser(auth.currentUser) &&
    !isHrAdminAuthUser(auth.currentUser)
  ) {
    return;
  }
  try {
    await signOut(auth);
  } catch (err) {
    console.warn('Error signing out HR admin email session:', err);
  }
}

/**
 * ยืนยันตัวตนด้วย Google Popup (กดครั้งเดียว) สำหรับปลดล็อกข้อมูลลับหลังถูกล็อก 1 ชม.
 * บังคับว่าต้องเป็นอีเมลเดียวกับที่ล็อกอินอยู่ในระบบเท่านั้น ถ้าเป็นอีเมลอื่นจะปฏิเสธ
 */
export async function reverifyGoogleSessionForUnlock(expectedEmail: string): Promise<string> {
  const cleanExpected = (expectedEmail || '').trim().toLowerCase();
  if (!cleanExpected) {
    throw new Error('ไม่พบอีเมล Google ที่ล็อกอินอยู่ในระบบ');
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: 'select_account',
    login_hint: cleanExpected,
  });

  const currentFbUser = auth.currentUser;
  const currentFbEmail = (currentFbUser?.email || '').trim().toLowerCase();

  try {
    if (
      currentFbUser &&
      !currentFbUser.isAnonymous &&
      isEmployeeGoogleAuthUser(currentFbUser) &&
      currentFbEmail === cleanExpected
    ) {
      const cred = await reauthenticateWithPopup(currentFbUser, provider);
      const verifiedEmail = (cred.user.email || '').trim().toLowerCase();
      if (verifiedEmail !== cleanExpected) {
        throw new Error(
          `อีเมลที่เลือก (${verifiedEmail || '-'}) ไม่ตรงกับบัญชีที่ล็อกอินอยู่ (${cleanExpected})`
        );
      }
      return verifiedEmail;
    }

    const cred = await signInWithPopup(auth, provider);
    const verifiedEmail = (cred.user.email || '').trim().toLowerCase();
    if (verifiedEmail !== cleanExpected) {
      throw new Error(
        `อีเมลที่เลือก (${verifiedEmail || '-'}) ไม่ตรงกับบัญชีที่ล็อกอินอยู่ (${cleanExpected})`
      );
    }
    return verifiedEmail;
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'auth/user-mismatch') {
      throw new Error(`กรุณาเลือกบัญชี Google อีเมลเดิมที่ล็อกอินอยู่ (${cleanExpected}) เท่านั้น`);
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('ยกเลิกการยืนยันตัวตนด้วย Google');
    }
    throw err;
  }
}

// ===============================================================
// Employee Self-Service Profile Requests & Masked Status Operations
// ===============================================================

/**
 * ปิดบังเบอร์โทรศัพท์ให้เห็นเฉพาะ 4 ตัวท้าย เช่น xxx-xxx-1234
 */
export function maskPhoneLast4(rawPhone?: string): string {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return '-';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 4) return 'xxxx';
  const last4 = digits.slice(-4);
  return `xxx-xxx-${last4}`;
}

/**
 * ตรวจสูตรเลขบัตรประชาชน 13 หลักของไทย
 */
export function validateThaiIdCard13Digits(raw?: string): boolean {
  if (!raw) return false;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length !== 13) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += parseInt(digits.charAt(i), 10) * (13 - i);
  }
  const checkDigit = (11 - (sum % 11)) % 10;
  return checkDigit === parseInt(digits.charAt(12), 10);
}

/**
 * สร้างข้อมูลแบบปิดบัง (maskedSummary) สำหรับเก็บใน profile_status/{employeeId}
 * ห้ามเก็บข้อมูลลับแบบเต็มลงใน profile_status เด็ดขาด
 */
export function buildMaskedSummaryFromHRPrivateAndProfile(
  priv: Partial<HRPrivateData>,
  profile?: Partial<HRProfile>
): ProfileMaskedSummary {
  const hasAddress = Boolean(priv.address && String(priv.address).trim());
  const hasCurrentAddress = Boolean(priv.currentAddress && String(priv.currentAddress).trim());
  const hasEmergency = Boolean(
    (priv.emergencyName && String(priv.emergencyName).trim()) ||
      (priv.emergencyPhone && String(priv.emergencyPhone).trim())
  );
  const hasSsoSection = Boolean(
    (priv.ssoHospital && String(priv.ssoHospital).trim()) ||
      (priv.hadSsoBefore && String(priv.hadSsoBefore).trim())
  );
  const hasTaxSection = Boolean(
    (priv.spouseHasIncome && String(priv.spouseHasIncome).trim()) ||
      Number(priv.childrenCount) > 0 ||
      Number(priv.parentsSupportedCount) > 0 ||
      Number(priv.lifeInsurancePerYear) > 0 ||
      Number(priv.healthInsurancePerYear) > 0
  );
  const hasEducation = Boolean(
    (priv.educationLevel && String(priv.educationLevel).trim()) ||
      (priv.educationInstitute && String(priv.educationInstitute).trim())
  );

  return {
    title: (priv.title || '').trim(),
    firstNameTh: (priv.firstNameTh || '').trim(),
    lastNameTh: (priv.lastNameTh || '').trim(),
    firstNameEn: (priv.firstNameEn || '').trim(),
    lastNameEn: (priv.lastNameEn || '').trim(),
    nickname: (profile?.nickname || '').trim(),
    maritalStatus: (priv.maritalStatus || '').trim(),
    birthDateStatus: priv.birthDate && String(priv.birthDate).trim() ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    ssoNumberMasked:
      priv.ssoNumber && String(priv.ssoNumber).trim()
        ? maskSensitiveNumber(String(priv.ssoNumber))
        : '-',
    idCardExpiryStatus:
      priv.idCardExpiry && String(priv.idCardExpiry).trim() ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    phoneMasked:
      priv.phone && String(priv.phone).trim() ? maskPhoneLast4(String(priv.phone)) : '-',
    emailStatus: priv.email && String(priv.email).trim() ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    lineIdStatus: priv.lineId && String(priv.lineId).trim() ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    bankName: (priv.bankName || '').trim(),
    accountName: (priv.accountName || '').trim(),
    accountNumberMasked:
      priv.accountNumber && String(priv.accountNumber).trim()
        ? maskSensitiveNumber(String(priv.accountNumber))
        : '-',
    addressStatus: hasAddress ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    currentAddressStatus: hasCurrentAddress ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    emergencyStatus: hasEmergency ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    ssoSectionStatus: hasSsoSection ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    taxDeductionStatus: hasTaxSection ? 'กรอกแล้ว' : 'ยังไม่กรอก',
    educationStatus: hasEducation ? 'กรอกแล้ว' : 'ยังไม่กรอก',
  };
}

/**
 * สร้าง maskedSummary จากข้อมูลที่พนักงานส่งครั้งแรก (หรือผสานกับ maskedSummary เดิม)
 */
export function buildMaskedSummaryFromSubmittedFields(
  submitted: Partial<EmployeeSelfSubmittedFields>,
  existingSummary?: ProfileMaskedSummary
): ProfileMaskedSummary {
  const prev = existingSummary || {};

  const pickStr = (newVal: string | undefined, oldVal: string | undefined) =>
    newVal !== undefined && String(newVal).trim() !== '' ? String(newVal).trim() : oldVal || '';

  const hasNewTax =
    (submitted.spouseHasIncome && submitted.spouseHasIncome.trim() !== '') ||
    (submitted.childrenCount !== undefined && Number(submitted.childrenCount) >= 0) ||
    (submitted.parentsSupportedCount !== undefined && Number(submitted.parentsSupportedCount) >= 0) ||
    (submitted.lifeInsurancePerYear !== undefined && Number(submitted.lifeInsurancePerYear) >= 0) ||
    (submitted.healthInsurancePerYear !== undefined && Number(submitted.healthInsurancePerYear) >= 0);

  return {
    title: pickStr(submitted.title, prev.title),
    firstNameTh: pickStr(submitted.firstNameTh, prev.firstNameTh),
    lastNameTh: pickStr(submitted.lastNameTh, prev.lastNameTh),
    firstNameEn: pickStr(submitted.firstNameEn, prev.firstNameEn),
    lastNameEn: pickStr(submitted.lastNameEn, prev.lastNameEn),
    nickname: pickStr(submitted.nickname, prev.nickname),
    maritalStatus: pickStr(submitted.maritalStatus, prev.maritalStatus),
    birthDateStatus:
      submitted.birthDate && submitted.birthDate.trim()
        ? 'กรอกแล้ว'
        : prev.birthDateStatus || 'ยังไม่กรอก',
    ssoNumberMasked:
      submitted.ssoNumber && submitted.ssoNumber.trim()
        ? maskSensitiveNumber(submitted.ssoNumber)
        : prev.ssoNumberMasked || '-',
    idCardExpiryStatus:
      submitted.idCardExpiry && submitted.idCardExpiry.trim()
        ? 'กรอกแล้ว'
        : prev.idCardExpiryStatus || 'ยังไม่กรอก',
    phoneMasked:
      submitted.phone && submitted.phone.trim()
        ? maskPhoneLast4(submitted.phone)
        : prev.phoneMasked || '-',
    emailStatus:
      submitted.email && submitted.email.trim() ? 'กรอกแล้ว' : prev.emailStatus || 'ยังไม่กรอก',
    lineIdStatus:
      submitted.lineId && submitted.lineId.trim() ? 'กรอกแล้ว' : prev.lineIdStatus || 'ยังไม่กรอก',
    bankName: pickStr(submitted.bankName, prev.bankName),
    accountName: pickStr(submitted.accountName, prev.accountName),
    accountNumberMasked:
      submitted.accountNumber && submitted.accountNumber.trim()
        ? maskSensitiveNumber(submitted.accountNumber)
        : prev.accountNumberMasked || '-',
    addressStatus:
      submitted.address && submitted.address.trim()
        ? 'กรอกแล้ว'
        : prev.addressStatus || 'ยังไม่กรอก',
    currentAddressStatus:
      submitted.currentAddress && submitted.currentAddress.trim()
        ? 'กรอกแล้ว'
        : prev.currentAddressStatus || 'ยังไม่กรอก',
    emergencyStatus:
      (submitted.emergencyName && submitted.emergencyName.trim()) ||
      (submitted.emergencyPhone && submitted.emergencyPhone.trim())
        ? 'กรอกแล้ว'
        : prev.emergencyStatus || 'ยังไม่กรอก',
    ssoSectionStatus:
      (submitted.ssoHospital && submitted.ssoHospital.trim()) ||
      (submitted.hadSsoBefore && submitted.hadSsoBefore.trim())
        ? 'กรอกแล้ว'
        : prev.ssoSectionStatus || 'ยังไม่กรอก',
    taxDeductionStatus: hasNewTax ? 'กรอกแล้ว' : prev.taxDeductionStatus || 'ยังไม่กรอก',
    educationStatus:
      (submitted.educationLevel && submitted.educationLevel.trim()) ||
      (submitted.educationInstitute && submitted.educationInstitute.trim())
        ? 'กรอกแล้ว'
        : prev.educationStatus || 'ยังไม่กรอก',
  };
}

/**
 * อ่าน profile_status/{employeeId} ด้วย getDoc ครั้งเดียว
 * พนักงานเรียกได้ (ไม่อ่าน hr_private หรือ profile_requests)
 */
export async function fetchEmployeeProfileStatus(
  employeeId: string
): Promise<ProfileStatusDoc | null> {
  const snap = await getDoc(doc(db, 'profile_status', employeeId));
  if (!snap.exists()) return null;
  const data = snap.data() as ProfileStatusDoc;
  return {
    ...data,
    employeeId,
  };
}

/**
 * นับจำนวนคำขอแก้ไขข้อมูลที่รออนุมัติ (อ่านจาก profile_status ที่ lastStatus == 'pending')
 */
export async function fetchPendingProfileRequestsCount(): Promise<number> {
  try {
    const q = query(collection(db, 'profile_status'), where('lastStatus', '==', 'pending'));
    const snap = await getDocs(q);
    return snap.size;
  } catch (err) {
    console.warn('Error fetching pending profile_status count:', err);
    return 0;
  }
}

/**
 * พนักงานส่งข้อมูลตัวเอง (ครั้งแรก 'first_time' หรือ ขอแก้ไข 'edit')
 * สร้างเอกสารใน profile_requests และอัปเดต profile_status/{employeeId}
 */
export async function submitEmployeeProfileRequest(params: {
  employeeId: string;
  employeeName: string;
  isFirstTime: boolean;
  data: Partial<EmployeeSelfSubmittedFields>;
  existingStatus: ProfileStatusDoc | null;
}): Promise<ProfileStatusDoc> {
  const { employeeId, employeeName, isFirstTime, data, existingStatus } = params;
  const now = Date.now();

  const reqRef = doc(collection(db, 'profile_requests'));
  const reqType = isFirstTime ? 'first_time' : 'edit';
  const reqStatus = isFirstTime ? 'first_time' : 'pending';

  const requestPayload: ProfileRequestDoc = {
    id: reqRef.id,
    employeeId,
    employeeName,
    type: reqType,
    status: reqStatus,
    data,
    submittedAt: now,
    decidedAt: null,
    decidedBy: null,
    rejectReason: '',
  };

  await setDoc(reqRef, requestPayload);

  // สำหรับครั้งแรก: พนักงานเห็น "บันทึกแล้ว" ทันที และเห็น maskedSummary ของสิ่งที่กรอกทันที
  // สำหรับครั้งที่ 2 ขึ้นไป ('edit'): สถานะ 'pending' รอแอดมินอนุมัติ (คง maskedSummary เดิมไว้จนกว่าแอดมินจะอนุมัติ)
  const nextMaskedSummary = isFirstTime
    ? buildMaskedSummaryFromSubmittedFields(data, existingStatus?.maskedSummary)
    : existingStatus?.maskedSummary || buildMaskedSummaryFromSubmittedFields(data);

  const statusPayload: ProfileStatusDoc = {
    employeeId,
    hasSubmittedFirstTime: true,
    pendingRequestId: isFirstTime ? null : reqRef.id,
    lastStatus: isFirstTime ? 'applied' : 'pending',
    rejectReason: '',
    submittedAt: now,
    decidedAt: isFirstTime ? now : null,
    maskedSummary: nextMaskedSummary,
  };

  await setDoc(doc(db, 'profile_status', employeeId), statusPayload);
  return statusPayload;
}

export const SELF_PROFILE_FIELD_LABELS: Record<keyof EmployeeSelfSubmittedFields, string> = {
  title: 'คำนำหน้า',
  firstNameTh: 'ชื่อจริง (ไทย)',
  lastNameTh: 'นามสกุล (ไทย)',
  firstNameEn: 'ชื่อจริง (อังกฤษ)',
  lastNameEn: 'นามสกุล (อังกฤษ)',
  nickname: 'ชื่อเล่น',
  birthDate: 'วันเกิด',
  maritalStatus: 'สถานภาพสมรส',
  ssoNumber: 'เลขบัตรประชาชน (13 หลัก)',
  idCardExpiry: 'วันหมดอายุบัตรประชาชน',
  address: 'ที่อยู่ตามบัตรประชาชน',
  currentAddress: 'ที่อยู่ปัจจุบัน',
  phone: 'เบอร์โทรศัพท์',
  email: 'อีเมล',
  lineId: 'LINE ID',
  emergencyName: 'ชื่อผู้ติดต่อฉุกเฉิน',
  emergencyRelation: 'ความสัมพันธ์ผู้ติดต่อฉุกเฉิน',
  emergencyPhone: 'เบอร์โทรผู้ติดต่อฉุกเฉิน',
  bankName: 'ธนาคารรับเงินเดือน',
  accountNumber: 'เลขที่บัญชีธนาคาร',
  accountName: 'ชื่อบัญชีธนาคาร',
  ssoHospital: 'โรงพยาบาลประกันสังคม',
  hadSsoBefore: 'ประวัติการมีประกันสังคม',
  spouseHasIncome: 'สถานะรายได้คู่สมรส (ลดหย่อนภาษี)',
  childrenCount: 'จำนวนบุตร (ลดหย่อนภาษี)',
  parentsSupportedCount: 'จำนวนบิดามารดาที่อุปการะ (0-4)',
  lifeInsurancePerYear: 'เบี้ยประกันชีวิตต่อปี (บาท)',
  healthInsurancePerYear: 'เบี้ยประกันสุขภาพต่อปี (บาท)',
  educationLevel: 'ระดับการศึกษาสูงสุด',
  educationInstitute: 'สถาบันการศึกษา',
};

export const ALL_SELF_PROFILE_KEYS: Array<keyof EmployeeSelfSubmittedFields> = [
  'title',
  'firstNameTh',
  'lastNameTh',
  'firstNameEn',
  'lastNameEn',
  'nickname',
  'birthDate',
  'maritalStatus',
  'ssoNumber',
  'idCardExpiry',
  'address',
  'currentAddress',
  'phone',
  'email',
  'lineId',
  'emergencyName',
  'emergencyRelation',
  'emergencyPhone',
  'bankName',
  'accountNumber',
  'accountName',
  'ssoHospital',
  'hadSsoBefore',
  'spouseHasIncome',
  'childrenCount',
  'parentsSupportedCount',
  'lifeInsurancePerYear',
  'healthInsurancePerYear',
  'educationLevel',
  'educationInstitute',
];

function isFieldEmpty(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string') return val.trim() === '';
  if (typeof val === 'number') return val === 0;
  return false;
}

function areFieldValuesEqual(key: keyof EmployeeSelfSubmittedFields, a: unknown, b: unknown): boolean {
  if (
    key === 'childrenCount' ||
    key === 'parentsSupportedCount' ||
    key === 'lifeInsurancePerYear' ||
    key === 'healthInsurancePerYear'
  ) {
    return (Number(a) || 0) === (Number(b) || 0);
  }
  const cleanA = String(a ?? '').trim();
  const cleanB = String(b ?? '').trim();
  if (key === 'ssoNumber' || key === 'accountNumber' || key === 'phone' || key === 'emergencyPhone') {
    return cleanA.replace(/\D/g, '') === cleanB.replace(/\D/g, '');
  }
  return cleanA === cleanB;
}

/**
 * นำข้อมูลครั้งแรก (status == 'first_time') ไปใช้อัตโนมัติเมื่อแอดมินยืนยันตัวตนด้วยอีเมลในหน้า HR
 * กฎสำคัญ: เติมเฉพาะช่องที่ใน hr_private (และ hr_profiles.nickname) ยังว่างอยู่
 * ถ้าช่องไหนมีค่าเดิมอยู่แล้วและพนักงานกรอกไม่ตรงกัน ห้ามทับ ให้แยกช่องนั้นออกมาเป็นคำขอ 'pending'
 */
export async function autoApplyFirstTimeProfileRequests(
  currentProfiles: Record<string, HRProfile>,
  actorEmail: string
): Promise<{
  appliedCount: number;
  conflictCreatedCount: number;
  updatedProfiles: Record<string, HRProfile>;
}> {
  const q = query(collection(db, 'profile_requests'), where('status', '==', 'first_time'));
  const snap = await getDocs(q);
  if (snap.empty) {
    return {
      appliedCount: 0,
      conflictCreatedCount: 0,
      updatedProfiles: currentProfiles,
    };
  }

  let appliedCount = 0;
  let conflictCreatedCount = 0;
  const nextProfiles: Record<string, HRProfile> = { ...currentProfiles };
  let profilesChanged = false;

  for (const docSnap of snap.docs) {
    const req = { ...(docSnap.data() as ProfileRequestDoc), id: docSnap.id };
    const empId = req.employeeId;
    const empProfile = nextProfiles[empId] || getDefaultHRProfile(req.employeeName);
    const priv = await fetchHRPrivateEmployee(empId, empProfile.fullName || req.employeeName);

    const nextPriv: HRPrivateData = { ...priv };
    const nextEmpProfile: HRProfile = { ...empProfile };
    const conflicts: Partial<EmployeeSelfSubmittedFields> = {};
    let hasConflicts = false;

    const submittedData = req.data || {};

    for (const key of ALL_SELF_PROFILE_KEYS) {
      if (!(key in submittedData)) continue;
      const submittedVal = submittedData[key];
      if (submittedVal === undefined || submittedVal === null) continue;
      if (typeof submittedVal === 'string' && submittedVal.trim() === '') continue;

      if (key === 'nickname') {
        const curNick = (nextEmpProfile.nickname || '').trim();
        const newNick = String(submittedVal).trim();
        if (!curNick) {
          nextEmpProfile.nickname = newNick;
          profilesChanged = true;
        } else if (curNick !== newNick) {
          conflicts.nickname = newNick;
          hasConflicts = true;
        }
        continue;
      }

      const curVal = nextPriv[key as keyof HRPrivateData];
      if (key === 'bankName' || key === 'accountNumber' || key === 'accountName') {
        (conflicts as any)[key] = submittedVal;
        hasConflicts = true;
      } else if (isFieldEmpty(curVal)) {
        (nextPriv as any)[key] = submittedVal;
      } else if (!areFieldValuesEqual(key, curVal, submittedVal)) {
        (conflicts as any)[key] = submittedVal;
        hasConflicts = true;
      }
    }

    // ถ้า fullName ใน hr_profiles ยังว่างหรือเป็นค่าเริ่มต้น และมีการเติมชื่อ-นามสกุลไทย
    const combinedThName = [nextPriv.firstNameTh, nextPriv.lastNameTh]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join(' ');
    if (combinedThName && !nextEmpProfile.fullName) {
      nextEmpProfile.fullName = combinedThName;
      profilesChanged = true;
    }

    nextProfiles[empId] = nextEmpProfile;

    // 1. บันทึกข้อมูลที่เติมลง hr_private/{empId}
    await saveHRPrivateEmployee(empId, nextPriv, actorEmail);

    const now = Date.now();
    // 2. เปลี่ยนสถานะคำขอ first_time เป็น 'applied'
    await setDoc(
      doc(db, 'profile_requests', docSnap.id),
      {
        status: 'applied',
        decidedAt: now,
        decidedBy: actorEmail,
      },
      { merge: true }
    );
    appliedCount++;

    // 3. หากมีช่องที่ขัดแย้งกัน ให้สร้างคำขอ 'pending' แยกออกมาให้แอดมินกดอนุมัติเอง
    let pendingReqId: string | null = null;
    if (hasConflicts) {
      const conflictRef = doc(collection(db, 'profile_requests'));
      const conflictDoc: ProfileRequestDoc = {
        id: conflictRef.id,
        employeeId: empId,
        employeeName: nextEmpProfile.fullName || req.employeeName,
        type: 'edit',
        status: 'pending',
        data: conflicts,
        submittedAt: now,
        decidedAt: null,
        decidedBy: null,
        rejectReason: '',
      };
      await setDoc(conflictRef, conflictDoc);
      pendingReqId = conflictRef.id;
      conflictCreatedCount++;
    }

    // 4. อัปเดต profile_status/{empId} พร้อม maskedSummary ที่ตรงกับข้อมูลจริงล่าสุด
    const latestMasked = buildMaskedSummaryFromHRPrivateAndProfile(nextPriv, nextEmpProfile);
    const nextStatusDoc: ProfileStatusDoc = {
      employeeId: empId,
      hasSubmittedFirstTime: true,
      pendingRequestId: pendingReqId,
      lastStatus: hasConflicts ? 'pending' : 'applied',
      rejectReason: '',
      submittedAt: req.submittedAt || now,
      decidedAt: hasConflicts ? null : now,
      maskedSummary: latestMasked,
    };
    await setDoc(doc(db, 'profile_status', empId), nextStatusDoc);
  }

  if (profilesChanged) {
    await saveHRProfiles(nextProfiles, actorEmail);
  }

  return {
    appliedCount,
    conflictCreatedCount,
    updatedProfiles: nextProfiles,
  };
}

/**
 * แอดมินกด "อนุมัติ" คำขอแก้ไขข้อมูลพนักงาน
 */
export async function approveEmployeeProfileRequest(params: {
  request: ProfileRequestDoc;
  currentProfiles: Record<string, HRProfile>;
  actorEmail: string;
}): Promise<{
  updatedProfiles: Record<string, HRProfile>;
}> {
  const { request, currentProfiles, actorEmail } = params;
  if (!request.id) throw new Error('Missing request ID');

  const empId = request.employeeId;
  const nextProfiles: Record<string, HRProfile> = { ...currentProfiles };
  const empProfile: HRProfile = {
    ...(nextProfiles[empId] || getDefaultHRProfile(request.employeeName)),
  };
  const priv = await fetchHRPrivateEmployee(empId, empProfile.fullName || request.employeeName);
  const nextPriv: HRPrivateData = { ...priv };

  let profileChanged = false;
  const submittedData = request.data || {};

  for (const key of ALL_SELF_PROFILE_KEYS) {
    if (!(key in submittedData)) continue;
    const newVal = submittedData[key];
    if (newVal === undefined || newVal === null) continue;
    if (typeof newVal === 'string' && newVal.trim() === '') continue;

    if (key === 'nickname') {
      empProfile.nickname = String(newVal).trim();
      profileChanged = true;
    } else {
      (nextPriv as any)[key] = newVal;
    }
  }

  // ถ้ามีการเปลี่ยนชื่อจริงหรือนามสกุลไทย ให้อัปเดต fullName ใน hr_profiles ด้วย
  if ('firstNameTh' in submittedData || 'lastNameTh' in submittedData) {
    const fullTh = [nextPriv.firstNameTh, nextPriv.lastNameTh]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join(' ');
    if (fullTh) {
      empProfile.fullName = fullTh;
      profileChanged = true;
    }
  }

  nextProfiles[empId] = empProfile;

  await saveHRPrivateEmployee(empId, nextPriv, actorEmail);
  if (profileChanged) {
    await saveHRProfiles(nextProfiles, actorEmail);
  }

  const now = Date.now();
  await setDoc(
    doc(db, 'profile_requests', request.id),
    {
      status: 'approved',
      decidedAt: now,
      decidedBy: actorEmail,
      rejectReason: '',
    },
    { merge: true }
  );

  const latestMasked = buildMaskedSummaryFromHRPrivateAndProfile(nextPriv, empProfile);
  const statusPayload: ProfileStatusDoc = {
    employeeId: empId,
    hasSubmittedFirstTime: true,
    pendingRequestId: null,
    lastStatus: 'approved',
    rejectReason: '',
    submittedAt: request.submittedAt || now,
    decidedAt: now,
    maskedSummary: latestMasked,
  };
  await setDoc(doc(db, 'profile_status', empId), statusPayload);

  return { updatedProfiles: nextProfiles };
}

/**
 * แอดมินกด "ไม่อนุมัติ" คำขอแก้ไขข้อมูลพนักงาน (ต้องระบุเหตุผล)
 */
export async function rejectEmployeeProfileRequest(params: {
  request: ProfileRequestDoc;
  rejectReason: string;
  currentProfiles: Record<string, HRProfile>;
  actorEmail: string;
}): Promise<void> {
  const { request, rejectReason, currentProfiles, actorEmail } = params;
  if (!request.id) throw new Error('Missing request ID');
  const trimmedReason = rejectReason.trim();
  if (!trimmedReason) throw new Error('กรุณาระบุเหตุผลที่ไม่อนุมัติ');

  const empId = request.employeeId;
  const empProfile = currentProfiles[empId] || getDefaultHRProfile(request.employeeName);
  const priv = await fetchHRPrivateEmployee(empId, empProfile.fullName || request.employeeName);

  const now = Date.now();
  await setDoc(
    doc(db, 'profile_requests', request.id),
    {
      status: 'rejected',
      rejectReason: trimmedReason,
      decidedAt: now,
      decidedBy: actorEmail,
    },
    { merge: true }
  );

  const latestMasked = buildMaskedSummaryFromHRPrivateAndProfile(priv, empProfile);
  const statusPayload: ProfileStatusDoc = {
    employeeId: empId,
    hasSubmittedFirstTime: true,
    pendingRequestId: null,
    lastStatus: 'rejected',
    rejectReason: trimmedReason,
    submittedAt: request.submittedAt || now,
    decidedAt: now,
    maskedSummary: latestMasked,
  };
  await setDoc(doc(db, 'profile_status', empId), statusPayload);
}

/**
 * ซิงก์ profile_status/{employeeId} ให้ตรงกับข้อมูลล่าสุดเมื่อแอดมินแก้ไขข้อมูลในหน้า HR โดยตรง
 */
export async function syncProfileStatusMaskedSummaryByAdmin(
  employeeId: string,
  priv: HRPrivateData,
  profile: HRProfile
): Promise<void> {
  try {
    const existingSnap = await getDoc(doc(db, 'profile_status', employeeId));
    const existing = existingSnap.exists() ? (existingSnap.data() as ProfileStatusDoc) : null;
    const latestMasked = buildMaskedSummaryFromHRPrivateAndProfile(priv, profile);
    const now = Date.now();

    const payload: ProfileStatusDoc = {
      employeeId,
      hasSubmittedFirstTime: existing?.hasSubmittedFirstTime ?? true,
      pendingRequestId: existing?.pendingRequestId ?? null,
      lastStatus: existing?.lastStatus ?? 'applied',
      rejectReason: existing?.rejectReason ?? '',
      submittedAt: existing?.submittedAt ?? now,
      decidedAt: existing?.decidedAt ?? now,
      maskedSummary: latestMasked,
    };
    await setDoc(doc(db, 'profile_status', employeeId), payload, { merge: true });
  } catch (err) {
    console.warn('Could not sync profile_status maskedSummary:', err);
  }
}

// ===============================================================
// Employee Google Login & employee_logins/{employeeId}
// ===============================================================

const EMPLOYEE_LOGINS_COLLECTION = 'employee_logins';
const LOGIN_INDEX_COLLECTION = 'login_index';
export const HR_ADMIN_EMAILS: readonly string[] = ['gr289514@gmail.com'];
export const PRIMARY_ADMIN_USER_ID = 'admin_gametpl';

export interface LoginIndexDoc {
  employeeId: string;
  updatedAt: number;
  updatedBy: string;
}

export interface LoginIndexDuplicateConflict {
  email: string;
  employeeIds: string[];
}

export interface RepairLoginIndexResult {
  createdCount: number;
  skippedCount: number;
  duplicateCount: number;
  duplicates: LoginIndexDuplicateConflict[];
}

/**
 * ตรวจสอบว่าอีเมลนี้เป็นอีเมลแอดมิน HR หรือไม่
 */
export function isHrAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return HR_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

/**
 * ตรวจสอบว่า Firebase Auth user ปัจจุบันเป็นการล็อกอินแอดมิน HR (password provider) หรือไม่
 */
export function isHrAdminAuthUser(fbUser: FirebaseAuthUser | null): boolean {
  if (!fbUser || fbUser.isAnonymous) return false;
  const email = (fbUser.email || '').toLowerCase();
  if (!email) return false;
  return fbUser.providerData.some((p) => p.providerId === 'password');
}

/**
 * ตรวจสอบว่า Firebase Auth user ปัจจุบันเป็นการล็อกอินด้วย Google หรือไม่
 */
export function isEmployeeGoogleAuthUser(fbUser: FirebaseAuthUser | null): boolean {
  if (!fbUser || fbUser.isAnonymous) return false;
  const email = (fbUser.email || '').toLowerCase();
  if (!email) return false;
  return fbUser.providerData.some((p) => p.providerId === 'google.com');
}

/**
 * ดึงข้อมูลการผูก Gmail ของพนักงานจาก employee_logins/{employeeId}
 */
export async function fetchEmployeeLoginLink(
  employeeId: string
): Promise<EmployeeLoginDoc | null> {
  if (!employeeId) return null;
  const ref = doc(db, EMPLOYEE_LOGINS_COLLECTION, employeeId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<EmployeeLoginDoc>;
  if (!data.email) return null;
  return {
    employeeId,
    email: String(data.email).trim().toLowerCase(),
    linkedAt: typeof data.linkedAt === 'number' ? data.linkedAt : 0,
    linkedBy: typeof data.linkedBy === 'string' ? data.linkedBy : '',
  };
}

/**
 * ผูก Gmail กับพนักงานใน employee_logins/{employeeId}
 * (1 อีเมลผูกได้แค่ 1 พนักงาน ถ้าซ้ำให้โยน Error แจ้งเตือน)
 */
export async function saveEmployeeLoginLink(
  employeeId: string,
  email: string,
  linkedBy: string
): Promise<EmployeeLoginDoc> {
  if (!employeeId) throw new Error('ไม่พบรหัสพนักงาน');
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('กรุณากรอกอีเมลให้ถูกต้อง');
  }
  if (isHrAdminEmail(cleanEmail)) {
    throw new Error('ห้ามใช้อีเมลแอดมินผูกกับพนักงาน');
  }

  // ตรวจสอบว่าอีเมลนี้ถูกผูกกับพนักงานคนอื่นแล้วหรือไม่
  const [dupSnap, existingLinkSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, EMPLOYEE_LOGINS_COLLECTION),
        where('email', '==', cleanEmail)
      )
    ),
    getDoc(doc(db, EMPLOYEE_LOGINS_COLLECTION, employeeId)),
  ]);
  for (const d of dupSnap.docs) {
    if (d.id !== employeeId) {
      throw new Error('อีเมลนี้ถูกผูกกับพนักงานคนอื่นแล้ว (1 อีเมลผูกได้แค่ 1 พนักงาน)');
    }
  }

  const previousEmail = existingLinkSnap.exists()
    ? String((existingLinkSnap.data() as Partial<EmployeeLoginDoc>)?.email || '')
        .trim()
        .toLowerCase()
    : '';

  const now = Date.now();
  const payload: EmployeeLoginDoc = {
    email: cleanEmail,
    linkedAt: now,
    linkedBy,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, EMPLOYEE_LOGINS_COLLECTION, employeeId), payload);

  // ถ้าพนักงานเคยผูกกับอีเมลเดิมคนละอัน ให้ลบ login_index เดิมออกด้วย
  if (previousEmail && previousEmail !== cleanEmail && !isHrAdminEmail(previousEmail)) {
    batch.delete(doc(db, LOGIN_INDEX_COLLECTION, previousEmail));
  }

  // เขียน login_index/{email} คู่กันใน batch เดียว (ห้ามสร้างให้แอดมินหลัก)
  if (!isHrAdminEmail(cleanEmail)) {
    const indexPayload: LoginIndexDoc = {
      employeeId,
      updatedAt: now,
      updatedBy: linkedBy,
    };
    batch.set(doc(db, LOGIN_INDEX_COLLECTION, cleanEmail), indexPayload);
  }

  await batch.commit();
  return {
    employeeId,
    ...payload,
  };
}

/**
 * ยกเลิกการผูก Gmail ของพนักงาน (ลบ employee_logins/{employeeId} และ login_index/{email} คู่กัน)
 */
export async function unlinkEmployeeLoginLink(employeeId: string): Promise<void> {
  if (!employeeId) return;
  const linkRef = doc(db, EMPLOYEE_LOGINS_COLLECTION, employeeId);
  const linkSnap = await getDoc(linkRef);
  const existingEmail = linkSnap.exists()
    ? String((linkSnap.data() as Partial<EmployeeLoginDoc>)?.email || '')
        .trim()
        .toLowerCase()
    : '';

  let shouldDeleteIndex = false;
  if (existingEmail && !isHrAdminEmail(existingEmail)) {
    try {
      const idxSnap = await getDoc(doc(db, LOGIN_INDEX_COLLECTION, existingEmail));
      if (idxSnap.exists()) {
        const idxEmpId = String((idxSnap.data() as Partial<LoginIndexDoc>)?.employeeId || '');
        if (!idxEmpId || idxEmpId === employeeId) {
          shouldDeleteIndex = true;
        }
      }
    } catch {
      // Fallback: attempt delete in batch anyway
      shouldDeleteIndex = true;
    }
  }

  const batch = writeBatch(db);
  batch.delete(linkRef);
  if (shouldDeleteIndex && existingEmail) {
    batch.delete(doc(db, LOGIN_INDEX_COLLECTION, existingEmail));
  }
  await batch.commit();
}

/**
 * ซ่อมสมุดจับคู่ login_index จาก employee_logins ทั้งหมด
 * - ข้ามอีเมลแอดมินหลัก (PRIMARY_ADMIN_USER_ID ใช้แยกอยู่แล้ว)
 * - ถ้าพบอีเมลซ้ำ 2 พนักงานขึ้นไป จะไม่เขียนอัตโนมัติ แต่คืนรายการซ้ำให้แอดมินสูงสุดเลือกเอง
 */
export async function repairLoginIndexFromEmployeeLogins(
  actorEmail: string
): Promise<RepairLoginIndexResult> {
  const actorBy = (actorEmail || '').trim().toLowerCase() || 'super_admin';
  const [linksSnap, indexSnap] = await Promise.all([
    getDocs(collection(db, EMPLOYEE_LOGINS_COLLECTION)),
    getDocs(collection(db, LOGIN_INDEX_COLLECTION)),
  ]);

  const emailToEmployees = new Map<string, string[]>();
  linksSnap.forEach((d) => {
    const data = d.data() as Partial<EmployeeLoginDoc>;
    const cleanEmail = String(data?.email || '').trim().toLowerCase();
    if (!cleanEmail || isHrAdminEmail(cleanEmail)) return;
    const list = emailToEmployees.get(cleanEmail) || [];
    list.push(d.id);
    emailToEmployees.set(cleanEmail, list);
  });

  const existingIndexMap = new Map<string, string>();
  indexSnap.forEach((d) => {
    const data = d.data() as Partial<LoginIndexDoc>;
    const empId = String(data?.employeeId || '').trim();
    if (empId) {
      existingIndexMap.set(d.id.trim().toLowerCase(), empId);
    }
  });

  const duplicates: LoginIndexDuplicateConflict[] = [];
  const pendingWrites: Array<{ email: string; employeeId: string }> = [];
  let skippedCount = 0;

  for (const [email, empIds] of emailToEmployees.entries()) {
    if (empIds.length > 1) {
      duplicates.push({ email, employeeIds: empIds.sort() });
      continue;
    }
    const employeeId = empIds[0];
    if (existingIndexMap.get(email) === employeeId) {
      skippedCount++;
    } else {
      pendingWrites.push({ email, employeeId });
    }
  }

  const now = Date.now();
  const BATCH_CHUNK_SIZE = 400;
  for (let i = 0; i < pendingWrites.length; i += BATCH_CHUNK_SIZE) {
    const chunk = pendingWrites.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const payload: LoginIndexDoc = {
        employeeId: item.employeeId,
        updatedAt: now,
        updatedBy: actorBy,
      };
      batch.set(doc(db, LOGIN_INDEX_COLLECTION, item.email), payload);
    }
    await batch.commit();
  }

  duplicates.sort((a, b) => a.email.localeCompare(b.email));

  return {
    createdCount: pendingWrites.length,
    skippedCount,
    duplicateCount: duplicates.length,
    duplicates,
  };
}

/**
 * แก้ไขกรณีอีเมลซ้ำใน employee_logins โดยเลือกเก็บไว้ 1 พนักงาน, ยกเลิกผูกพนักงานอื่น และเขียน login_index ใน batch เดียว
 */
export async function resolveDuplicateLoginIndexEmail(params: {
  email: string;
  keepEmployeeId: string;
  unlinkEmployeeIds: string[];
  actorEmail: string;
}): Promise<void> {
  const cleanEmail = (params.email || '').trim().toLowerCase();
  const keepId = (params.keepEmployeeId || '').trim();
  const actorBy = (params.actorEmail || '').trim().toLowerCase() || 'super_admin';

  if (!cleanEmail || !keepId) {
    throw new Error('ข้อมูลไม่ครบถ้วนสำหรับแก้ไขรายการซ้ำ');
  }
  if (isHrAdminEmail(cleanEmail)) {
    throw new Error('ห้ามสร้าง login_index ให้อีเมลแอดมินหลัก');
  }

  const now = Date.now();
  const batch = writeBatch(db);

  for (const unlinkId of params.unlinkEmployeeIds) {
    const trimmedId = (unlinkId || '').trim();
    if (trimmedId && trimmedId !== keepId) {
      batch.delete(doc(db, EMPLOYEE_LOGINS_COLLECTION, trimmedId));
    }
  }

  const indexPayload: LoginIndexDoc = {
    employeeId: keepId,
    updatedAt: now,
    updatedBy: actorBy,
  };
  batch.set(doc(db, LOGIN_INDEX_COLLECTION, cleanEmail), indexPayload);

  await batch.commit();
}

/**
 * ดึงรายการผูก Gmail ทั้งหมดจาก employee_logins (เมื่อแอดมินปลดล็อก HR แล้ว)
 */
export async function fetchAllEmployeeLoginLinks(): Promise<Record<string, string>> {
  const snap = await getDocs(collection(db, EMPLOYEE_LOGINS_COLLECTION));
  const map: Record<string, string> = {};
  snap.forEach((d) => {
    const data = d.data() as Partial<EmployeeLoginDoc>;
    if (data.email && typeof data.email === 'string') {
      map[d.id] = data.email.trim().toLowerCase();
    }
  });
  return map;
}

/**
 * ค้นหา employeeId ที่ผูกกับอีเมล Google นี้
 */
export async function findEmployeeIdByGoogleEmail(email: string): Promise<string | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;
  const q = query(
    collection(db, EMPLOYEE_LOGINS_COLLECTION),
    where('email', '==', cleanEmail),
    limit(2)
  );
  const snap = await getDocs(q);
  if (snap.empty) return null;
  return snap.docs[0].id;
}

/**
 * เข้าสู่ระบบด้วย Google สำหรับพนักงาน (รองรับ browserLocalPersistence สำหรับเครื่องส่วนตัว และ browserSessionPersistence สำหรับเครื่องส่วนรวม)
 * ใช้ prompt: 'select_account' ทุกครั้ง
 */
export async function signInEmployeeWithGoogle(
  isPersonalDevice: boolean = false
): Promise<FirebaseAuthUser> {
  await setPersistence(
    auth,
    isPersonalDevice ? browserLocalPersistence : browserSessionPersistence
  );
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

/**
 * ออกจากระบบ Google ของพนักงาน (ไม่มีการกลับไปใช้ Anonymous Auth แล้ว)
 */
export async function signOutEmployeeGoogleSession(): Promise<void> {
  try {
    if (auth.currentUser) {
      await signOut(auth);
    }
  } catch (e) {
    console.warn('Sign out Firebase auth session warning:', e);
  }
}

// ===============================================================
// Role Management & Access Requests (Round A: user_roles, access_requests, role_audit)
// ===============================================================

const USER_ROLES_COLLECTION = 'user_roles';
const ROLE_PERMISSIONS_COLLECTION = 'role_permissions';
const ROLE_PERMISSIONS_CONFIG_DOC_ID = 'config';
const USER_PERMISSIONS_COLLECTION = 'user_permissions';
const ACCESS_REQUESTS_COLLECTION = 'access_requests';
const ROLE_AUDIT_COLLECTION = 'role_audit';

export const CONFIGURABLE_PERMISSION_KEYS: readonly ConfigurablePermissionKey[] = [
  'viewAdminDashboard',
  'manageCases',
  'viewOTAdmin',
  'approveOT',
  'viewShiftsAdmin',
  'manageShifts',
  'viewAdvanceAdmin',
  'approveAdvance',
  'viewAllLeave',
  'approveLeave',
  'viewHRPrivate',
  'editHRPrivate',
  'viewAllTechnicalIssues',
  'manageTechnicalIssues',
];

export const CONFIGURABLE_SYSTEM_ROLES: readonly ConfigurableSystemRole[] = [
  'employee',
  'supervisor',
  'hr',
  'executive',
];

export const SYSTEM_ROLE_LABELS: Record<SystemRole, string> = {
  employee: 'พนักงาน',
  supervisor: 'หัวหน้างาน',
  hr: 'HR',
  executive: 'ผู้บริหาร',
  super: 'แอดมินสูงสุด',
};

export const VALID_SYSTEM_ROLES: readonly SystemRole[] = [
  'employee',
  'supervisor',
  'hr',
  'executive',
  'super',
];

export function isValidSystemRole(val: unknown): val is SystemRole {
  return typeof val === 'string' && (VALID_SYSTEM_ROLES as readonly string[]).includes(val);
}

/**
 * ปิดบังอีเมลบางส่วน เช่น abcdef@gmail.com -> ab***@gmail.com
 */
export function maskEmailForDisplay(email?: string | null): string {
  if (!email) return '-';
  const clean = email.trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const prefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

/**
 * ดึงสิทธิ์ของผู้ใช้จาก user_roles/{emailตัวพิมพ์เล็ก}
 */
export async function fetchUserRoleByEmail(email: string): Promise<UserRoleDoc | null> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) return null;
  const ref = doc(db, USER_ROLES_COLLECTION, cleanEmail);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<UserRoleDoc>;
  const role: SystemRole = isValidSystemRole(data.role) ? data.role : 'employee';
  return {
    email: cleanEmail,
    role,
    displayName: typeof data.displayName === 'string' ? data.displayName : '',
    employeeId: typeof data.employeeId === 'string' && data.employeeId ? data.employeeId : undefined,
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
  };
}

/**
 * ดึงรายการ user_roles ทั้งหมด (เฉพาะแอดมินสูงสุด)
 */
export async function fetchAllUserRoles(): Promise<Record<string, UserRoleDoc>> {
  const snap = await getDocs(collection(db, USER_ROLES_COLLECTION));
  const result: Record<string, UserRoleDoc> = {};
  snap.forEach((d) => {
    const cleanEmail = d.id.trim().toLowerCase();
    const data = d.data() as Partial<UserRoleDoc>;
    const role: SystemRole = isValidSystemRole(data.role) ? data.role : 'employee';
    result[cleanEmail] = {
      email: cleanEmail,
      role,
      displayName: typeof data.displayName === 'string' ? data.displayName : '',
      employeeId: typeof data.employeeId === 'string' && data.employeeId ? data.employeeId : undefined,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
    };
  });
  return result;
}

function sanitizeUserOverrides(
  raw: unknown
): Partial<Record<ConfigurablePermissionKey, boolean>> {
  const clean: Partial<Record<ConfigurablePermissionKey, boolean>> = {};
  if (!raw || typeof raw !== 'object') return clean;
  const obj = raw as Record<string, unknown>;
  for (const key of CONFIGURABLE_PERMISSION_KEYS) {
    if (typeof obj[key] === 'boolean') {
      clean[key] = obj[key] as boolean;
    }
  }
  return clean;
}

function sanitizeRolePermissionsMatrix(raw: unknown): RolePermissionsMatrix {
  const clean: RolePermissionsMatrix = {};
  if (!raw || typeof raw !== 'object') return clean;
  const obj = raw as Record<string, unknown>;
  for (const role of CONFIGURABLE_SYSTEM_ROLES) {
    const roleMapRaw = obj[role];
    if (roleMapRaw && typeof roleMapRaw === 'object') {
      const roleMap: Partial<Record<ConfigurablePermissionKey, boolean>> = {};
      const src = roleMapRaw as Record<string, unknown>;
      for (const key of CONFIGURABLE_PERMISSION_KEYS) {
        if (typeof src[key] === 'boolean') {
          roleMap[key] = src[key] as boolean;
        }
      }
      clean[role] = roleMap;
    }
  }
  return clean;
}

function assertPrimaryAdminActor(): FirebaseAuthUser {
  const currentActor = auth.currentUser;
  const isPrimaryAdminActor = Boolean(
    currentActor &&
      !currentActor.isAnonymous &&
      isHrAdminEmail(currentActor.email) &&
      (isHrAdminAuthUser(currentActor) ||
        (isEmployeeGoogleAuthUser(currentActor) && currentActor.emailVerified !== false))
  );
  if (!isPrimaryAdminActor || !currentActor) {
    throw new Error('เฉพาะแอดมินหลักเท่านั้นที่สามารถตั้งค่าสิทธิ์การใช้งานได้');
  }
  return currentActor;
}

/**
 * ดึงสิทธิ์พิเศษรายบุคคลจาก user_permissions/{emailตัวพิมพ์เล็ก}
 */
export async function fetchUserPermissionByEmail(
  email: string
): Promise<UserPermissionDoc | null> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) return null;
  const ref = doc(db, USER_PERMISSIONS_COLLECTION, cleanEmail);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<UserPermissionDoc>;
  return {
    email: cleanEmail,
    approveAdvance: data.approveAdvance === true,
    overrides: sanitizeUserOverrides(data.overrides),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
  };
}

/**
 * ดึงรายการสิทธิ์พิเศษรายบุคคลทั้งหมดจาก user_permissions (เฉพาะแอดมินสูงสุด)
 */
export async function fetchAllUserPermissions(): Promise<Record<string, UserPermissionDoc>> {
  const snap = await getDocs(collection(db, USER_PERMISSIONS_COLLECTION));
  const result: Record<string, UserPermissionDoc> = {};
  snap.forEach((d) => {
    const cleanEmail = d.id.trim().toLowerCase();
    const data = d.data() as Partial<UserPermissionDoc>;
    result[cleanEmail] = {
      email: cleanEmail,
      approveAdvance: data.approveAdvance === true,
      overrides: sanitizeUserOverrides(data.overrides),
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
    };
  });
  return result;
}

/**
 * ดึงตารางสิทธิ์กลางที่แอดมินหลักกำหนดไว้จาก role_permissions/config
 */
export async function fetchRolePermissionsConfig(): Promise<RolePermissionsConfigDoc | null> {
  const ref = doc(db, ROLE_PERMISSIONS_COLLECTION, ROLE_PERMISSIONS_CONFIG_DOC_ID);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<RolePermissionsConfigDoc>;
  return {
    roles: sanitizeRolePermissionsMatrix(data.roles),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
  };
}

/**
 * บันทึกตารางสิทธิ์ตามระดับลง role_permissions/config พร้อมตรวจ updatedAt ป้องกันเขียนทับ และบันทึก role_audit ด้วย writeBatch
 */
export async function saveRolePermissionsConfigWithAudit(params: {
  roles: RolePermissionsMatrix;
  summary: string;
  expectedUpdatedAt?: number;
}): Promise<RolePermissionsConfigDoc> {
  const currentActor = assertPrimaryAdminActor();

  const latest = await fetchRolePermissionsConfig();
  const latestUpdatedAt = latest?.updatedAt ?? 0;
  if (
    typeof params.expectedUpdatedAt === 'number' &&
    latestUpdatedAt !== params.expectedUpdatedAt
  ) {
    throw new Error(
      'ตารางสิทธิ์ถูกแก้ไขจากที่อื่นแล้ว กรุณากด "รีเฟรชข้อมูล" เพื่อโหลดค่าล่าสุดก่อนบันทึกใหม่'
    );
  }

  const actorEmail = (currentActor.email || '').trim().toLowerCase();
  const now = Date.now();
  const cleanRoles = sanitizeRolePermissionsMatrix(params.roles);
  const cleanSummary = (params.summary || '').trim() || 'บันทึกตารางสิทธิ์ตามระดับ';

  const configPayload: RolePermissionsConfigDoc = {
    roles: cleanRoles,
    updatedAt: now,
    updatedBy: actorEmail,
  };

  const auditPayload: Omit<RoleAuditDoc, 'id'> = {
    targetEmail: 'all_roles',
    fromRole: 'role_perms',
    toRole: 'role_perms',
    detail: cleanSummary,
    byEmail: actorEmail,
    at: now,
  };

  const batch = writeBatch(db);
  batch.set(
    doc(db, ROLE_PERMISSIONS_COLLECTION, ROLE_PERMISSIONS_CONFIG_DOC_ID),
    configPayload
  );
  batch.set(doc(collection(db, ROLE_AUDIT_COLLECTION)), auditPayload);
  await batch.commit();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('role-access-requests-updated'));
  }

  return configPayload;
}

/**
 * บันทึกสิทธิ์ปรับรายคนลง user_permissions/{email} พร้อมอัปเดต approveAdvance ให้ตรงกับ overrides.approveAdvance === true
 * และบันทึก role_audit/{autoId} พร้อมกันด้วย writeBatch (เฉพาะแอดมินหลักเท่านั้น)
 */
export async function setUserOverridesWithAudit(params: {
  targetEmail: string;
  overrides: Partial<Record<ConfigurablePermissionKey, boolean>>;
  summary: string;
}): Promise<UserPermissionDoc> {
  const currentActor = assertPrimaryAdminActor();

  const cleanTargetEmail = (params.targetEmail || '').trim().toLowerCase();
  if (!cleanTargetEmail) {
    throw new Error('ไม่พบอีเมลเป้าหมาย');
  }
  if (isHrAdminEmail(cleanTargetEmail)) {
    throw new Error('ไม่สามารถแก้ไขสิทธิ์ของอีเมลแอดมินหลักได้');
  }

  const actorEmail = (currentActor.email || '').trim().toLowerCase();
  const now = Date.now();
  const cleanOverrides = sanitizeUserOverrides(params.overrides);
  const approveAdvance = cleanOverrides.approveAdvance === true;
  const cleanSummary = (params.summary || '').trim() || 'ปรับสิทธิ์รายบุคคล';

  const permPayload: UserPermissionDoc = {
    email: cleanTargetEmail,
    approveAdvance,
    overrides: cleanOverrides,
    updatedAt: now,
    updatedBy: actorEmail,
  };

  const auditPayload: Omit<RoleAuditDoc, 'id'> = {
    targetEmail: cleanTargetEmail,
    fromRole: 'user_perms',
    toRole: 'user_perms',
    detail: cleanSummary,
    byEmail: actorEmail,
    at: now,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, USER_PERMISSIONS_COLLECTION, cleanTargetEmail), permPayload);
  batch.set(doc(collection(db, ROLE_AUDIT_COLLECTION)), auditPayload);
  await batch.commit();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('role-access-requests-updated'));
  }

  return permPayload;
}

/**
 * บันทึกประวัติการเปลี่ยนสิทธิ์ลง role_audit/{autoId}
 */
export async function recordRoleAudit(params: {
  targetEmail: string;
  fromRole: string;
  toRole: string;
  byEmail: string;
  detail?: string;
}): Promise<void> {
  const payload: RoleAuditDoc = {
    targetEmail: params.targetEmail.trim().toLowerCase(),
    fromRole: params.fromRole,
    toRole: params.toRole,
    byEmail: params.byEmail.trim().toLowerCase(),
    at: Date.now(),
  };
  if (params.detail && params.detail.trim()) {
    payload.detail = params.detail.trim();
  }
  await addDoc(collection(db, ROLE_AUDIT_COLLECTION), payload);
}

/**
 * ดึงประวัติการเปลี่ยนสิทธิ์ทั้งหมดจาก role_audit เรียงจากล่าสุดไปเก่าสุด
 */
export async function fetchRoleAuditLogs(): Promise<RoleAuditDoc[]> {
  const snap = await getDocs(collection(db, ROLE_AUDIT_COLLECTION));
  const list: RoleAuditDoc[] = [];
  snap.forEach((d) => {
    const data = d.data() as Partial<RoleAuditDoc>;
    list.push({
      id: d.id,
      targetEmail: typeof data.targetEmail === 'string' ? data.targetEmail : '',
      fromRole: typeof data.fromRole === 'string' ? data.fromRole : '',
      toRole: typeof data.toRole === 'string' ? data.toRole : '',
      detail: typeof data.detail === 'string' && data.detail ? data.detail : undefined,
      byEmail: typeof data.byEmail === 'string' ? data.byEmail : '',
      at: typeof data.at === 'number' ? data.at : 0,
    });
  });
  list.sort((a, b) => b.at - a.at);
  return list;
}

/**
 * นับจำนวนแอดมินสูงสุดทั้งหมด (นับอีเมลแอดมินหลัก = 1 เสมอ + คนใน user_roles ที่ role === 'super')
 */
export function countTotalSuperAdmins(userRolesMap: Record<string, UserRoleDoc>): number {
  let count = HR_ADMIN_EMAILS.length; // อีเมลแอดมินหลักนับ = 1 เสมอ
  for (const [email, docData] of Object.entries(userRolesMap)) {
    const clean = email.trim().toLowerCase();
    if (!isHrAdminEmail(clean) && docData.role === 'super') {
      count += 1;
    }
  }
  return count;
}

/**
 * บันทึกหรือเปลี่ยนสิทธิ์ใน user_roles/{email} พร้อมตรวจเงื่อนไขความปลอดภัยและบันทึก role_audit
 * - ห้ามแก้สิทธิ์ของตัวเอง
 * - ห้ามลบหรือลดสิทธิ์อีเมลแอดมินหลัก
 * - ห้ามเปลี่ยนหรือลบจนเหลือแอดมินสูงสุดน้อยกว่า 2 คน (นับอีเมลแอดมินหลัก = 1 เสมอ)
 */
export async function saveUserRoleWithAudit(params: {
  targetEmail: string;
  newRole: SystemRole;
  displayName: string;
  employeeId?: string;
  actorEmail: string;
}): Promise<UserRoleDoc> {
  const cleanTargetEmail = (params.targetEmail || '').trim().toLowerCase();
  const cleanActorEmail = (
    auth.currentUser?.email ||
    params.actorEmail ||
    ''
  )
    .trim()
    .toLowerCase();

  if (!cleanTargetEmail) {
    throw new Error('ไม่พบอีเมลเป้าหมาย');
  }
  if (!isValidSystemRole(params.newRole)) {
    throw new Error('สิทธิ์ที่เลือกไม่ถูกต้อง');
  }
  if (cleanActorEmail && cleanTargetEmail === cleanActorEmail) {
    throw new Error('ห้ามแก้สิทธิ์ของตัวเอง');
  }
  if (isHrAdminEmail(cleanTargetEmail)) {
    throw new Error('ห้ามแก้ไขหรือลบสิทธิ์ของอีเมลแอดมินหลัก');
  }

  // โหลด user_roles ทั้งหมดเพื่อตรวจจำนวนแอดมินสูงสุด
  const allRoles = await fetchAllUserRoles();
  const existingDoc = allRoles[cleanTargetEmail];
  const fromRole: string = existingDoc ? existingDoc.role : 'employee';

  // ถ้าเดิมเป็น 'super' แล้วจะเปลี่ยนเป็นสิทธิ์อื่น ต้องตรวจว่าเหลือแอดมินสูงสุดอย่างน้อย 2 คนหรือไม่
  if (existingDoc?.role === 'super' && params.newRole !== 'super') {
    const simulatedMap: Record<string, UserRoleDoc> = { ...allRoles };
    simulatedMap[cleanTargetEmail] = {
      ...existingDoc,
      role: params.newRole,
    };
    const remainingSuperCount = countTotalSuperAdmins(simulatedMap);
    if (remainingSuperCount < 2) {
      throw new Error('ห้ามเปลี่ยนหรือลบจนเหลือแอดมินสูงสุดน้อยกว่า 2 คน');
    }
  }

  const now = Date.now();
  const payload: Record<string, unknown> = {
    role: params.newRole,
    displayName: (params.displayName || existingDoc?.displayName || cleanTargetEmail.split('@')[0]).trim(),
    updatedAt: now,
    updatedBy: cleanActorEmail || params.actorEmail || 'super_admin',
  };
  const finalEmployeeId = params.employeeId ?? existingDoc?.employeeId;
  if (finalEmployeeId) {
    payload.employeeId = finalEmployeeId;
  }

  await setDoc(doc(db, USER_ROLES_COLLECTION, cleanTargetEmail), payload);

  await recordRoleAudit({
    targetEmail: cleanTargetEmail,
    fromRole,
    toRole: params.newRole,
    byEmail: cleanActorEmail || params.actorEmail || 'super_admin',
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('role-access-requests-updated'));
  }

  return {
    email: cleanTargetEmail,
    role: params.newRole,
    displayName: String(payload.displayName),
    employeeId: finalEmployeeId,
    updatedAt: now,
    updatedBy: String(payload.updatedBy),
  };
}

/**
 * ถอนสิทธิ์ (ลบเอกสาร user_roles/{email}) พร้อมตรวจเงื่อนไขความปลอดภัยและบันทึก role_audit
 */
export async function revokeUserRoleWithAudit(params: {
  targetEmail: string;
  actorEmail: string;
}): Promise<void> {
  const cleanTargetEmail = (params.targetEmail || '').trim().toLowerCase();
  const cleanActorEmail = (
    auth.currentUser?.email ||
    params.actorEmail ||
    ''
  )
    .trim()
    .toLowerCase();

  if (!cleanTargetEmail) {
    throw new Error('ไม่พบอีเมลเป้าหมาย');
  }
  if (cleanActorEmail && cleanTargetEmail === cleanActorEmail) {
    throw new Error('ห้ามแก้สิทธิ์ของตัวเอง');
  }
  if (isHrAdminEmail(cleanTargetEmail)) {
    throw new Error('ห้ามลบอีเมลแอดมินหลัก');
  }

  const allRoles = await fetchAllUserRoles();
  const existingDoc = allRoles[cleanTargetEmail];
  if (!existingDoc) return;

  if (existingDoc.role === 'super') {
    const simulatedMap: Record<string, UserRoleDoc> = { ...allRoles };
    delete simulatedMap[cleanTargetEmail];
    const remainingSuperCount = countTotalSuperAdmins(simulatedMap);
    if (remainingSuperCount < 2) {
      throw new Error('ห้ามเปลี่ยนหรือลบจนเหลือแอดมินสูงสุดน้อยกว่า 2 คน');
    }
  }

  await deleteDoc(doc(db, USER_ROLES_COLLECTION, cleanTargetEmail));

  await recordRoleAudit({
    targetEmail: cleanTargetEmail,
    fromRole: existingDoc.role,
    toRole: 'revoked',
    byEmail: cleanActorEmail || params.actorEmail || 'super_admin',
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('role-access-requests-updated'));
  }
}

/**
 * ดึงคำขอสิทธิ์ตามอีเมลจาก access_requests/{emailตัวพิมพ์เล็ก}
 */
export async function fetchAccessRequestByEmail(
  email: string
): Promise<AccessRequestDoc | null> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) return null;
  const ref = doc(db, ACCESS_REQUESTS_COLLECTION, cleanEmail);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<AccessRequestDoc>;
  const status: AccessRequestStatus =
    data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending';
  return {
    email: cleanEmail,
    displayName: typeof data.displayName === 'string' ? data.displayName : cleanEmail.split('@')[0],
    photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
    status,
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
    decidedAt: typeof data.decidedAt === 'number' ? data.decidedAt : null,
    decidedBy: typeof data.decidedBy === 'string' ? data.decidedBy : null,
  };
}

/**
 * สร้างคำขอสิทธิ์ใหม่ (status = 'pending') ใน access_requests/{emailตัวพิมพ์เล็ก}
 */
export async function createPendingAccessRequest(params: {
  email: string;
  displayName: string;
  photoURL?: string;
}): Promise<AccessRequestDoc> {
  const cleanEmail = (params.email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('ไม่พบอีเมลสำหรับส่งคำขอสิทธิ์');
  const now = Date.now();
  const payload: AccessRequestDoc = {
    email: cleanEmail,
    displayName: (params.displayName || cleanEmail.split('@')[0]).trim(),
    photoURL: (params.photoURL || '').trim(),
    status: 'pending',
    createdAt: now,
    decidedAt: null,
    decidedBy: null,
  };
  await setDoc(doc(db, ACCESS_REQUESTS_COLLECTION, cleanEmail), payload);
  return payload;
}

/**
 * ดึงคำขอสิทธิ์ที่ยังรออนุมัติ (status === 'pending') ทั้งหมด
 */
export async function fetchPendingAccessRequests(): Promise<AccessRequestDoc[]> {
  const q = query(
    collection(db, ACCESS_REQUESTS_COLLECTION),
    where('status', '==', 'pending')
  );
  const snap = await getDocs(q);
  const list: AccessRequestDoc[] = [];
  snap.forEach((d) => {
    const cleanEmail = d.id.trim().toLowerCase();
    const data = d.data() as Partial<AccessRequestDoc>;
    list.push({
      email: cleanEmail,
      displayName: typeof data.displayName === 'string' ? data.displayName : cleanEmail.split('@')[0],
      photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
      status: 'pending',
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
      decidedAt: typeof data.decidedAt === 'number' ? data.decidedAt : null,
      decidedBy: typeof data.decidedBy === 'string' ? data.decidedBy : null,
    });
  });
  list.sort((a, b) => b.createdAt - a.createdAt);
  return list;
}

/**
 * นับจำนวนคำขอสิทธิ์ที่รออนุมัติ (status === 'pending')
 */
export async function fetchPendingAccessRequestsCount(): Promise<number> {
  const list = await fetchPendingAccessRequests();
  return list.length;
}

function computeDeterministicAnimalEmoji(identifier: string): string {
  const clean = (identifier || 'default').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return ANIMAL_LIST[hash % ANIMAL_LIST.length].emoji;
}

export type AccessRequestApproveMode = 'new_employee' | 'existing_employee' | 'role_only';

/**
 * อนุมัติคำขอสิทธิ์ใน access_requests/{email} รองรับ 3 แบบด้วย writeBatch (สำเร็จพร้อมกันหรือไม่สำเร็จเลย):
 * - 'new_employee' (ก. พนักงานใหม่): สร้าง users/{employeeId} + employee_logins/{employeeId} + user_roles/{email} + access_requests approved + role_audit
 * - 'existing_employee' (ข. ผูกกับพนักงานเดิม): เขียน employee_logins/{employeeId} + user_roles/{email} (พร้อม employeeId) + access_requests approved + role_audit
 * - 'role_only' (ค. สิทธิ์อย่างเดียว HR/ผู้บริหาร/super): เขียน user_roles/{email} + access_requests approved + role_audit
 */
export async function approveAccessRequestBatch(params: {
  mode: AccessRequestApproveMode;
  email: string;
  role: SystemRole;
  displayName: string;
  employeeId?: string;
  actorEmail: string;
}): Promise<{ employeeId?: string; username?: string }> {
  const cleanEmail = (params.email || '').trim().toLowerCase();
  const cleanActorEmail = (
    auth.currentUser?.email ||
    params.actorEmail ||
    ''
  )
    .trim()
    .toLowerCase();
  const actorBy = cleanActorEmail || params.actorEmail || 'super_admin';

  if (!cleanEmail) throw new Error('ไม่พบอีเมลคำขอสิทธิ์');
  if (!isValidSystemRole(params.role)) {
    throw new Error('สิทธิ์ที่เลือกไม่ถูกต้อง');
  }
  if (cleanActorEmail && cleanEmail === cleanActorEmail) {
    throw new Error('ห้ามแก้สิทธิ์ของตัวเอง');
  }
  if (isHrAdminEmail(cleanEmail)) {
    throw new Error('ห้ามใช้อีเมลแอดมินหลัก');
  }

  // ก่อนบันทึกทุกแบบ: เช็คว่าอีเมลนี้ยังไม่ได้ผูกกับพนักงานคนอื่น
  const dupQ = query(
    collection(db, EMPLOYEE_LOGINS_COLLECTION),
    where('email', '==', cleanEmail)
  );
  const dupSnap = await getDocs(dupQ);
  if (!dupSnap.empty) {
    const linkedEmpId = dupSnap.docs[0].id;
    throw new Error(
      `อีเมล ${cleanEmail} ถูกผูกกับพนักงาน (${linkedEmpId}) อยู่แล้ว ไม่สามารถบันทึกซ้ำได้`
    );
  }

  const now = Date.now();
  const cleanDisplayName = (params.displayName || cleanEmail.split('@')[0] || 'พนักงาน').trim();
  if (!cleanDisplayName) {
    throw new Error('กรุณากรอกชื่อที่แสดง');
  }

  const batch = writeBatch(db);
  let resolvedEmployeeId: string | undefined;
  let resolvedUsername: string | undefined;

  if (params.mode === 'new_employee') {
    if (params.role !== 'employee' && params.role !== 'supervisor') {
      throw new Error('สำหรับพนักงานใหม่ กรุณาเลือกสิทธิ์เป็น พนักงาน (employee) หรือ หัวหน้างาน (supervisor)');
    }

    // สร้าง employeeId = 'emp_' + ชื่อหน้าอีเมลแบบตัวพิมพ์เล็ก ตัดอักขระพิเศษ ถ้าซ้ำให้เติมเลขต่อท้าย
    const localPart = cleanEmail.split('@')[0] || 'user';
    const baseUsername = localPart.toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';

    const [usersSnap, linksSnap] = await Promise.all([
      getDocs(collection(db, 'users')),
      getDocs(collection(db, EMPLOYEE_LOGINS_COLLECTION)),
    ]);

    const takenUserIds = new Set<string>();
    const takenUsernames = new Set<string>();
    usersSnap.forEach((d) => {
      takenUserIds.add(d.id.toLowerCase());
      const uname = String(d.data()?.username || '').trim().toLowerCase();
      if (uname) takenUsernames.add(uname);
    });
    linksSnap.forEach((d) => {
      takenUserIds.add(d.id.toLowerCase());
    });

    let candidateUsername = baseUsername.slice(0, 80);
    let suffix = 2;
    while (
      takenUserIds.has(`emp_${candidateUsername}`) ||
      takenUsernames.has(candidateUsername)
    ) {
      candidateUsername = `${baseUsername.slice(0, 75)}${suffix}`;
      suffix++;
    }

    resolvedUsername = candidateUsername;
    resolvedEmployeeId = `emp_${candidateUsername}`;

    const newUserDoc = {
      uid: resolvedEmployeeId,
      username: resolvedUsername,
      name: cleanDisplayName.slice(0, 99),
      email: cleanEmail,
      role: 'employee',
      accountStatus: 'approved',
      approvedAt: now,
      approvedBy: actorBy.slice(0, 100),
      hasPin: false,
      workStatus: 'off_work',
      avatarEmoji: computeDeterministicAnimalEmoji(resolvedUsername),
      createdAt: now,
    };

    batch.set(doc(db, 'users', resolvedEmployeeId), newUserDoc);
    batch.set(doc(db, EMPLOYEE_LOGINS_COLLECTION, resolvedEmployeeId), {
      email: cleanEmail,
      linkedAt: now,
      linkedBy: actorBy,
    });
    if (!isHrAdminEmail(cleanEmail)) {
      batch.set(doc(db, LOGIN_INDEX_COLLECTION, cleanEmail), {
        employeeId: resolvedEmployeeId,
        updatedAt: now,
        updatedBy: actorBy,
      });
    }
    batch.set(doc(db, USER_ROLES_COLLECTION, cleanEmail), {
      role: params.role,
      displayName: cleanDisplayName,
      employeeId: resolvedEmployeeId,
      updatedAt: now,
      updatedBy: actorBy,
    });
  } else if (params.mode === 'existing_employee') {
    const targetEmpId = (params.employeeId || '').trim();
    if (!targetEmpId) {
      throw new Error('กรุณาเลือกพนักงานเดิมที่ต้องการผูก Gmail');
    }

    const existingLinkSnap = await getDoc(doc(db, EMPLOYEE_LOGINS_COLLECTION, targetEmpId));
    if (existingLinkSnap.exists() && existingLinkSnap.data()?.email) {
      throw new Error(`พนักงานรหัส ${targetEmpId} มีการผูก Gmail ไว้แล้ว`);
    }

    resolvedEmployeeId = targetEmpId;

    batch.set(doc(db, EMPLOYEE_LOGINS_COLLECTION, targetEmpId), {
      email: cleanEmail,
      linkedAt: now,
      linkedBy: actorBy,
    });
    if (!isHrAdminEmail(cleanEmail)) {
      batch.set(doc(db, LOGIN_INDEX_COLLECTION, cleanEmail), {
        employeeId: targetEmpId,
        updatedAt: now,
        updatedBy: actorBy,
      });
    }
    batch.set(doc(db, USER_ROLES_COLLECTION, cleanEmail), {
      role: params.role,
      displayName: cleanDisplayName,
      employeeId: targetEmpId,
      updatedAt: now,
      updatedBy: actorBy,
    });
  } else {
    // 'role_only' (ค. สิทธิ์อย่างเดียว HR/ผู้บริหาร/super)
    batch.set(doc(db, USER_ROLES_COLLECTION, cleanEmail), {
      role: params.role,
      displayName: cleanDisplayName,
      updatedAt: now,
      updatedBy: actorBy,
    });
  }

  // อัปเดต access_requests/{email} -> approved
  batch.set(
    doc(db, ACCESS_REQUESTS_COLLECTION, cleanEmail),
    {
      status: 'approved',
      decidedAt: now,
      decidedBy: actorBy,
    },
    { merge: true }
  );

  // บันทึก role_audit/{autoId}
  const auditRef = doc(collection(db, ROLE_AUDIT_COLLECTION));
  batch.set(auditRef, {
    targetEmail: cleanEmail,
    fromRole: 'pending_request',
    toRole: params.role,
    byEmail: actorBy,
    at: now,
  });

  await batch.commit();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('role-access-requests-updated'));
  }

  return {
    employeeId: resolvedEmployeeId,
    username: resolvedUsername,
  };
}

/**
 * อนุมัติคำขอสิทธิ์ใน access_requests/{email} พร้อมกำหนดสิทธิ์ใน user_roles/{email} และบันทึก role_audit
 */
export async function approveAccessRequestWithRole(params: {
  email: string;
  role: SystemRole;
  displayName: string;
  employeeId?: string;
  actorEmail: string;
}): Promise<void> {
  await approveAccessRequestBatch({
    mode: params.employeeId ? 'existing_employee' : 'role_only',
    email: params.email,
    role: params.role,
    displayName: params.displayName,
    employeeId: params.employeeId,
    actorEmail: params.actorEmail,
  });
}

/**
 * ปฏิเสธคำขอสิทธิ์ใน access_requests/{email} พร้อมบันทึก role_audit
 */
export async function rejectAccessRequest(params: {
  email: string;
  actorEmail: string;
}): Promise<void> {
  const cleanEmail = (params.email || '').trim().toLowerCase();
  const cleanActorEmail = (
    auth.currentUser?.email ||
    params.actorEmail ||
    ''
  )
    .trim()
    .toLowerCase();

  if (!cleanEmail) throw new Error('ไม่พบอีเมลคำขอสิทธิ์');

  await setDoc(
    doc(db, ACCESS_REQUESTS_COLLECTION, cleanEmail),
    {
      status: 'rejected',
      decidedAt: Date.now(),
      decidedBy: cleanActorEmail || params.actorEmail || 'super_admin',
    },
    { merge: true }
  );

  await recordRoleAudit({
    targetEmail: cleanEmail,
    fromRole: 'pending_request',
    toRole: 'rejected',
    byEmail: cleanActorEmail || params.actorEmail || 'super_admin',
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('role-access-requests-updated'));
  }
}

export const LEGACY_PIN_FIELDS = [
  'pin',
  'pinHash',
  'pinSalt',
  'hasPin',
  'password',
  'pinCode',
  'passcode',
  'passwordResetRequested',
  'passwordResetRequestedAt',
] as const;

export interface PurgeLegacyPinResult {
  totalUsersScanned: number;
  updatedUsersCount: number;
  totalFieldsRemoved: number;
  removedFieldCounts: Record<string, number>;
}

/**
 * ล้างฟิลด์ PIN เก่าทั้งหมดออกจากเอกสาร users ทุกคนด้วย writeBatch (เฉพาะแอดมินสูงสุด)
 */
export async function purgeLegacyPinFieldsFromUsers(): Promise<PurgeLegacyPinResult> {
  const snap = await getDocs(collection(db, 'users'));
  const totalUsersScanned = snap.size;
  let updatedUsersCount = 0;
  let totalFieldsRemoved = 0;
  const removedFieldCounts: Record<string, number> = {};

  const docsToUpdate: Array<{ ref: ReturnType<typeof doc>; payload: Record<string, any> }> = [];

  snap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    const payload: Record<string, any> = {};
    let hasAnyLegacyField = false;

    for (const field of LEGACY_PIN_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(data, field)) {
        payload[field] = deleteField();
        removedFieldCounts[field] = (removedFieldCounts[field] || 0) + 1;
        totalFieldsRemoved++;
        hasAnyLegacyField = true;
      }
    }

    if (hasAnyLegacyField) {
      docsToUpdate.push({ ref: docSnap.ref, payload });
    }
  });

  // แบ่งเขียนด้วย writeBatch ทีละไม่เกิน 450 เอกสารตามข้อจำกัดของ Firestore
  const CHUNK_SIZE = 450;
  for (let i = 0; i < docsToUpdate.length; i += CHUNK_SIZE) {
    const chunk = docsToUpdate.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach(({ ref, payload }) => {
      batch.update(ref, payload);
    });
    await batch.commit();
    updatedUsersCount += chunk.length;
  }

  return {
    totalUsersScanned,
    updatedUsersCount,
    totalFieldsRemoved,
    removedFieldCounts,
  };
}

