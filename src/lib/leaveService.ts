import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  where,
} from 'firebase/firestore';
import { format } from 'date-fns';
import { th } from 'date-fns/locale';
import { db } from './firebase';
import { getOTCycleFromDate } from './otUtils';
import { fetchCycleSchedule } from './shiftScheduleService';
import { CycleScheduleDoc, LeaveRequest, LeaveStatus, LeaveType } from '../types';

export interface LeaveTypeConfig {
  key: LeaveType;
  label: string;
  shortLabel: string;
  annualQuota: number | null; // null = ยังไม่กำหนดจำนวนวัน
  minNoticeDays: number; // 0 = ไม่กำหนด, 3 = แจ้งล่วงหน้าอย่างน้อย 3 วัน
  countCalendarDays: boolean; // true = นับทุกวันตามปฏิทิน, false = ไม่นับ off / holiday
  description: string;
  badgeClass: string;
  dotClass: string;
  textClass: string;
  buttonBorderClass: string;
  buttonSelectedClass: string;
}

export const LEAVE_TYPE_ORDER: LeaveType[] = [
  'sick',
  'personal',
  'vacation',
  'maternity',
  'military',
];

export const LEAVE_TYPES: Record<LeaveType, LeaveTypeConfig> = {
  sick: {
    key: 'sick',
    label: 'ลาป่วย',
    shortLabel: 'ลาป่วย',
    annualQuota: 30,
    minNoticeDays: 0,
    countCalendarDays: false,
    description: '30 วันทำงานต่อปี (ไม่นับวันหยุด/นักขัตฤกษ์)',
    badgeClass:
      'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
    dotClass: 'bg-rose-500',
    textClass: 'text-rose-600 dark:text-rose-400',
    buttonBorderClass:
      'border-slate-200 dark:border-slate-700 hover:border-rose-400 hover:bg-rose-50/50 dark:hover:bg-rose-950/30',
    buttonSelectedClass:
      'border-rose-500 bg-rose-50 dark:bg-rose-950/60 ring-2 ring-rose-500/30 text-rose-900 dark:text-rose-100',
  },
  personal: {
    key: 'personal',
    label: 'ลากิจ',
    shortLabel: 'ลากิจ',
    annualQuota: null,
    minNoticeDays: 3,
    countCalendarDays: false,
    description: 'ยังไม่กำหนดจำนวนวัน · แจ้งล่วงหน้าอย่างน้อย 3 วัน',
    badgeClass:
      'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
    dotClass: 'bg-amber-500',
    textClass: 'text-amber-600 dark:text-amber-400',
    buttonBorderClass:
      'border-slate-200 dark:border-slate-700 hover:border-amber-400 hover:bg-amber-50/50 dark:hover:bg-amber-950/30',
    buttonSelectedClass:
      'border-amber-500 bg-amber-50 dark:bg-amber-950/60 ring-2 ring-amber-500/30 text-amber-900 dark:text-amber-100',
  },
  vacation: {
    key: 'vacation',
    label: 'พักร้อน',
    shortLabel: 'พักร้อน',
    annualQuota: null,
    minNoticeDays: 3,
    countCalendarDays: false,
    description: 'ยังไม่กำหนดจำนวนวัน · แจ้งล่วงหน้าอย่างน้อย 3 วัน',
    badgeClass:
      'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
    dotClass: 'bg-sky-500',
    textClass: 'text-sky-600 dark:text-sky-400',
    buttonBorderClass:
      'border-slate-200 dark:border-slate-700 hover:border-sky-400 hover:bg-sky-50/50 dark:hover:bg-sky-950/30',
    buttonSelectedClass:
      'border-sky-500 bg-sky-50 dark:bg-sky-950/60 ring-2 ring-sky-500/30 text-sky-900 dark:text-sky-100',
  },
  maternity: {
    key: 'maternity',
    label: 'ลาคลอด',
    shortLabel: 'ลาคลอด',
    annualQuota: 120,
    minNoticeDays: 0,
    countCalendarDays: true,
    description: '120 วันต่อปี (นับทุกวันตามปฏิทินรวมวันหยุด)',
    badgeClass:
      'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800',
    dotClass: 'bg-purple-500',
    textClass: 'text-purple-600 dark:text-purple-400',
    buttonBorderClass:
      'border-slate-200 dark:border-slate-700 hover:border-purple-400 hover:bg-purple-50/50 dark:hover:bg-purple-950/30',
    buttonSelectedClass:
      'border-purple-500 bg-purple-50 dark:bg-purple-950/60 ring-2 ring-purple-500/30 text-purple-900 dark:text-purple-100',
  },
  military: {
    key: 'military',
    label: 'ลารับราชการทหาร',
    shortLabel: 'รับราชการทหาร',
    annualQuota: 3,
    minNoticeDays: 0,
    countCalendarDays: false,
    description: '3 วันทำงานต่อปี (ไม่นับวันหยุด/นักขัตฤกษ์)',
    badgeClass:
      'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
    dotClass: 'bg-emerald-500',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    buttonBorderClass:
      'border-slate-200 dark:border-slate-700 hover:border-emerald-400 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30',
    buttonSelectedClass:
      'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 ring-2 ring-emerald-500/30 text-emerald-900 dark:text-emerald-100',
  },
};

export const LEAVE_STATUS_CONFIG: Record<
  LeaveStatus,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: 'รออนุมัติ',
    badgeClass:
      'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
  approved: {
    label: 'อนุมัติแล้ว',
    badgeClass:
      'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
  rejected: {
    label: 'ไม่อนุมัติ',
    badgeClass:
      'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  },
  cancelled: {
    label: 'ยกเลิกแล้ว',
    badgeClass:
      'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

export const THAI_MONTH_OPTIONS = [
  { value: 1, label: 'มกราคม' },
  { value: 2, label: 'กุมภาพันธ์' },
  { value: 3, label: 'มีนาคม' },
  { value: 4, label: 'เมษายน' },
  { value: 5, label: 'พฤษภาคม' },
  { value: 6, label: 'มิถุนายน' },
  { value: 7, label: 'กรกฎาคม' },
  { value: 8, label: 'สิงหาคม' },
  { value: 9, label: 'กันยายน' },
  { value: 10, label: 'ตุลาคม' },
  { value: 11, label: 'พฤศจิกายน' },
  { value: 12, label: 'ธันวาคม' },
];

export function getLeaveTypeConfig(leaveType: string): LeaveTypeConfig {
  if (leaveType in LEAVE_TYPES) {
    return LEAVE_TYPES[leaveType as LeaveType];
  }
  return LEAVE_TYPES.sick;
}

/**
 * แปลง YYYY-MM-DD เป็น Date แบบ local midnight โดยไม่เพี้ยนจาก timezone
 */
export function parseLocalDate(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
}

export function formatLocalDateISO(dt: Date): string {
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

export function formatThaiDate(dateStr: string): string {
  const dt = parseLocalDate(dateStr);
  if (!dt) return dateStr;
  const beYear = dt.getFullYear() + 543;
  return `${format(dt, 'd MMM', { locale: th })} ${beYear}`;
}

export function formatThaiDateShort(dateStr: string): string {
  const dt = parseLocalDate(dateStr);
  if (!dt) return dateStr;
  return format(dt, 'd MMM', { locale: th });
}

export function formatThaiDateRange(startDate: string, endDate: string): string {
  if (!startDate) return '-';
  if (!endDate || startDate === endDate) {
    return formatThaiDate(startDate);
  }
  return `${formatThaiDate(startDate)} - ${formatThaiDate(endDate)}`;
}

/**
 * สร้างรายการวันที่ทั้งหมดระหว่าง startDate ถึง endDate (รวมหัวท้าย) สูงสุด 366 วัน
 */
export function enumerateDates(startDate: string, endDate: string): string[] {
  const start = parseLocalDate(startDate);
  const end = parseLocalDate(endDate);
  if (!start || !end || end < start) return [];

  const result: string[] = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  while (cur <= end && result.length < 366) {
    result.push(formatLocalDateISO(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return result;
}

/**
 * หารายการ cycleKey (รอบ 26-25) ที่ไม่ซ้ำกันทั้งหมดสำหรับชุดวันที่
 */
export function getCycleKeysForDates(dates: string[]): string[] {
  const set = new Set<string>();
  for (const d of dates) {
    set.add(getOTCycleFromDate(d).cycleKey);
  }
  return Array.from(set).sort();
}

export interface LeaveCalculationResult {
  allCalendarDates: string[];
  countedDates: string[];
  dayCount: number;
  skippedOffDates: string[];
  skippedHolidayDates: string[];
  missingScheduleDates: string[];
  shortNotice: boolean;
  noticeDaysDiff: number;
}

/**
 * คำนวณจำนวนวันลาจริงจากตารางกะ
 * - ลาคลอด (maternity): นับทุกวันตามปฏิทิน
 * - ประเภทอื่น: ไม่นับวันที่เป็น off หรือ holiday; วันที่ไม่มีข้อมูลกะให้นับและแจ้งผู้ใช้
 */
export function calculateLeaveDays(params: {
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  employeeId: string;
  schedulesByCycle: Record<string, CycleScheduleDoc>;
  today?: Date;
}): LeaveCalculationResult {
  const { leaveType, startDate, endDate, employeeId, schedulesByCycle, today = new Date() } = params;
  const config = LEAVE_TYPES[leaveType];
  const allCalendarDates = enumerateDates(startDate, endDate);

  const countedDates: string[] = [];
  const skippedOffDates: string[] = [];
  const skippedHolidayDates: string[] = [];
  const missingScheduleDates: string[] = [];

  for (const d of allCalendarDates) {
    if (config.countCalendarDays) {
      countedDates.push(d);
      continue;
    }

    const cycleKey = getOTCycleFromDate(d).cycleKey;
    const cellVal = schedulesByCycle[cycleKey]?.days?.[employeeId]?.[d];

    if (cellVal === 'off') {
      skippedOffDates.push(d);
    } else if (cellVal === 'holiday') {
      skippedHolidayDates.push(d);
    } else if (!cellVal) {
      countedDates.push(d);
      missingScheduleDates.push(d);
    } else {
      countedDates.push(d);
    }
  }

  // ตรวจเงื่อนไขแจ้งล่วงหน้าอย่างน้อย minNoticeDays วัน
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const startDt = parseLocalDate(startDate);
  const noticeDaysDiff = startDt
    ? Math.round((startDt.getTime() - todayMidnight.getTime()) / (24 * 60 * 60 * 1000))
    : 0;
  const shortNotice = config.minNoticeDays > 0 && noticeDaysDiff < config.minNoticeDays;

  return {
    allCalendarDates,
    countedDates,
    dayCount: countedDates.length,
    skippedOffDates,
    skippedHolidayDates,
    missingScheduleDates,
    shortNotice,
    noticeDaysDiff,
  };
}

/**
 * นับวันลาที่ใช้ไปแล้วตามปีปฏิทิน จากรายการ dates เฉพาะใบที่ status === 'approved'
 */
export function countUsedLeaveDaysByYear(
  requests: LeaveRequest[],
  employeeId: string,
  year: number
): Record<LeaveType, number> {
  const counts: Record<LeaveType, number> = {
    sick: 0,
    personal: 0,
    vacation: 0,
    maternity: 0,
    military: 0,
  };
  const yearPrefix = `${year}-`;

  for (const req of requests) {
    if (req.employeeId !== employeeId) continue;
    if (req.status !== 'approved') continue;
    if (!(req.leaveType in counts)) continue;

    const datesArr = Array.isArray(req.dates) ? req.dates : [];
    let daysInYear = 0;
    for (const d of datesArr) {
      if (typeof d === 'string' && d.startsWith(yearPrefix)) {
        daysInYear++;
      }
    }
    counts[req.leaveType] += daysInYear;
  }

  return counts;
}

export interface YearlyQuotaBreakdown {
  year: number;
  usedDays: number;
  requestDays: number;
  quota: number | null;
  remainingBefore: number | null;
  remainingAfter: number | null;
  isOverQuota: boolean;
}

export interface LeaveQuotaEvaluation {
  byYear: YearlyQuotaBreakdown[];
  overQuota: boolean;
}

/**
 * ประเมินโควต้าตามปีปฏิทินจาก dates (รองรับการลาข้ามปี)
 */
export function evaluateLeaveQuota(params: {
  leaveType: LeaveType;
  countedDates: string[];
  existingRequests: LeaveRequest[];
  employeeId: string;
  fallbackYear?: number;
}): LeaveQuotaEvaluation {
  const { leaveType, countedDates, existingRequests, employeeId, fallbackYear } = params;
  const config = LEAVE_TYPES[leaveType];

  const requestDaysByYear = new Map<number, number>();
  for (const d of countedDates) {
    const yr = Number(d.slice(0, 4));
    if (!Number.isNaN(yr)) {
      requestDaysByYear.set(yr, (requestDaysByYear.get(yr) || 0) + 1);
    }
  }

  if (requestDaysByYear.size === 0 && fallbackYear) {
    requestDaysByYear.set(fallbackYear, 0);
  }

  const years = Array.from(requestDaysByYear.keys()).sort((a, b) => a - b);
  const byYear: YearlyQuotaBreakdown[] = [];
  let overQuota = false;

  for (const year of years) {
    const usedMap = countUsedLeaveDaysByYear(existingRequests, employeeId, year);
    const usedDays = usedMap[leaveType] || 0;
    const requestDays = requestDaysByYear.get(year) || 0;
    const quota = config.annualQuota;

    if (quota === null) {
      byYear.push({
        year,
        usedDays,
        requestDays,
        quota: null,
        remainingBefore: null,
        remainingAfter: null,
        isOverQuota: false,
      });
    } else {
      const remainingBefore = quota - usedDays;
      const remainingAfter = quota - (usedDays + requestDays);
      const yearOver = usedDays + requestDays > quota;
      if (yearOver) overQuota = true;

      byYear.push({
        year,
        usedDays,
        requestDays,
        quota,
        remainingBefore,
        remainingAfter,
        isOverQuota: yearOver,
      });
    }
  }

  return { byYear, overQuota };
}

/**
 * ตรวจสอบว่าช่วงวันที่ซ้ำกับใบลาที่รออนุมัติหรืออนุมัติแล้วของพนักงานคนนี้หรือไม่
 */
export function findOverlappingLeave(params: {
  startDate: string;
  endDate: string;
  existingRequests: LeaveRequest[];
  employeeId: string;
}): LeaveRequest | null {
  const { startDate, endDate, existingRequests, employeeId } = params;
  if (!startDate || !endDate || endDate < startDate) return null;

  for (const req of existingRequests) {
    if (req.employeeId !== employeeId) continue;
    if (req.status !== 'pending' && req.status !== 'approved') continue;
    if (!req.startDate || !req.endDate) continue;

    if (startDate <= req.endDate && endDate >= req.startDate) {
      return req;
    }
  }
  return null;
}

/**
 * โหลดตารางกะของทุกรอบที่ครอบคลุมช่วงวันที่ (รองรับ cache ภายนอก)
 */
export async function loadSchedulesForDateRange(
  startDate: string,
  endDate: string,
  cache?: Record<string, CycleScheduleDoc>
): Promise<Record<string, CycleScheduleDoc>> {
  const allDates = enumerateDates(startDate, endDate);
  const cycleKeys = getCycleKeysForDates(allDates);
  const result: Record<string, CycleScheduleDoc> = { ...(cache || {}) };

  const missingKeys = cycleKeys.filter((k) => !result[k]);
  if (missingKeys.length > 0) {
    const fetched = await Promise.all(
      missingKeys.map(async (k) => ({ key: k, doc: await fetchCycleSchedule(k) }))
    );
    for (const item of fetched) {
      result[item.key] = item.doc;
      if (cache) {
        cache[item.key] = item.doc;
      }
    }
  }

  return result;
}

// ===============================================================
// Firestore Operations (getDocs with where == only, NO onSnapshot)
// ===============================================================

/**
 * โหลดใบลาของพนักงานคนเดียวด้วย where('employeeId', '==', employeeId)
 * เรียงลำดับ createdAt ล่าสุดในหน้าเว็บ (ไม่ต้องสร้าง composite index)
 */
export async function fetchMyLeaveRequests(employeeId: string): Promise<LeaveRequest[]> {
  if (!employeeId) return [];
  const q = query(
    collection(db, 'leave_requests'),
    where('employeeId', '==', employeeId),
    limit(300)
  );
  const snap = await getDocs(q);
  const list: LeaveRequest[] = [];
  snap.forEach((docSnap) => {
    list.push({ id: docSnap.id, ...(docSnap.data() as Omit<LeaveRequest, 'id'>) });
  });
  list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return list;
}

/**
 * โหลดใบลาทั้งหมดสำหรับหน้า HR ด้วย getDocs + where('status', '==', ...) แยกแต่ละสถานะ
 * ไม่ใช้ onSnapshot และไม่ใช้ compound index
 */
export async function fetchAllLeaveRequests(): Promise<LeaveRequest[]> {
  const statuses: LeaveStatus[] = ['pending', 'approved', 'rejected', 'cancelled'];
  const snaps = await Promise.all(
    statuses.map((st) =>
      getDocs(
        query(
          collection(db, 'leave_requests'),
          where('status', '==', st),
          limit(st === 'approved' ? 500 : 300)
        )
      )
    )
  );

  const map = new Map<string, LeaveRequest>();
  for (const snap of snaps) {
    snap.forEach((docSnap) => {
      map.set(docSnap.id, { id: docSnap.id, ...(docSnap.data() as Omit<LeaveRequest, 'id'>) });
    });
  }

  const list = Array.from(map.values());
  list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return list;
}

/**
 * นับจำนวนใบลาที่รออนุมัติสำหรับ Badge ในเมนู (getDocs + where == เท่านั้น)
 */
export async function fetchPendingLeaveCount(
  employeeId: string,
  canViewAll: boolean
): Promise<number> {
  if (canViewAll) {
    const snap = await getDocs(
      query(collection(db, 'leave_requests'), where('status', '==', 'pending'), limit(200))
    );
    return snap.size;
  }
  if (!employeeId) return 0;
  const snap = await getDocs(
    query(collection(db, 'leave_requests'), where('employeeId', '==', employeeId), limit(200))
  );
  let pending = 0;
  snap.forEach((docSnap) => {
    const d = docSnap.data();
    if (d.status === 'pending') pending++;
  });
  return pending;
}

export interface CreateLeaveRequestInput {
  employeeId: string;
  employeeName: string;
  employeeUsername?: string;
  employeeAvatarEmoji?: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  dates: string[];
  dayCount: number;
  reason: string;
  shortNotice: boolean;
  overQuota: boolean;
}

/**
 * สร้างใบลาใหม่ (ตรวจช่วงวันซ้ำล่าสุดจาก Firestore ก่อนสร้าง, ไม่เขียนค่า undefined)
 */
export async function createLeaveRequest(input: CreateLeaveRequestInput): Promise<string> {
  const trimmedReason = input.reason.trim();
  if (!trimmedReason) {
    throw new Error('กรุณาระบุเหตุผลการลา');
  }
  if (!input.dates || input.dates.length === 0 || input.dayCount <= 0) {
    throw new Error('ไม่พบวันทำงานที่จะนับเป็นวันลาในช่วงวันที่เลือก');
  }

  // ตรวจซ้ำกับข้อมูลล่าสุดของตัวเองบน Firestore
  const latestMine = await fetchMyLeaveRequests(input.employeeId);
  const overlap = findOverlappingLeave({
    startDate: input.startDate,
    endDate: input.endDate,
    existingRequests: latestMine,
    employeeId: input.employeeId,
  });
  if (overlap) {
    const typeLabel = getLeaveTypeConfig(overlap.leaveType).label;
    throw new Error(
      `ช่วงวันที่เลือกซ้ำกับใบ${typeLabel} (${formatThaiDateRange(overlap.startDate, overlap.endDate)}) ที่มีสถานะ${LEAVE_STATUS_CONFIG[overlap.status].label}`
    );
  }

  const now = Date.now();
  const payload: Record<string, unknown> = {
    employeeId: input.employeeId,
    employeeName: input.employeeName || 'พนักงาน',
    leaveType: input.leaveType,
    startDate: input.startDate,
    endDate: input.endDate,
    dates: input.dates,
    dayCount: input.dates.length,
    reason: trimmedReason,
    shortNotice: Boolean(input.shortNotice),
    overQuota: Boolean(input.overQuota),
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    adminComment: null,
    scheduleBackup: null,
    createdAt: now,
    updatedAt: now,
  };

  if (input.employeeUsername) {
    payload.employeeUsername = input.employeeUsername;
  }
  if (input.employeeAvatarEmoji) {
    payload.employeeAvatarEmoji = input.employeeAvatarEmoji;
  }

  const ref = await addDoc(collection(db, 'leave_requests'), payload);
  return ref.id;
}

/**
 * พนักงานลบใบลาของตนเอง (เฉพาะตอนสถานะ pending เท่านั้น)
 */
export async function deletePendingLeaveRequest(leaveId: string): Promise<void> {
  await deleteDoc(doc(db, 'leave_requests', leaveId));
}

/**
 * HR อนุมัติใบลาด้วย runTransaction:
 * - อ่านใบลาและ schedule ของทุกรอบ 26-25 ที่เกี่ยวข้อง
 * - ถ้าใบไม่ใช่ pending ให้หยุดทันที
 * - ใส่ค่า 'leave' ให้พนักงานคนนั้นเฉพาะวันที่อยู่ใน dates ห้ามทับ off หรือ holiday และห้ามแก้ข้อมูลของคนอื่น
 * - เก็บค่าเดิมไว้ใน scheduleBackup (เก็บ null ถ้าเดิมไม่มีค่า เพื่อไม่เขียน undefined)
 */
export async function approveLeaveRequest(
  leaveId: string,
  reviewerName: string,
  adminComment?: string
): Promise<void> {
  const leaveRef = doc(db, 'leave_requests', leaveId);

  await runTransaction(db, async (transaction) => {
    // 1. READ PHASE
    const leaveSnap = await transaction.get(leaveRef);
    if (!leaveSnap.exists()) {
      throw new Error('ไม่พบใบลานี้ในระบบ');
    }

    const leaveData = leaveSnap.data() as Omit<LeaveRequest, 'id'>;
    if (leaveData.status !== 'pending') {
      throw new Error('ใบลานี้ไม่ได้อยู่ในสถานะรออนุมัติแล้ว (อาจถูกดำเนินการไปแล้ว)');
    }

    const dates = Array.isArray(leaveData.dates) ? leaveData.dates : [];
    const cycleKeys = getCycleKeysForDates(dates);

    const scheduleSnaps = await Promise.all(
      cycleKeys.map(async (cycleKey) => {
        const ref = doc(db, 'system_settings', `schedule_${cycleKey}`);
        const snap = await transaction.get(ref);
        return { cycleKey, ref, snap };
      })
    );

    // 2. COMPUTE PHASE
    const datesByCycle = new Map<string, string[]>();
    for (const d of dates) {
      const ck = getOTCycleFromDate(d).cycleKey;
      const arr = datesByCycle.get(ck) || [];
      arr.push(d);
      datesByCycle.set(ck, arr);
    }

    const scheduleBackup: Record<string, string | null> = {};
    const scheduleWrites: Array<{
      ref: ReturnType<typeof doc>;
      data: CycleScheduleDoc;
    }> = [];

    const now = Date.now();
    const empId = leaveData.employeeId;

    for (const { cycleKey, ref, snap } of scheduleSnaps) {
      const existingData: CycleScheduleDoc = snap.exists()
        ? (snap.data() as CycleScheduleDoc)
        : { days: {} };

      const clonedDays: Record<string, Record<string, string>> = {
        ...(existingData.days || {}),
      };
      const empDays: Record<string, string> = { ...(clonedDays[empId] || {}) };

      let changed = false;
      const cycleDates = datesByCycle.get(cycleKey) || [];

      for (const d of cycleDates) {
        const curVal = empDays[d];
        // ห้ามทับวัน off หรือ holiday (และถ้าเป็น leave อยู่แล้วไม่ต้องทับซ้ำ)
        if (curVal === 'off' || curVal === 'holiday' || curVal === 'leave') {
          continue;
        }
        scheduleBackup[d] = typeof curVal === 'string' && curVal.length > 0 ? curVal : null;
        empDays[d] = 'leave';
        changed = true;
      }

      if (changed) {
        clonedDays[empId] = empDays;
        scheduleWrites.push({
          ref,
          data: {
            days: clonedDays,
            updatedAt: now,
            updatedBy: reviewerName || 'HR',
          },
        });
      }
    }

    // 3. WRITE PHASE
    for (const w of scheduleWrites) {
      transaction.set(w.ref, w.data);
    }

    const trimmedComment = (adminComment || '').trim();
    transaction.update(leaveRef, {
      status: 'approved',
      reviewedBy: reviewerName || 'HR',
      reviewedAt: now,
      adminComment: trimmedComment.length > 0 ? trimmedComment : null,
      scheduleBackup,
      updatedAt: now,
    });
  });
}

/**
 * HR ไม่อนุมัติใบลา (ต้องใส่เหตุผล)
 */
export async function rejectLeaveRequest(
  leaveId: string,
  reviewerName: string,
  reason: string
): Promise<void> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new Error('กรุณาระบุเหตุผลที่ไม่อนุมัติ');
  }

  const leaveRef = doc(db, 'leave_requests', leaveId);

  await runTransaction(db, async (transaction) => {
    const leaveSnap = await transaction.get(leaveRef);
    if (!leaveSnap.exists()) {
      throw new Error('ไม่พบใบลานี้ในระบบ');
    }

    const leaveData = leaveSnap.data() as Omit<LeaveRequest, 'id'>;
    if (leaveData.status !== 'pending') {
      throw new Error('ใบลานี้ไม่ได้อยู่ในสถานะรออนุมัติแล้ว');
    }

    const now = Date.now();
    transaction.update(leaveRef, {
      status: 'rejected',
      reviewedBy: reviewerName || 'HR',
      reviewedAt: now,
      adminComment: trimmedReason,
      updatedAt: now,
    });
  });
}

/**
 * HR ยกเลิกใบลาที่อนุมัติแล้ว (ต้องใส่เหตุผล) ด้วย runTransaction:
 * - คืนค่าเดิมจาก scheduleBackup เฉพาะวันที่ในตารางกะยังเป็น 'leave' อยู่เท่านั้น
 * - ห้ามแก้ข้อมูลของพนักงานคนอื่น
 */
export async function cancelApprovedLeaveRequest(
  leaveId: string,
  reviewerName: string,
  reason: string
): Promise<void> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new Error('กรุณาระบุเหตุผลที่ยกเลิกใบลา');
  }

  const leaveRef = doc(db, 'leave_requests', leaveId);

  await runTransaction(db, async (transaction) => {
    // 1. READ PHASE
    const leaveSnap = await transaction.get(leaveRef);
    if (!leaveSnap.exists()) {
      throw new Error('ไม่พบใบลานี้ในระบบ');
    }

    const leaveData = leaveSnap.data() as Omit<LeaveRequest, 'id'>;
    if (leaveData.status !== 'approved') {
      throw new Error('สามารถยกเลิกได้เฉพาะใบลาที่อนุมัติแล้วเท่านั้น');
    }

    const backup: Record<string, string | null> =
      leaveData.scheduleBackup && typeof leaveData.scheduleBackup === 'object'
        ? leaveData.scheduleBackup
        : {};
    const backedUpDates = Object.keys(backup);
    const cycleKeys = getCycleKeysForDates(backedUpDates);

    const scheduleSnaps = await Promise.all(
      cycleKeys.map(async (cycleKey) => {
        const ref = doc(db, 'system_settings', `schedule_${cycleKey}`);
        const snap = await transaction.get(ref);
        return { cycleKey, ref, snap };
      })
    );

    // 2. COMPUTE PHASE
    const datesByCycle = new Map<string, string[]>();
    for (const d of backedUpDates) {
      const ck = getOTCycleFromDate(d).cycleKey;
      const arr = datesByCycle.get(ck) || [];
      arr.push(d);
      datesByCycle.set(ck, arr);
    }

    const scheduleWrites: Array<{
      ref: ReturnType<typeof doc>;
      data: CycleScheduleDoc;
    }> = [];

    const now = Date.now();
    const empId = leaveData.employeeId;

    for (const { cycleKey, ref, snap } of scheduleSnaps) {
      if (!snap.exists()) continue;

      const existingData = snap.data() as CycleScheduleDoc;
      const clonedDays: Record<string, Record<string, string>> = {
        ...(existingData.days || {}),
      };
      const empDays: Record<string, string> = { ...(clonedDays[empId] || {}) };

      let changed = false;
      const cycleDates = datesByCycle.get(cycleKey) || [];

      for (const d of cycleDates) {
        // คืนค่าเดิมเฉพาะวันที่ยังเป็น 'leave' เท่านั้น
        if (empDays[d] !== 'leave') {
          continue;
        }
        const originalVal = backup[d];
        if (typeof originalVal === 'string' && originalVal.length > 0) {
          empDays[d] = originalVal;
        } else {
          delete empDays[d];
        }
        changed = true;
      }

      if (changed) {
        clonedDays[empId] = empDays;
        scheduleWrites.push({
          ref,
          data: {
            days: clonedDays,
            updatedAt: now,
            updatedBy: reviewerName || 'HR',
          },
        });
      }
    }

    // 3. WRITE PHASE
    for (const w of scheduleWrites) {
      transaction.set(w.ref, w.data);
    }

    transaction.update(leaveRef, {
      status: 'cancelled',
      reviewedBy: reviewerName || 'HR',
      reviewedAt: now,
      adminComment: trimmedReason,
      updatedAt: now,
    });
  });
}
