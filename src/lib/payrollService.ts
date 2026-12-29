import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  AdvanceRequest,
  HRPrivateData,
  OvertimeRequest,
  PayrollEmployeeSnapshot,
  PayrollItemDefinition,
  PayrollOTLines,
  PayrollSalaryProration,
  PayrollSettingsDoc,
  PayrollSlip,
  PayrollSlipItem,
} from '../types';
import {
  calculateMonthlySSODeduction,
  DEFAULT_SSO_CAP_AMOUNT,
  DEFAULT_SSO_RATE_PERCENT,
} from './hrService';
import { getOTCycleInfo } from './otUtils';

export const DEFAULT_COMPANY_NAME = 'Thunder Cloud';

export function round2(val: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function getDefaultPayItems(): PayrollItemDefinition[] {
  return [
    {
      id: 'earning_commission',
      name: 'ค่าคอม',
      nameEn: 'Commission',
      type: 'earning',
      enabled: true,
    },
    {
      id: 'earning_bonus',
      name: 'โบนัส',
      nameEn: 'Bonus',
      type: 'earning',
      enabled: true,
    },
    {
      id: 'earning_allowance',
      name: 'เบี้ยเลี้ยง/ค่าครองชีพ',
      nameEn: 'Allowance / Living',
      type: 'earning',
      enabled: true,
    },
    {
      id: 'earning_other',
      name: 'เงินได้อื่นๆ',
      nameEn: 'Other Earnings',
      type: 'earning',
      enabled: true,
    },
    {
      id: 'deduction_absence',
      name: 'หักขาด/ลา/สาย',
      nameEn: 'Absence / Leave / Late',
      type: 'deduction',
      enabled: true,
    },
    {
      id: 'deduction_student_loan',
      name: 'เงินกู้ยืม กยศ./กรอ.',
      nameEn: 'Student Loan (SLF)',
      type: 'deduction',
      enabled: true,
    },
    {
      id: 'deduction_other',
      name: 'รายการหักอื่นๆ',
      nameEn: 'Other Deductions',
      type: 'deduction',
      enabled: true,
    },
  ];
}

export function getDefaultPayDate(cycleKey: string): string {
  const parts = (cycleKey || '').trim().split('-').map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    const now = new Date();
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(last)}`;
  }
  const [year, month] = parts;
  if (month < 1 || month > 12) {
    return `${cycleKey}-28`;
  }
  const lastDay = new Date(year, month, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(lastDay)}`;
}

export function getDefaultPayrollSettings(): PayrollSettingsDoc {
  return {
    companyName: DEFAULT_COMPANY_NAME,
    logoDataUrl: '',
    otMultiplierHolidayInHours: null,
    otMultiplierHolidayAfterHours: null,
    otMultiplierWorkday: null,
    otMultiplierUnspecified: null,
    payItems: getDefaultPayItems(),
    usedPayItemIds: [],
    defaultPayDates: {},
    employeeCodePrefix: 'TDE',
    legalCompanyName: '',
    companyAddress: '',
    companyTaxId: '',
    ssoEmployerAccount: '',
    signerName: '',
    signatureDataUrl: '',
  };
}

export function areOTMultipliersComplete(settings: PayrollSettingsDoc | null | undefined): boolean {
  if (!settings) return false;
  const fields = [
    settings.otMultiplierHolidayInHours,
    settings.otMultiplierHolidayAfterHours,
    settings.otMultiplierWorkday,
    settings.otMultiplierUnspecified,
  ];
  return fields.every(
    (v) => v !== null && v !== undefined && typeof v === 'number' && Number.isFinite(v) && v >= 0
  );
}

/**
 * โหลดการตั้งค่าสลิปเงินเดือนจาก system_settings/payroll_settings ด้วย getDoc ครั้งเดียว
 * ถ้ายังไม่มีเอกสาร จะคืนค่าเริ่มต้น (ตัวคูณ OT เป็น null ให้แอดมินกรอกเอง)
 * ถ้าเกิด error ในการโหลด จะ throw ออกไปเพื่อให้หน้าจอแจ้งเตือนและปิดปุ่มบันทึก
 */
export async function fetchPayrollSettings(): Promise<PayrollSettingsDoc> {
  try {
    const snap = await getDoc(doc(db, 'system_settings', 'payroll_settings'));
    if (snap.exists()) {
      const data = snap.data() as Partial<PayrollSettingsDoc>;
      const parseMult = (v: unknown): number | null => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 ? n : null;
      };
      return {
        companyName:
          typeof data.companyName === 'string' && data.companyName.trim()
            ? data.companyName.trim()
            : DEFAULT_COMPANY_NAME,
        logoDataUrl: typeof data.logoDataUrl === 'string' ? data.logoDataUrl : '',
        otMultiplierHolidayInHours: parseMult(data.otMultiplierHolidayInHours),
        otMultiplierHolidayAfterHours: parseMult(data.otMultiplierHolidayAfterHours),
        otMultiplierWorkday: parseMult(data.otMultiplierWorkday),
        otMultiplierUnspecified: parseMult(data.otMultiplierUnspecified),
        payItems: Array.isArray(data.payItems) ? data.payItems : getDefaultPayItems(),
        usedPayItemIds: Array.isArray(data.usedPayItemIds) ? data.usedPayItemIds : [],
        defaultPayDates:
          data.defaultPayDates && typeof data.defaultPayDates === 'object'
            ? data.defaultPayDates
            : {},
        employeeCodePrefix:
          typeof data.employeeCodePrefix === 'string' && data.employeeCodePrefix.trim()
            ? data.employeeCodePrefix.trim()
            : 'TDE',
        legalCompanyName:
          typeof data.legalCompanyName === 'string' ? data.legalCompanyName.trim() : '',
        companyAddress:
          typeof data.companyAddress === 'string' ? data.companyAddress.trim() : '',
        companyTaxId: typeof data.companyTaxId === 'string' ? data.companyTaxId.trim() : '',
        ssoEmployerAccount:
          typeof data.ssoEmployerAccount === 'string' ? data.ssoEmployerAccount.trim() : '',
        signerName: typeof data.signerName === 'string' ? data.signerName.trim() : '',
        signatureDataUrl:
          typeof data.signatureDataUrl === 'string' ? data.signatureDataUrl : '',
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
    }
    return getDefaultPayrollSettings();
  } catch (err) {
    console.error('Error fetching system_settings/payroll_settings:', err);
    throw err;
  }
}

/**
 * บันทึกการตั้งค่าสลิปเงินเดือนลง system_settings/payroll_settings
 */
export async function savePayrollSettings(
  settings: PayrollSettingsDoc,
  updatedBy: string
): Promise<PayrollSettingsDoc> {
  const payload: PayrollSettingsDoc = {
    companyName: (settings.companyName || '').trim() || DEFAULT_COMPANY_NAME,
    logoDataUrl: typeof settings.logoDataUrl === 'string' ? settings.logoDataUrl : '',
    otMultiplierHolidayInHours:
      settings.otMultiplierHolidayInHours !== null &&
      settings.otMultiplierHolidayInHours !== undefined &&
      Number.isFinite(Number(settings.otMultiplierHolidayInHours))
        ? round2(Number(settings.otMultiplierHolidayInHours))
        : null,
    otMultiplierHolidayAfterHours:
      settings.otMultiplierHolidayAfterHours !== null &&
      settings.otMultiplierHolidayAfterHours !== undefined &&
      Number.isFinite(Number(settings.otMultiplierHolidayAfterHours))
        ? round2(Number(settings.otMultiplierHolidayAfterHours))
        : null,
    otMultiplierWorkday:
      settings.otMultiplierWorkday !== null &&
      settings.otMultiplierWorkday !== undefined &&
      Number.isFinite(Number(settings.otMultiplierWorkday))
        ? round2(Number(settings.otMultiplierWorkday))
        : null,
    otMultiplierUnspecified:
      settings.otMultiplierUnspecified !== null &&
      settings.otMultiplierUnspecified !== undefined &&
      Number.isFinite(Number(settings.otMultiplierUnspecified))
        ? round2(Number(settings.otMultiplierUnspecified))
        : null,
    payItems: settings.payItems.map((item) => ({
      id: item.id,
      name: item.name.trim(),
      nameEn: (item.nameEn || '').trim(),
      type: item.type === 'deduction' ? 'deduction' : 'earning',
      enabled: Boolean(item.enabled),
    })),
    usedPayItemIds: Array.from(new Set(settings.usedPayItemIds || [])),
    defaultPayDates: settings.defaultPayDates || {},
    employeeCodePrefix: (settings.employeeCodePrefix || '').trim() || 'TDE',
    legalCompanyName: (settings.legalCompanyName || '').trim(),
    companyAddress: (settings.companyAddress || '').trim(),
    companyTaxId: (settings.companyTaxId || '').trim(),
    ssoEmployerAccount: (settings.ssoEmployerAccount || '').trim(),
    signerName: (settings.signerName || '').trim(),
    signatureDataUrl:
      typeof settings.signatureDataUrl === 'string' ? settings.signatureDataUrl : '',
    updatedAt: Date.now(),
    updatedBy,
  };

  await setDoc(doc(db, 'system_settings', 'payroll_settings'), payload);
  return payload;
}

/**
 * ตรวจสอบว่ารายการ payItem เคยถูกใช้ในสลิปที่ยืนยันแล้ว (status === 'confirmed') หรือไม่
 */
export async function checkPayItemUsedInConfirmedSlips(
  itemId: string,
  settings: PayrollSettingsDoc,
  loadedSlipsMap?: Record<string, PayrollSlip | null>
): Promise<boolean> {
  if (settings.usedPayItemIds?.includes(itemId)) {
    return true;
  }

  if (loadedSlipsMap) {
    for (const slip of Object.values(loadedSlipsMap)) {
      if (
        slip &&
        slip.status === 'confirmed' &&
        slip.items?.some((it) => it.id === itemId && Number(it.amount) > 0)
      ) {
        return true;
      }
    }
  }

  try {
    const q = query(
      collection(db, 'payroll_slips'),
      where('status', '==', 'confirmed'),
      limit(100)
    );
    const snap = await getDocs(q);
    let found = false;
    snap.forEach((docSnap) => {
      if (found) return;
      const data = docSnap.data() as Partial<PayrollSlip>;
      if (
        Array.isArray(data.items) &&
        data.items.some((it) => it.id === itemId && Number(it.amount) > 0)
      ) {
        found = true;
      }
    });
    return found;
  } catch {
    return false;
  }
}

export function getPayrollSlipDocId(cycleKey: string, employeeId: string): string {
  return `${cycleKey}_${employeeId}`;
}

export function getYearFromCycleKey(cycleKey: string): number {
  const parts = (cycleKey || '').split('-');
  const y = parseInt(parts[0], 10);
  return Number.isFinite(y) ? y : new Date().getFullYear();
}

/**
 * โหลดสลิปเงินเดือนรายบุคคลจาก payroll_slips/{cycleKey}_{employeeId} ด้วย getDoc
 */
export async function fetchPayrollSlip(
  cycleKey: string,
  employeeId: string
): Promise<PayrollSlip | null> {
  const docId = getPayrollSlipDocId(cycleKey, employeeId);
  try {
    const snap = await getDoc(doc(db, 'payroll_slips', docId));
    if (snap.exists()) {
      const data = snap.data() as PayrollSlip;
      return {
        ...data,
        id: docId,
      };
    }
    return null;
  } catch (err) {
    console.error(`Error fetching payroll_slips/${docId}:`, err);
    throw err;
  }
}

export interface ApprovedOTHoursByType {
  holiday_in_hours: number;
  holiday_after_hours: number;
  workday: number;
  unspecified: number;
  totalHours: number;
}

/**
 * ดึงชั่วโมง OT ที่อนุมัติแล้ว (status === 'approved') ของพนักงานในรอบนั้น
 * ด้วย where('employeeId', '==', employeeId) และ where('cyclePeriod', '==', cycleKey)
 * ห้ามดึงทั้ง collection
 */
export async function fetchEmployeeCycleApprovedOT(
  employeeId: string,
  cycleKey: string
): Promise<ApprovedOTHoursByType> {
  try {
    const q = query(
      collection(db, 'overtime_requests'),
      where('employeeId', '==', employeeId),
      where('cyclePeriod', '==', cycleKey)
    );
    const snap = await getDocs(q);

    let holidayInHours = 0;
    let holidayAfterHours = 0;
    let workday = 0;
    let unspecified = 0;

    snap.forEach((docSnap) => {
      const data = docSnap.data() as Omit<OvertimeRequest, 'id'>;
      if (data.status !== 'approved') return;

      const h = Number(data.hours) || 0;
      if (h <= 0) return;

      if (data.otType === 'holiday_in_hours') {
        holidayInHours += h;
      } else if (data.otType === 'holiday_after_hours') {
        holidayAfterHours += h;
      } else if (data.otType === 'workday') {
        workday += h;
      } else {
        unspecified += h;
      }
    });

    const rHolidayIn = round2(holidayInHours);
    const rHolidayAfter = round2(holidayAfterHours);
    const rWorkday = round2(workday);
    const rUnspecified = round2(unspecified);

    return {
      holiday_in_hours: rHolidayIn,
      holiday_after_hours: rHolidayAfter,
      workday: rWorkday,
      unspecified: rUnspecified,
      totalHours: round2(rHolidayIn + rHolidayAfter + rWorkday + rUnspecified),
    };
  } catch (err) {
    console.error(`Error fetching approved OT for ${employeeId} in ${cycleKey}:`, err);
    throw err;
  }
}

/**
 * ดึงยอดเบิกเงินล่วงหน้าที่อนุมัติแล้ว (status === 'approved') ของพนักงานในรอบนั้น
 * ด้วย where('employeeId', '==', employeeId) และ where('cyclePeriod', '==', cycleKey)
 */
export async function fetchEmployeeCycleApprovedAdvance(
  employeeId: string,
  cycleKey: string
): Promise<number> {
  try {
    const q = query(
      collection(db, 'advance_requests'),
      where('employeeId', '==', employeeId),
      where('cyclePeriod', '==', cycleKey)
    );
    const snap = await getDocs(q);

    let total = 0;
    snap.forEach((docSnap) => {
      const data = docSnap.data() as Omit<AdvanceRequest, 'id'>;
      if (data.status !== 'approved') return;
      total += Number(data.amount) || 0;
    });

    return round2(total);
  } catch (err) {
    console.error(`Error fetching approved advance for ${employeeId} in ${cycleKey}:`, err);
    throw err;
  }
}

/**
 * ดึงสลิปที่ยืนยันแล้ว (status === 'confirmed') ของพนักงานในปีเดียวกัน
 * ด้วย where('employeeId', '==', employeeId) และ where('year', '==', year)
 */
export async function fetchEmployeeYearConfirmedSlips(
  employeeId: string,
  year: number
): Promise<PayrollSlip[]> {
  try {
    const q = query(
      collection(db, 'payroll_slips'),
      where('employeeId', '==', employeeId),
      where('year', '==', year)
    );
    const snap = await getDocs(q);

    const list: PayrollSlip[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as PayrollSlip;
      if (data.status === 'confirmed') {
        list.push({
          ...data,
          id: docSnap.id,
        });
      }
    });

    return list;
  } catch (err) {
    console.error(`Error fetching year confirmed slips for ${employeeId} (${year}):`, err);
    throw err;
  }
}

const THAI_SHORT_MONTHS_LABEL = [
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

interface ParsedLocalDate {
  year: number;
  month: number;
  day: number;
  date: Date;
}

/**
 * แปลงสตริง YYYY-MM-DD เป็นวันที่ท้องถิ่น (Local Date) และตรวจสอบว่ามีอยู่จริงในปฏิทิน
 * ป้องกันปัญหาเขตเวลาจากการใช้ new Date("YYYY-MM-DD") ซึ่งตีความเป็น UTC
 */
function parseLocalDateYMD(dateStr?: string | null): ParsedLocalDate | null {
  const trimmed = (dateStr || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const localDate = new Date(year, month - 1, day);
  if (
    localDate.getFullYear() !== year ||
    localDate.getMonth() !== month - 1 ||
    localDate.getDate() !== day
  ) {
    return null;
  }

  return { year, month, day, date: localDate };
}

function compareParsedDates(a: ParsedLocalDate, b: ParsedLocalDate): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

/**
 * นับจำนวนวันปฏิทินตั้งแต่วันเริ่มต้นถึงวันสิ้นสุด (นับรวมทั้งสองวัน)
 * ใช้เลขวันปฏิทินท้องถิ่นที่ตรวจสอบแล้วแปลงเป็นวันจำนวนเต็มเพื่อไม่ให้ DST/เขตเวลาทำให้คลาด 1 วัน
 */
function countCalendarDaysInclusive(from: ParsedLocalDate, to: ParsedLocalDate): number {
  const fromDayIndex = Date.UTC(from.year, from.month - 1, from.day);
  const toDayIndex = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toDayIndex - fromDayIndex) / 86400000) + 1;
}

function formatThaiDayMonthShort(parsed: ParsedLocalDate): string {
  return `${parsed.day} ${THAI_SHORT_MONTHS_LABEL[parsed.month - 1]}`;
}

export function formatStartDateThaiDayMonth(dateStr?: string | null): string {
  const parsed = parseLocalDateYMD(dateStr);
  if (!parsed) return (dateStr || '').trim() || '-';
  return formatThaiDayMonthShort(parsed);
}

export type SalaryProrationStatus =
  | 'full_month'
  | 'missing_start_date'
  | 'invalid_start_date'
  | 'prorated'
  | 'after_cycle_end'
  | 'resigned_before_cycle';

export interface SalaryProrationResult {
  status: SalaryProrationStatus;
  fullSalary: number;
  proratedSalary: number;
  paidDays: number | null;
  isProrated: boolean;
  startsAfterCycleEnd: boolean;
  endsBeforeCycleStart?: boolean;
  isMissingStartDate: boolean;
  isInvalidStartDate: boolean;
  startDate: string;
  lastWorkingDate?: string;
  cycleStartDate: string;
  cycleEndDate: string;
  proration?: PayrollSalaryProration;
  blockConfirmReason?: string;
}

/**
 * ฟังก์ชันกลางคำนวณเงินเดือนตามวันเริ่มงานจริงของรอบเงินเดือน (Proration):
 * - ใช้ช่วงวันของรอบจาก getOTCycleInfo (วันที่ 26 เดือนก่อน ถึง 25 เดือนนี้)
 * - ก) วันเริ่มงานว่าง รูปแบบผิด หรืออยู่ก่อนหรือตรงกับวันแรกของรอบ = เงินเดือนเต็ม (ไม่คิดตามวัน)
 * - ข) เริ่มกลางรอบ (cycleStart < startDate <= cycleEnd) =
 *      min(fullSalary, fullSalary ÷ 30 × จำนวนวันปฏิทินตั้งแต่วันเริ่มงานถึงวันสุดท้ายของรอบ นับรวมทั้งสองวัน) ปัด 2 ตำแหน่ง
 * - ค) เริ่มหลังวันสุดท้ายของรอบ (startDate > cycleEnd) = 0 และห้ามยืนยันสลิปรอบนั้น
 */
function calculateStartDateProration(
  fullSalary: number,
  startDate: string | null | undefined,
  cycleKey: string
): SalaryProrationResult {
  const cleanFullSalary = round2(Math.max(0, Number(fullSalary) || 0));
  const trimmedStartDate = (startDate || '').trim();

  const cycleMatch = /^(\d{4})-(\d{2})$/.exec((cycleKey || '').trim());
  const cycleYear = cycleMatch ? Number(cycleMatch[1]) : NaN;
  const cycleMonth = cycleMatch ? Number(cycleMatch[2]) : NaN;

  if (!cycleMatch || !Number.isInteger(cycleYear) || !Number.isInteger(cycleMonth) || cycleMonth < 1 || cycleMonth > 12) {
    return {
      status: trimmedStartDate ? 'full_month' : 'missing_start_date',
      fullSalary: cleanFullSalary,
      proratedSalary: cleanFullSalary,
      paidDays: null,
      isProrated: false,
      startsAfterCycleEnd: false,
      isMissingStartDate: !trimmedStartDate,
      isInvalidStartDate: false,
      startDate: trimmedStartDate,
      cycleStartDate: '',
      cycleEndDate: '',
    };
  }

  const cycleInfo = getOTCycleInfo(cycleYear, cycleMonth);
  const parsedCycleStart = parseLocalDateYMD(cycleInfo.startDate);
  const parsedCycleEnd = parseLocalDateYMD(cycleInfo.endDate);

  // ก) วันเริ่มงานว่าง -> คิดเงินเดือนเต็ม
  if (!trimmedStartDate) {
    return {
      status: 'missing_start_date',
      fullSalary: cleanFullSalary,
      proratedSalary: cleanFullSalary,
      paidDays: null,
      isProrated: false,
      startsAfterCycleEnd: false,
      isMissingStartDate: true,
      isInvalidStartDate: false,
      startDate: '',
      cycleStartDate: cycleInfo.startDate,
      cycleEndDate: cycleInfo.endDate,
    };
  }

  const parsedStart = parseLocalDateYMD(trimmedStartDate);
  // ก) รูปแบบวันเริ่มงานผิด -> คิดเงินเดือนเต็ม
  if (!parsedStart || !parsedCycleStart || !parsedCycleEnd) {
    return {
      status: 'invalid_start_date',
      fullSalary: cleanFullSalary,
      proratedSalary: cleanFullSalary,
      paidDays: null,
      isProrated: false,
      startsAfterCycleEnd: false,
      isMissingStartDate: false,
      isInvalidStartDate: !parsedStart,
      startDate: trimmedStartDate,
      cycleStartDate: cycleInfo.startDate,
      cycleEndDate: cycleInfo.endDate,
    };
  }

  // ก) วันเริ่มงานอยู่ก่อนหรือตรงกับวันแรกของรอบ -> คิดเงินเดือนเต็ม (ไม่คิดตามวัน)
  if (compareParsedDates(parsedStart, parsedCycleStart) <= 0) {
    return {
      status: 'full_month',
      fullSalary: cleanFullSalary,
      proratedSalary: cleanFullSalary,
      paidDays: null,
      isProrated: false,
      startsAfterCycleEnd: false,
      isMissingStartDate: false,
      isInvalidStartDate: false,
      startDate: trimmedStartDate,
      cycleStartDate: cycleInfo.startDate,
      cycleEndDate: cycleInfo.endDate,
    };
  }

  // ค) วันเริ่มงานอยู่หลังวันสุดท้ายของรอบ -> เงินเดือน 0 และห้ามยืนยันสลิปรอบนั้น
  if (compareParsedDates(parsedStart, parsedCycleEnd) > 0) {
    const startThai = formatThaiDayMonthShort(parsedStart);
    const endThai = formatThaiDayMonthShort(parsedCycleEnd);
    return {
      status: 'after_cycle_end',
      fullSalary: cleanFullSalary,
      proratedSalary: 0,
      paidDays: 0,
      isProrated: false,
      startsAfterCycleEnd: true,
      isMissingStartDate: false,
      isInvalidStartDate: false,
      startDate: trimmedStartDate,
      cycleStartDate: cycleInfo.startDate,
      cycleEndDate: cycleInfo.endDate,
      blockConfirmReason: `ไม่สามารถยืนยันสลิปรอบนี้ได้ เนื่องจากวันเริ่มงานของพนักงาน (${startThai}) อยู่หลังวันสุดท้ายของรอบเงินเดือน (${endThai})`,
    };
  }

  // ข) เริ่มงานกลางรอบ (cycleStart < startDate <= cycleEnd)
  const paidDays = countCalendarDaysInclusive(parsedStart, parsedCycleEnd);
  const proratedSalary = round2(Math.min(cleanFullSalary, (cleanFullSalary / 30) * paidDays));

  return {
    status: 'prorated',
    fullSalary: cleanFullSalary,
    proratedSalary,
    paidDays,
    isProrated: true,
    startsAfterCycleEnd: false,
    isMissingStartDate: false,
    isInvalidStartDate: false,
    startDate: trimmedStartDate,
    cycleStartDate: cycleInfo.startDate,
    cycleEndDate: cycleInfo.endDate,
    proration: {
      fullSalary: cleanFullSalary,
      startDate: trimmedStartDate,
      paidDays,
    },
  };
}

export function calculateSalaryProration(
  fullSalary: number,
  startDate: string | null | undefined,
  cycleKey: string,
  lastWorkingDate?: string | null
): SalaryProrationResult {
  const base = calculateStartDateProration(fullSalary, startDate, cycleKey);
  const trimmedLastDate = (lastWorkingDate || '').trim();
  if (!trimmedLastDate || !base.cycleStartDate || !base.cycleEndDate) return base;

  const parsedLast = parseLocalDateYMD(trimmedLastDate);
  const parsedCycleStart = parseLocalDateYMD(base.cycleStartDate);
  const parsedCycleEnd = parseLocalDateYMD(base.cycleEndDate);
  if (!parsedLast || !parsedCycleStart || !parsedCycleEnd) return base;

  if (base.startsAfterCycleEnd) return base;
  if (compareParsedDates(parsedLast, parsedCycleEnd) >= 0) return base;

  const parsedStart = base.isProrated ? parseLocalDateYMD(base.startDate) : null;
  const effectiveStart = parsedStart || parsedCycleStart;

  if (compareParsedDates(parsedLast, effectiveStart) < 0) {
    const lastThai = formatThaiDayMonthShort(parsedLast);
    return {
      ...base,
      status: 'resigned_before_cycle',
      proratedSalary: 0,
      paidDays: 0,
      isProrated: false,
      proration: undefined,
      endsBeforeCycleStart: true,
      lastWorkingDate: trimmedLastDate,
      blockConfirmReason: `พนักงานลาออกแล้ว (ทำงานวันสุดท้าย ${lastThai}) และไม่มีเงินได้ในรอบนี้`,
    };
  }

  const paidDays = countCalendarDaysInclusive(effectiveStart, parsedLast);
  const proratedSalary = round2(Math.min(base.fullSalary, (base.fullSalary / 30) * paidDays));

  return {
    ...base,
    status: 'prorated',
    proratedSalary,
    paidDays,
    isProrated: true,
    lastWorkingDate: trimmedLastDate,
    proration: {
      fullSalary: base.fullSalary,
      startDate: parsedStart ? base.startDate : '',
      paidDays,
      endDate: trimmedLastDate,
    },
  };
}

export function formatProrationLabel(
  proration: PayrollSalaryProration,
  formatDate: (dateStr: string) => string
): string {
  const hasStart = Boolean((proration.startDate || '').trim());
  const hasEnd = Boolean((proration.endDate || '').trim());
  if (hasStart && hasEnd) {
    return `เริ่มงาน ${formatDate(proration.startDate)} ถึง ${formatDate(proration.endDate!)} (ลาออก) นับ ${proration.paidDays} วัน`;
  }
  if (hasEnd) {
    return `ทำงานถึง ${formatDate(proration.endDate!)} (ลาออก) นับ ${proration.paidDays} วัน`;
  }
  return `เริ่มงาน ${formatDate(proration.startDate)} นับ ${proration.paidDays} วัน`;
}

export interface CalculatedPayrollResult {
  salary: number;
  proration?: PayrollSalaryProration;
  prorationInfo: SalaryProrationResult;
  hourlyRate: number;
  otLines: PayrollOTLines;
  otTotal: number;
  ssoAmount: number;
  advanceAmount: number;
  withholdingTax: number;
  items: PayrollSlipItem[];
  earningItemsTotal: number;
  deductionItemsTotal: number;
  totalEarnings: number;
  totalDeductions: number;
  netPay: number;
}

/**
 * คำนวณตัวเลขสลิปเงินเดือนทั้งหมดตามสูตร (ปัดทศนิยม 2 ตำแหน่ง):
 * - เงินเดือน (salary) = คำนวณตามวันเริ่มงานจริงผ่าน calculateSalaryProration
 * - ค่าแรงต่อชั่วโมง = เงินเดือนเต็ม ÷ 30 ÷ 8 (คิดจากเงินเดือนเต็มเสมอ)
 * - ค่า OT แต่ละประเภท = ชั่วโมง OT ที่อนุมัติแล้ว × (เงินเดือนเต็ม ÷ 30 ÷ 8) × ตัวคูณของประเภทนั้น
 * - ประกันสังคม = min(salary หลังคิดตามวัน × % ÷ 100, เพดาน) ถ้าสถานะไม่เข้าประกันสังคม = 0
 * - เบิกล่วงหน้า = ยอดเบิกที่อนุมัติแล้วในรอบนั้น
 * - ภาษีหัก ณ ที่จ่าย = แอดมินกรอกเอง
 * - รวมเงินได้ = salary + OT ทุกประเภท + รายการเงินได้ทั้งหมด
 * - รวมรายการหัก = ประกันสังคม + ภาษี + เบิกล่วงหน้า + รายการหักทั้งหมด
 * - เงินได้สุทธิ = รวมเงินได้ − รวมรายการหัก
 */
export function calculatePayrollSlipValues(params: {
  privateData: HRPrivateData;
  otHours: ApprovedOTHoursByType;
  settings: PayrollSettingsDoc;
  approvedAdvanceAmount: number;
  withholdingTax: number;
  items: PayrollSlipItem[];
  startDate: string | undefined;
  cycleKey: string;
  lastWorkingDate?: string;
}): CalculatedPayrollResult {
  const {
    privateData,
    otHours,
    settings,
    approvedAdvanceAmount,
    withholdingTax,
    items,
    startDate,
    cycleKey,
    lastWorkingDate,
  } = params;

  const fullSalary = round2(Math.max(0, Number(privateData.salary) || 0));
  const prorationInfo = calculateSalaryProration(
    fullSalary,
    startDate,
    cycleKey,
    lastWorkingDate
  );
  const salary = prorationInfo.proratedSalary;

  // ค่าแรงต่อชั่วโมงและค่า OT คิดจากเงินเดือนเต็มเหมือนเดิม
  const hourlyRate = round2(fullSalary / 30 / 8);

  const multRed = round2(Math.max(0, Number(settings.otMultiplierHolidayInHours) || 0));
  const multGreen = round2(Math.max(0, Number(settings.otMultiplierHolidayAfterHours) || 0));
  const multBlue = round2(Math.max(0, Number(settings.otMultiplierWorkday) || 0));
  const multGray = round2(Math.max(0, Number(settings.otMultiplierUnspecified) || 0));

  const hRed = round2(otHours.holiday_in_hours);
  const hGreen = round2(otHours.holiday_after_hours);
  const hBlue = round2(otHours.workday);
  const hGray = round2(otHours.unspecified);

  const amtRed = round2(hRed * (fullSalary / 30 / 8) * multRed);
  const amtGreen = round2(hGreen * (fullSalary / 30 / 8) * multGreen);
  const amtBlue = round2(hBlue * (fullSalary / 30 / 8) * multBlue);
  const amtGray = round2(hGray * (fullSalary / 30 / 8) * multGray);

  const otLines: PayrollOTLines = {
    holiday_in_hours: {
      hours: hRed,
      multiplier: multRed,
      amount: amtRed,
    },
    holiday_after_hours: {
      hours: hGreen,
      multiplier: multGreen,
      amount: amtGreen,
    },
    workday: {
      hours: hBlue,
      multiplier: multBlue,
      amount: amtBlue,
    },
    unspecified: {
      hours: hGray,
      multiplier: multGray,
      amount: amtGray,
    },
  };

  const otTotal = round2(amtRed + amtGreen + amtBlue + amtGray);

  // ประกันสังคมคิดจากเงินเดือนหลังคิดตามวัน (salary)
  const ssoAmount =
    privateData.ssoStatus === 'not_enrolled'
      ? 0
      : calculateMonthlySSODeduction(
          salary,
          privateData.ssoRatePercent ?? DEFAULT_SSO_RATE_PERCENT,
          privateData.ssoCapAmount ?? DEFAULT_SSO_CAP_AMOUNT
        );

  const advanceAmount = round2(Math.max(0, Number(approvedAdvanceAmount) || 0));
  const cleanTax = round2(Math.max(0, Number(withholdingTax) || 0));

  const normalizedItems: PayrollSlipItem[] = items.map((it) => ({
    id: it.id,
    name: it.name,
    nameEn: it.nameEn || '',
    type: it.type === 'deduction' ? 'deduction' : 'earning',
    amount: round2(Math.max(0, Number(it.amount) || 0)),
    ...(it.paidDate && it.paidDate.trim() ? { paidDate: it.paidDate.trim() } : {}),
  }));

  const earningItemsTotal = round2(
    normalizedItems
      .filter((it) => it.type === 'earning')
      .reduce((sum, it) => sum + it.amount, 0)
  );

  const deductionItemsTotal = round2(
    normalizedItems
      .filter((it) => it.type === 'deduction')
      .reduce((sum, it) => sum + it.amount, 0)
  );

  const totalEarnings = round2(salary + otTotal + earningItemsTotal);
  const totalDeductions = round2(ssoAmount + cleanTax + advanceAmount + deductionItemsTotal);
  const netPay = round2(totalEarnings - totalDeductions);

  return {
    salary,
    ...(prorationInfo.isProrated && prorationInfo.proration
      ? { proration: prorationInfo.proration }
      : {}),
    prorationInfo,
    hourlyRate,
    otLines,
    otTotal,
    ssoAmount,
    advanceAmount,
    withholdingTax: cleanTax,
    items: normalizedItems,
    earningItemsTotal,
    deductionItemsTotal,
    totalEarnings,
    totalDeductions,
    netPay,
  };
}

/**
 * คำนวณยอดสะสมทั้งปี (YTD) = ยอดยกมา + สลิปที่ status = 'confirmed' ในปีเดียวกันและ cycleKey น้อยกว่ารอบนี้ + ยอดของสลิปรอบนี้
 */
export function calculateYTDTotals(
  otherConfirmedSlipsInYear: PayrollSlip[],
  currentCycleKey: string,
  currentSlipValues: {
    totalEarnings: number;
    withholdingTax: number;
    ssoAmount: number;
  },
  openingBalances?: {
    openingIncome?: number;
    openingTax?: number;
    openingSso?: number;
  } | null
): {
  ytdEarnings: number;
  ytdTax: number;
  ytdSso: number;
  previousConfirmedCount: number;
} {
  const currentYear = getYearFromCycleKey(currentCycleKey);
  const previousSlips = otherConfirmedSlipsInYear.filter(
    (s) =>
      s.status === 'confirmed' &&
      getYearFromCycleKey(s.cycleKey) === currentYear &&
      s.cycleKey < currentCycleKey
  );

  const openEarnings = round2(Math.max(0, Number(openingBalances?.openingIncome) || 0));
  const openTax = round2(Math.max(0, Number(openingBalances?.openingTax) || 0));
  const openSso = round2(Math.max(0, Number(openingBalances?.openingSso) || 0));

  const prevEarnings = previousSlips.reduce((sum, s) => sum + (Number(s.totalEarnings) || 0), 0);
  const prevTax = previousSlips.reduce((sum, s) => sum + (Number(s.withholdingTax) || 0), 0);
  const prevSso = previousSlips.reduce((sum, s) => sum + (Number(s.ssoAmount) || 0), 0);

  return {
    ytdEarnings: round2(
      openEarnings + prevEarnings + (Number(currentSlipValues.totalEarnings) || 0)
    ),
    ytdTax: round2(openTax + prevTax + (Number(currentSlipValues.withholdingTax) || 0)),
    ytdSso: round2(openSso + prevSso + (Number(currentSlipValues.ssoAmount) || 0)),
    previousConfirmedCount: previousSlips.length,
  };
}

/**
 * บันทึกสลิปเงินเดือน (ร่าง หรือ ยืนยันแล้ว) ลงใน payroll_slips/{cycleKey}_{employeeId}
 */
export async function savePayrollSlip(params: {
  employeeId: string;
  cycleKey: string;
  payDate: string;
  status: 'draft' | 'confirmed';
  calc: CalculatedPayrollResult;
  remark: string;
  snapshot: PayrollEmployeeSnapshot;
  actorName: string;
  existingSlip?: PayrollSlip | null;
}): Promise<PayrollSlip> {
  const {
    employeeId,
    cycleKey,
    payDate,
    status,
    calc,
    remark,
    snapshot,
    actorName,
    existingSlip,
  } = params;

  if (status === 'confirmed' && calc.prorationInfo?.startsAfterCycleEnd) {
    throw new Error(
      calc.prorationInfo.blockConfirmReason ||
        'ไม่สามารถยืนยันสลิปรอบนี้ได้ เนื่องจากวันเริ่มงานของพนักงานอยู่หลังวันสุดท้ายของรอบเงินเดือน'
    );
  }
  if (
    status === 'confirmed' &&
    calc.prorationInfo?.endsBeforeCycleStart &&
    calc.totalEarnings <= 0
  ) {
    throw new Error(
      calc.prorationInfo.blockConfirmReason ||
        'ไม่สามารถยืนยันสลิปรอบนี้ได้ เนื่องจากพนักงานลาออกแล้วและไม่มีเงินได้ในรอบนี้'
    );
  }

  const docId = getPayrollSlipDocId(cycleKey, employeeId);
  const now = Date.now();
  const year = getYearFromCycleKey(cycleKey);

  const prorationPayload: PayrollSalaryProration | undefined =
    calc.prorationInfo?.isProrated && calc.proration
      ? {
          fullSalary: calc.proration.fullSalary,
          startDate: calc.proration.startDate,
          paidDays: calc.proration.paidDays,
          ...(calc.proration.endDate ? { endDate: calc.proration.endDate } : {}),
        }
      : undefined;

  const payload: PayrollSlip = {
    id: docId,
    employeeId,
    cycleKey,
    year,
    payDate: payDate || getDefaultPayDate(cycleKey),
    status,
    salary: calc.salary,
    ...(prorationPayload ? { proration: prorationPayload } : {}),
    hourlyRate: calc.hourlyRate,
    otLines: calc.otLines,
    otTotal: calc.otTotal,
    ssoAmount: calc.ssoAmount,
    advanceAmount: calc.advanceAmount,
    withholdingTax: calc.withholdingTax,
    items: calc.items,
    totalEarnings: calc.totalEarnings,
    totalDeductions: calc.totalDeductions,
    netPay: calc.netPay,
    remark: (remark || '').trim(),
    snapshot: {
      fullName: snapshot.fullName || '',
      nickname: snapshot.nickname || '',
      position: snapshot.position || '',
      bankName: snapshot.bankName || '',
      accountNumber: snapshot.accountNumber || '',
      accountName: snapshot.accountName || '',
    },
    employeeName: snapshot.fullName || '',
    position: snapshot.position || '',
    bankName: snapshot.bankName || '',
    accountNumber: snapshot.accountNumber || '',
    accountName: snapshot.accountName || '',
    confirmedAt: status === 'confirmed' ? now : existingSlip?.confirmedAt ?? null,
    confirmedBy: status === 'confirmed' ? actorName : existingSlip?.confirmedBy ?? null,
    unconfirmedAt: existingSlip?.unconfirmedAt,
    unconfirmedBy: existingSlip?.unconfirmedBy,
    unconfirmReason: existingSlip?.unconfirmReason,
    updatedAt: now,
    updatedBy: actorName,
  };

  // ลบ field ที่เป็น undefined ออกเพื่อความปลอดภัยของ Firestore
  const cleanPayload: Record<string, any> = {};
  Object.entries(payload).forEach(([k, v]) => {
    if (v !== undefined) {
      cleanPayload[k] = v;
    }
  });

  await setDoc(doc(db, 'payroll_slips', docId), cleanPayload);
  return payload;
}

/**
 * ยกเลิกการยืนยันสลิป (เปลี่ยนจาก confirmed เป็น draft พร้อมบันทึกเหตุผล)
 */
export async function unconfirmPayrollSlip(params: {
  slip: PayrollSlip;
  reason: string;
  actorName: string;
}): Promise<PayrollSlip> {
  const { slip, reason, actorName } = params;
  const docId = getPayrollSlipDocId(slip.cycleKey, slip.employeeId);
  const now = Date.now();

  const updated: PayrollSlip = {
    ...slip,
    id: docId,
    status: 'draft',
    confirmedAt: null,
    confirmedBy: null,
    unconfirmedAt: now,
    unconfirmedBy: actorName,
    unconfirmReason: reason.trim(),
    updatedAt: now,
    updatedBy: actorName,
  };

  const cleanPayload: Record<string, any> = {};
  Object.entries(updated).forEach(([k, v]) => {
    if (v !== undefined) {
      cleanPayload[k] = v;
    }
  });

  await setDoc(doc(db, 'payroll_slips', docId), cleanPayload);
  return updated;
}
