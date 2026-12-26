import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { PayrollSettingsDoc, PayrollSlip, TaxCertificateDoc } from '../types';
import {
  calculateYTDTotals,
  fetchPayrollSettings,
  getYearFromCycleKey,
} from './payrollService';

export interface OpeningBalanceByYear {
  openingIncome: number;
  openingTax: number;
  openingSso: number;
}

export interface MyPayslipYTDTotals {
  ytdEarnings: number;
  ytdTax: number;
  ytdSso: number;
}

export interface MyPayslipsBundle {
  slips: PayrollSlip[];
  openingByYear: Record<number, OpeningBalanceByYear>;
  settings: PayrollSettingsDoc;
}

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

/**
 * แปลงวันที่ YYYY-MM-DD เป็นรูปแบบไทย พ.ศ. เช่น "25 พ.ย. 2569"
 */
export function formatThaiBuddhistDate(dateStr?: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.trim().split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateStr;
  }
  const [yearAD, month, day] = parts;
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return dateStr;
  }
  const yearBE = yearAD + 543;
  const dayStr = String(day).padStart(2, '0');
  return `${dayStr} ${THAI_SHORT_MONTHS[month - 1]} ${yearBE}`;
}

/**
 * แปลง cycleKey (เช่น "2026-11") เป็นช่วงรอบเงินเดือนแบบไทย พ.ศ.
 * เช่น "26 ต.ค. 2569 - 25 พ.ย. 2569"
 */
export function formatThaiPayrollPeriod(cycleKey: string): string {
  const parts = (cycleKey || '').split('-').map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    return cycleKey || '-';
  }
  const [targetYear, targetMonth] = parts;
  let prevYear = targetYear;
  let prevMonth = targetMonth - 1;
  if (prevMonth === 0) {
    prevMonth = 12;
    prevYear = targetYear - 1;
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const startStr = `${prevYear}-${pad(prevMonth)}-26`;
  const endStr = `${targetYear}-${pad(targetMonth)}-25`;

  return `${formatThaiBuddhistDate(startStr)} - ${formatThaiBuddhistDate(endStr)}`;
}

/**
 * แปลงยอดเงินเป็นรูปแบบทศนิยม 2 ตำแหน่งพร้อมลูกน้ำ
 */
export function formatThaiCurrencyAmount(value: number | undefined | null): string {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * คืนค่าปี ค.ศ. ของสลิปอย่างปลอดภัย
 */
export function getSlipYearAD(slip: PayrollSlip): number {
  if (typeof slip.year === 'number' && Number.isFinite(slip.year)) {
    return slip.year;
  }
  return getYearFromCycleKey(slip.cycleKey);
}

/**
 * ดึงสลิปเงินเดือนที่ยืนยันแล้ว (status === 'confirmed') ของพนักงานที่ล็อกอินเท่านั้น
 * ใช้ query ที่มีทั้ง where('employeeId', '==', employeeId) และ where('status', '==', 'confirmed')
 * เรียงรอบล่าสุดขึ้นก่อนในโค้ดโดยไม่ต้องสร้าง index เพิ่ม
 */
export async function fetchMyConfirmedPayslips(employeeId: string): Promise<PayrollSlip[]> {
  const cleanId = (employeeId || '').trim();
  if (!cleanId) return [];

  const q = query(
    collection(db, 'payroll_slips'),
    where('employeeId', '==', cleanId),
    where('status', '==', 'confirmed')
  );
  const snap = await getDocs(q);

  const slips: PayrollSlip[] = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data() as PayrollSlip;
    if (data.status !== 'confirmed' || data.employeeId !== cleanId) return;
    slips.push({
      ...data,
      id: docSnap.id,
      year:
        typeof data.year === 'number' && Number.isFinite(data.year)
          ? data.year
          : getYearFromCycleKey(data.cycleKey),
    });
  });

  slips.sort((a, b) => (b.cycleKey || '').localeCompare(a.cycleKey || ''));
  return slips;
}

/**
 * ดึงยอดยกมาของพนักงานจาก tax_certificates ด้วย query where('employeeId', '==', employeeId)
 * ห้ามใช้ getDoc เพราะหากยังไม่มีเอกสารของปีนั้นจะถูกปฏิเสธสิทธิ์จาก rules
 */
export async function fetchMyTaxOpeningBalances(
  employeeId: string
): Promise<Record<number, OpeningBalanceByYear>> {
  const cleanId = (employeeId || '').trim();
  if (!cleanId) return {};

  const q = query(
    collection(db, 'tax_certificates'),
    where('employeeId', '==', cleanId)
  );
  const snap = await getDocs(q);

  const map: Record<number, OpeningBalanceByYear> = {};
  snap.forEach((docSnap) => {
    const data = docSnap.data() as Partial<TaxCertificateDoc>;
    if (data.employeeId !== cleanId) return;
    const parsedYear =
      typeof data.year === 'number' && Number.isFinite(data.year)
        ? data.year
        : parseInt(docSnap.id.split('_')[0], 10);
    if (!Number.isFinite(parsedYear)) return;

    map[parsedYear] = {
      openingIncome: Number(data.openingIncome) || 0,
      openingTax: Number(data.openingTax) || 0,
      openingSso: Number(data.openingSso) || 0,
    };
  });

  return map;
}

/**
 * ดึงข้อมูลครบชุดสำหรับหน้า "สลิปของฉัน" (อ่านอย่างเดียว)
 */
export async function fetchMyPayslipsData(employeeId: string): Promise<MyPayslipsBundle> {
  const [slips, openingByYear, settings] = await Promise.all([
    fetchMyConfirmedPayslips(employeeId),
    fetchMyTaxOpeningBalances(employeeId),
    fetchPayrollSettings(),
  ]);

  return {
    slips,
    openingByYear,
    settings,
  };
}

/**
 * คำนวณยอดสะสมทั้งปี (YTD) สำหรับสลิปที่เลือก จากสลิปที่ยืนยันแล้วในปีเดียวกันของตัวเองรวมยอดยกมา
 * ใช้เฉพาะตัวเลขที่บันทึกไว้ในสลิปเท่านั้น (ไม่คำนวณเงินเดือน OT หรือประกันสังคมใหม่)
 */
export function computeMySlipYTDTotals(
  slip: PayrollSlip,
  allMyConfirmedSlips: PayrollSlip[],
  openingByYear: Record<number, OpeningBalanceByYear>
): MyPayslipYTDTotals {
  const year = getSlipYearAD(slip);
  const sameYearConfirmed = allMyConfirmedSlips.filter(
    (s) => s.status === 'confirmed' && getSlipYearAD(s) === year
  );
  const opening = openingByYear[year] || null;

  const ytd = calculateYTDTotals(
    sameYearConfirmed,
    slip.cycleKey,
    {
      totalEarnings: Number(slip.totalEarnings) || 0,
      withholdingTax: Number(slip.withholdingTax) || 0,
      ssoAmount: Number(slip.ssoAmount) || 0,
    },
    opening
  );

  return {
    ytdEarnings: ytd.ytdEarnings,
    ytdTax: ytd.ytdTax,
    ytdSso: ytd.ytdSso,
  };
}
