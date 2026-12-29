import React from 'react';
import { PayrollSlip, PayrollSlipItem } from '../types';
import { formatProrationLabel } from '../lib/payrollService';

const TOOL_LOAD_ERROR_MESSAGE = 'โหลดเครื่องมือไม่สำเร็จ กรุณาลองใหม่';

async function loadPdfTools() {
  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
      import('html2canvas'),
      import('jspdf'),
    ]);
    return { html2canvas, jsPDF };
  } catch (err) {
    console.error('Failed to load PDF tools:', err);
    throw new Error(TOOL_LOAD_ERROR_MESSAGE);
  }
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
export function formatDateThaiBuddhist(dateStr?: string): string {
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
export function formatPayrollPeriodThaiBuddhist(cycleKey: string): string {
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

  return `${formatDateThaiBuddhist(startStr)} - ${formatDateThaiBuddhist(endStr)}`;
}

/**
 * แปลงตัวเลขเป็นทศนิยม 2 ตำแหน่งพร้อมลูกน้ำ เช่น 37,000.00 หรือ 0.00
 */
export function formatSlipAmount(value: number | undefined | null): string {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getEnglishSubtitleForItem(item: PayrollSlipItem): string {
  if (item.nameEn && item.nameEn.trim()) {
    return item.nameEn.trim();
  }
  const name = (item.name || '').trim();
  if (name.includes('ค่าคอม')) return 'Commission';
  if (name.includes('โบนัส')) return 'Bonus';
  if (name.includes('เบี้ยเลี้ยง') || name.includes('ค่าครองชีพ'))
    return 'Allowance/Cost of livings';
  if (name.includes('กยศ') || name.includes('กรอ')) return 'Student Loan Fund';
  if (name.includes('ขาด') || name.includes('ลา') || name.includes('สาย'))
    return 'Absent/Leave/Late';
  if (name.includes('ประกัน')) return 'Deposit';
  if (name.includes('อื่นๆ')) return 'Others';
  return item.type === 'earning' ? 'Other Earnings' : 'Other Deductions';
}

function formatCleanNumber(val: number): string {
  const n = Number(val) || 0;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/**
 * แปลงวันที่โอน YYYY-MM-DD เป็นรูปแบบย่อ "โอน 14.11.26" (วว.ดด.ปป ปี ค.ศ. 2 หลัก)
 */
export function formatPaidDateShort(paidDate?: string): string | null {
  if (!paidDate || !paidDate.trim()) return null;
  const parts = paidDate.trim().split('-');
  if (parts.length !== 3) return null;
  const yearNum = Number(parts[0]);
  const monthNum = Number(parts[1]);
  const dayNum = Number(parts[2]);
  if (
    !Number.isFinite(yearNum) ||
    !Number.isFinite(monthNum) ||
    !Number.isFinite(dayNum) ||
    monthNum < 1 ||
    monthNum > 12 ||
    dayNum < 1 ||
    dayNum > 31
  ) {
    return null;
  }
  const dd = String(dayNum).padStart(2, '0');
  const mm = String(monthNum).padStart(2, '0');
  const yy = String(yearNum).slice(-2).padStart(2, '0');
  return `โอน ${dd}.${mm}.${yy}`;
}

export interface PayslipYTDInfo {
  ytdEarnings: number;
  ytdTax: number;
  ytdSso: number;
}

export interface PayslipDocumentProps {
  slip: PayrollSlip;
  companyName: string;
  logoDataUrl?: string;
  legalCompanyName?: string;
  companyTaxId?: string;
  companyAddress?: string;
  signerName?: string;
  signatureDataUrl?: string;
  employeeUsername?: string;
  employeeCode?: string;
  ytdTotals: PayslipYTDInfo;
}

function formatLeaveDaysValue(val?: number | null): string {
  if (val === undefined || val === null) return '-';
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return '-';
  return `${formatCleanNumber(num)} วัน`;
}

const PAYSLIP_WIDTH_PX = 1122;
const PAYSLIP_HEIGHT_PX = 793;
const PAYSLIP_INNER_WIDTH_PX = 1034; // 1122 - (44 * 2)
const PAYSLIP_TOP_PADDING_PX = 20;
const PAYSLIP_BOTTOM_PADDING_PX = 16;
const PAYSLIP_MAX_CONTENT_HEIGHT_PX =
  PAYSLIP_HEIGHT_PX - PAYSLIP_TOP_PADDING_PX - PAYSLIP_BOTTOM_PADDING_PX; // 757px

/**
 * ตรวจสอบความสูงจริงของเนื้อหาสลิป หากเกินความสูงสูงสุดที่กำหนด (757px)
 * ให้ย่อเนื้อหาทั้งหมดลงเท่าที่จำเป็นด้วย transform: scale(...) โดยยึดมุมบนซ้าย (top left)
 * เพื่อให้จบใน 1 หน้า (793px) และเว้นขอบล่างอย่างน้อย 16px เสมอ ทั้งบนหน้าจอและตอนสร้าง PDF
 */
function applyPayslipAutoScaleToElement(rootEl: HTMLElement | null): void {
  if (!rootEl) return;
  const innerEl = rootEl.querySelector<HTMLElement>('[data-payslip-inner="true"]');
  if (!innerEl) return;

  // รีเซ็ตขนาดก่อนวัดความสูงจริง
  innerEl.style.transform = 'none';
  innerEl.style.width = `${PAYSLIP_INNER_WIDTH_PX}px`;
  innerEl.style.minHeight = `${PAYSLIP_MAX_CONTENT_HEIGHT_PX}px`;

  const naturalHeight = innerEl.scrollHeight;
  if (naturalHeight > PAYSLIP_MAX_CONTENT_HEIGHT_PX) {
    const scale = PAYSLIP_MAX_CONTENT_HEIGHT_PX / naturalHeight;
    innerEl.style.transformOrigin = 'top left';
    innerEl.style.transform = `scale(${scale})`;
    // ขยายความกว้างฐานชดเชยอัตราส่วนที่ย่อ เพื่อให้ความกว้างหลังย่อยังคงเต็มหน้ากระดาษพอดี
    innerEl.style.width = `${PAYSLIP_INNER_WIDTH_PX / scale}px`;
  }
}

/**
 * คอมโพเนนต์เอกสารสลิปเงินเดือนสองภาษา (ไทย/อังกฤษ) ตามรูปแบบมาตรฐาน
 * ใช้ข้อมูลจากเอกสารใน payroll_slips เท่านั้น (รวม snapshot ชื่อ ตำแหน่ง ธนาคาร เลขบัญชี)
 */
export const PayslipDocument = React.forwardRef<HTMLDivElement, PayslipDocumentProps>(
  (
    {
      slip,
      companyName,
      logoDataUrl,
      legalCompanyName,
      companyTaxId,
      companyAddress,
      signerName,
      signatureDataUrl,
      employeeUsername,
      employeeCode,
      ytdTotals,
    },
    ref
  ) => {
    const localRootRef = React.useRef<HTMLDivElement | null>(null);

    const setCombinedRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        localRootRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
      },
      [ref]
    );

    const isDraft = slip.status === 'draft';

    const displayFullName =
      slip.snapshot?.fullName || slip.employeeName || slip.employeeId || '-';
    const displayCode =
      (employeeCode && employeeCode.trim()) || employeeUsername || slip.employeeId || '-';
    const displayPosition = slip.snapshot?.position || slip.position || '-';
    const displayAccountNumber =
      slip.snapshot?.accountNumber || slip.accountNumber || '-';

    const periodText = formatPayrollPeriodThaiBuddhist(slip.cycleKey);
    const payDateText = formatDateThaiBuddhist(slip.payDate);
    const yearAD =
      typeof slip.year === 'number' && Number.isFinite(slip.year)
        ? slip.year
        : parseInt((slip.cycleKey || '').split('-')[0], 10) || new Date().getFullYear();
    const yearBE = yearAD + 543;

    const earningItems = (slip.items || []).filter((it) => it.type === 'earning');
    const deductionItems = (slip.items || []).filter((it) => it.type === 'deduction');

    // รายการย่อยของ OT เฉพาะสีที่มีชั่วโมง > 0
    const otSubLines: Array<{ label: string; amount: number }> = [];
    if (slip.otLines) {
      if ((slip.otLines.holiday_in_hours?.hours || 0) > 0) {
        const l = slip.otLines.holiday_in_hours;
        otSubLines.push({
          label: `วันหยุด ในเวลางาน ${formatCleanNumber(l.hours)} ชม. × ${formatCleanNumber(l.multiplier)}`,
          amount: l.amount,
        });
      }
      if ((slip.otLines.holiday_after_hours?.hours || 0) > 0) {
        const l = slip.otLines.holiday_after_hours;
        otSubLines.push({
          label: `วันหยุด หลังเวลางาน ${formatCleanNumber(l.hours)} ชม. × ${formatCleanNumber(l.multiplier)}`,
          amount: l.amount,
        });
      }
      if ((slip.otLines.workday?.hours || 0) > 0) {
        const l = slip.otLines.workday;
        otSubLines.push({
          label: `วันทำงานปกติ ${formatCleanNumber(l.hours)} ชม. × ${formatCleanNumber(l.multiplier)}`,
          amount: l.amount,
        });
      }
      if ((slip.otLines.unspecified?.hours || 0) > 0) {
        const l = slip.otLines.unspecified;
        otSubLines.push({
          label: `ไม่ระบุประเภท ${formatCleanNumber(l.hours)} ชม. × ${formatCleanNumber(l.multiplier)}`,
          amount: l.amount,
        });
      }
    }

    const hasLogo = Boolean(logoDataUrl && logoDataUrl.trim());
    const cleanLegalName = (legalCompanyName || '').trim();
    const cleanTaxId = (companyTaxId || '').trim();
    const cleanAddress = (companyAddress || '').trim();
    const cleanSignerName = (signerName || '').trim();
    const hasSignatureImg = Boolean(signatureDataUrl && signatureDataUrl.trim());

    const leavePersonalText = formatLeaveDaysValue(slip.leaveDays?.personal);
    const leaveVacationText = formatLeaveDaysValue(slip.leaveDays?.vacation);
    const leaveSickText = formatLeaveDaysValue(slip.leaveDays?.sick);
    const leaveOtherText = formatLeaveDaysValue(slip.leaveDays?.other);

    // วัดและปรับขนาดอัตโนมัติหลังเรนเดอร์และเมื่อรูปภาพ/ฟอนต์โหลดเสร็จ
    React.useLayoutEffect(() => {
      const rootEl = localRootRef.current;
      if (!rootEl) return;

      applyPayslipAutoScaleToElement(rootEl);

      const imgs = Array.from(rootEl.querySelectorAll('img'));
      const handleImgLoad = () => applyPayslipAutoScaleToElement(rootEl);
      imgs.forEach((img) => {
        if (!img.complete) {
          img.addEventListener('load', handleImgLoad);
          img.addEventListener('error', handleImgLoad);
        }
      });

      if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
        (document as any).fonts.ready
          .then(() => applyPayslipAutoScaleToElement(rootEl))
          .catch(() => {});
      }

      return () => {
        imgs.forEach((img) => {
          img.removeEventListener('load', handleImgLoad);
          img.removeEventListener('error', handleImgLoad);
        });
      };
    }, [
      slip,
      companyName,
      logoDataUrl,
      legalCompanyName,
      companyTaxId,
      companyAddress,
      signerName,
      signatureDataUrl,
      employeeUsername,
      employeeCode,
      ytdTotals,
    ]);

    return (
      <div
        ref={setCombinedRef}
        style={{
          width: `${PAYSLIP_WIDTH_PX}px`,
          height: `${PAYSLIP_HEIGHT_PX}px`,
          backgroundColor: '#ffffff',
          color: '#111111',
          fontFamily: "'IBM Plex Sans Thai', 'Sarabun', 'Noto Sans Thai', 'Tahoma', sans-serif",
          padding: `${PAYSLIP_TOP_PADDING_PX}px 44px ${PAYSLIP_BOTTOM_PADDING_PX}px 44px`,
          boxSizing: 'border-box',
          position: 'relative',
          letterSpacing: '0px',
          lineHeight: 1.4,
          overflow: 'hidden',
          WebkitFontSmoothing: 'antialiased',
        }}
      >
        {/* มุมสามเหลี่ยมขวาบนตามรูปแบบเอกสาร */}
        <div
          style={{
            position: 'absolute',
            top: '16px',
            right: '22px',
            width: 0,
            height: 0,
            borderTop: '40px solid #8c8c8c',
            borderLeft: '40px solid transparent',
            zIndex: 10,
          }}
        />

        {/* ลายน้ำตัวใหญ่กรณีสถานะ "ร่าง" */}
        {isDraft && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              zIndex: 20,
            }}
          >
            <div
              style={{
                transform: 'rotate(-20deg)',
                fontSize: '68px',
                fontWeight: 700,
                color: 'rgba(220, 38, 38, 0.22)',
                border: '6px solid rgba(220, 38, 38, 0.22)',
                borderRadius: '16px',
                padding: '12px 44px',
                whiteSpace: 'nowrap',
                userSelect: 'none',
              }}
            >
              ร่าง - ยังไม่ยืนยัน
            </div>
          </div>
        )}

        {/* กล่องเนื้อหาภายในที่รองรับการย่ออัตโนมัติ (auto-scale) หากรายการยาวเกิน 1 หน้า */}
        <div
          data-payslip-inner="true"
          style={{
            width: `${PAYSLIP_INNER_WIDTH_PX}px`,
            minHeight: `${PAYSLIP_MAX_CONTENT_HEIGHT_PX}px`,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            boxSizing: 'border-box',
            transformOrigin: 'top left',
          }}
        >
          <div>
            {/* ส่วนหัวสลิป (ซ้าย / ขวา) */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                marginBottom: '10px',
              }}
            >
              {/* หัวซ้าย: ข้อมูลบริษัท, ชื่อพนักงาน(รหัส), ตำแหน่ง */}
              <div style={{ width: '54%' }}>
                {hasLogo ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      marginBottom: '6px',
                    }}
                  >
                    <img
                      src={logoDataUrl}
                      alt="Company Logo"
                      style={{
                        height: '44px',
                        width: 'auto',
                        maxWidth: '165px',
                        objectFit: 'contain',
                        display: 'block',
                        flexShrink: 0,
                      }}
                    />
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'baseline',
                      }}
                    >
                      <div
                        style={{
                          width: '105px',
                          fontWeight: 700,
                          fontSize: '15px',
                          color: '#111111',
                          flexShrink: 0,
                        }}
                      >
                        ข้อมูลบริษัท
                      </div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '18px',
                          color: '#111111',
                        }}
                      >
                        {companyName || 'Thunder Cloud'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      marginBottom: '6px',
                    }}
                  >
                    <div
                      style={{
                        width: '130px',
                        fontWeight: 700,
                        fontSize: '15px',
                        color: '#111111',
                        flexShrink: 0,
                      }}
                    >
                      ข้อมูลบริษัท
                    </div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: '18px',
                        color: '#111111',
                      }}
                    >
                      {companyName || 'Thunder Cloud'}
                    </div>
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    marginBottom: '5px',
                  }}
                >
                  <div style={{ width: '130px', flexShrink: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                      ชื่อพนักงาน(รหัส):
                    </div>
                    <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                      Emp. name (Code)
                    </div>
                  </div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: '14px',
                      color: '#111111',
                      paddingTop: '1px',
                    }}
                  >
                    {displayFullName} ({displayCode})
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                  }}
                >
                  <div style={{ width: '130px', flexShrink: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                      ตำแหน่ง:
                    </div>
                    <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                      Position
                    </div>
                  </div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: '14px',
                      color: '#111111',
                      paddingTop: '1px',
                    }}
                  >
                    {displayPosition}
                  </div>
                </div>
              </div>

              {/* หัวขวา: สลิปเงินเดือน / Pay Slip, รอบเงินเดือน, วันที่จ่าย, เลขที่บัญชี */}
              <div style={{ width: '42%', paddingRight: '28px' }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: '23px',
                    color: '#111111',
                    marginBottom: '5px',
                    lineHeight: 1.25,
                  }}
                >
                  สลิปเงินเดือน / Pay Slip
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    marginBottom: '4px',
                  }}
                >
                  <div style={{ width: '110px', flexShrink: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                      รอบเงินเดือน:
                    </div>
                    <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                      Payroll Period
                    </div>
                  </div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: '14px',
                      color: '#111111',
                      paddingTop: '1px',
                    }}
                  >
                    {periodText}
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    marginBottom: '4px',
                  }}
                >
                  <div style={{ width: '110px', flexShrink: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                      วันที่จ่าย:
                    </div>
                    <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                      Payment Date
                    </div>
                  </div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: '14px',
                      color: '#111111',
                      paddingTop: '1px',
                    }}
                  >
                    {payDateText}
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                  }}
                >
                  <div style={{ width: '110px', flexShrink: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                      เลขที่บัญชี:
                    </div>
                    <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                      Bank Account
                    </div>
                  </div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: '14px',
                      color: '#111111',
                      paddingTop: '1px',
                    }}
                  >
                    {displayAccountNumber}
                  </div>
                </div>
              </div>
            </div>

            {/* ตารางหลัก 3 ช่อง (เงินได้ | รายการหัก | ปี พ.ศ.) */}
            <div
              style={{
                border: '1.5px solid #111111',
                width: '100%',
                boxSizing: 'border-box',
              }}
            >
              {/* แถวหัวตาราง */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr 1fr',
                  borderBottom: '1.5px solid #111111',
                }}
              >
                <div
                  style={{
                    padding: '4px 12px',
                    textAlign: 'center',
                    borderRight: '1.5px solid #111111',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>เงินได้</div>
                  <div style={{ fontWeight: 600, fontSize: '11px', color: '#222222' }}>Earnings</div>
                </div>

                <div
                  style={{
                    padding: '4px 12px',
                    textAlign: 'center',
                    borderRight: '1.5px solid #111111',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                    รายการหัก
                  </div>
                  <div style={{ fontWeight: 600, fontSize: '11px', color: '#222222' }}>
                    Deductions
                  </div>
                </div>

                <div
                  style={{
                    padding: '4px 12px',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>ปี</div>
                  <div style={{ fontWeight: 700, fontSize: '12px', color: '#111111' }}>{yearBE}</div>
                </div>
              </div>

              {/* เนื้อหาตาราง 3 ช่อง */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr 1fr',
                  minHeight: '215px',
                }}
              >
                {/* ช่องที่ 1: เงินได้ (Earnings) */}
                <div
                  style={{
                    padding: '8px 14px',
                    borderRight: '1.5px solid #111111',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                  }}
                >
                  {/* เงินเดือน/ค่าจ้าง */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                        เงินเดือน/ค่าจ้าง
                      </div>
                      <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                        Salary/Wage
                      </div>
                      {slip.proration &&
                        (slip.proration.startDate || slip.proration.endDate) &&
                        typeof slip.proration.paidDays === 'number' && (
                          <div
                            style={{
                              fontWeight: 400,
                              fontSize: '10.5px',
                              color: '#444444',
                              marginTop: '1px',
                            }}
                          >
                            {formatProrationLabel(slip.proration, formatDateThaiBuddhist)}
                          </div>
                        )}
                    </div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: '14px',
                        color: '#111111',
                        textAlign: 'right',
                      }}
                    >
                      {formatSlipAmount(slip.salary)}
                    </div>
                  </div>

                  {/* ค่าล่วงเวลา + บรรทัดย่อยแต่ละสีที่มีชั่วโมง */}
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                          ค่าล่วงเวลา
                        </div>
                        <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                          Overtime
                        </div>
                      </div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '14px',
                          color: '#111111',
                          textAlign: 'right',
                        }}
                      >
                        {formatSlipAmount(slip.otTotal)}
                      </div>
                    </div>

                    {otSubLines.length > 0 && (
                      <div
                        style={{
                          marginTop: '2px',
                          paddingLeft: '8px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '1px',
                        }}
                      >
                        {otSubLines.map((sub, i) => (
                          <div
                            key={i}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'baseline',
                              fontSize: '11px',
                              color: '#333333',
                            }}
                          >
                            <span>- {sub.label}</span>
                            <span style={{ fontWeight: 500, color: '#444444' }}>
                              ({formatSlipAmount(sub.amount)})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* รายการเงินได้จาก items ของสลิปนั้นทุกรายการ */}
                  {earningItems.map((item) => {
                    const paidDateLabel = formatPaidDateShort(item.paidDate);
                    return (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          gap: '8px',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontWeight: 700,
                              fontSize: '13px',
                              color: '#111111',
                              display: 'flex',
                              alignItems: 'baseline',
                              flexWrap: 'wrap',
                              columnGap: '6px',
                            }}
                          >
                            <span>{item.name}</span>
                            {paidDateLabel && (
                              <span
                                style={{
                                  fontWeight: 400,
                                  fontSize: '10px',
                                  color: '#6b7280',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {paidDateLabel}
                              </span>
                            )}
                          </div>
                          <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                            {getEnglishSubtitleForItem(item)}
                          </div>
                        </div>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: '14px',
                            color: '#111111',
                            textAlign: 'right',
                            flexShrink: 0,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {formatSlipAmount(item.amount)}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* ช่องที่ 2: รายการหัก (Deductions) */}
                <div
                  style={{
                    padding: '8px 14px',
                    borderRight: '1.5px solid #111111',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                  }}
                >
                  {/* ประกันสังคม */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                        ประกันสังคม
                      </div>
                      <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                        Social Security Fund
                      </div>
                    </div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: '14px',
                        color: '#111111',
                        textAlign: 'right',
                      }}
                    >
                      {formatSlipAmount(slip.ssoAmount)}
                    </div>
                  </div>

                  {/* ภาษีหัก ณ ที่จ่าย */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                        ภาษีหัก ณ ที่จ่าย
                      </div>
                      <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                        Withholding tax
                      </div>
                    </div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: '14px',
                        color: '#111111',
                        textAlign: 'right',
                      }}
                    >
                      {formatSlipAmount(slip.withholdingTax)}
                    </div>
                  </div>

                  {/* เบิกล่วงหน้า */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                        เบิกล่วงหน้า
                      </div>
                      <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                        Salary Advance
                      </div>
                    </div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: '14px',
                        color: '#111111',
                        textAlign: 'right',
                      }}
                    >
                      {formatSlipAmount(slip.advanceAmount)}
                    </div>
                  </div>

                  {/* รายการหักจาก items ของสลิปนั้นทุกรายการ */}
                  {deductionItems.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                          {item.name}
                        </div>
                        <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                          {getEnglishSubtitleForItem(item)}
                        </div>
                      </div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '14px',
                          color: '#111111',
                          textAlign: 'right',
                        }}
                      >
                        {formatSlipAmount(item.amount)}
                      </div>
                    </div>
                  ))}
                </div>

                {/* ช่องที่ 3: ปี พ.ศ. (ยอดสะสมทั้งปี + รายการลา/เดือน + รวมเงินได้/รายการหักรวม/เงินได้สุทธิ) */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  {/* ส่วนบน: ยอดสะสมทั้งปี */}
                  <div
                    style={{
                      padding: '8px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                          เงินได้สะสม
                        </div>
                        <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                          YTD Earnings
                        </div>
                      </div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '14px',
                          color: '#111111',
                          textAlign: 'right',
                        }}
                      >
                        {formatSlipAmount(ytdTotals.ytdEarnings)}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                          ภาษีหัก ณ ที่จ่ายสะสม
                        </div>
                        <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                          YTD Withholding tax
                        </div>
                      </div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '14px',
                          color: '#111111',
                          textAlign: 'right',
                        }}
                      >
                        {formatSlipAmount(ytdTotals.ytdTax)}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                          เงินประกันสังคมสะสม
                        </div>
                        <div style={{ fontWeight: 400, fontSize: '11px', color: '#333333' }}>
                          Accumulated SSF
                        </div>
                      </div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '14px',
                          color: '#111111',
                          textAlign: 'right',
                        }}
                      >
                        {formatSlipAmount(ytdTotals.ytdSso)}
                      </div>
                    </div>
                  </div>

                  {/* เส้นคั่นแนวนอน */}
                  <div style={{ borderTop: '1.5px solid #111111' }} />

                  {/* ส่วนกลาง: กล่อง รายการลา / เดือน (ตาราง 2x2 แยกฝั่งซ้าย-ขวาชัดเจน) */}
                  <div
                    style={{
                      padding: '6px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: '12px', color: '#111111' }}>
                      รายการลา / เดือน
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        rowGap: '3px',
                        fontSize: '12px',
                        color: '#111111',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'baseline',
                          paddingRight: '12px',
                          borderRight: '1px solid #d1d5db',
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>ลากิจ</span>
                        <span style={{ fontWeight: 600, textAlign: 'right' }}>
                          {leavePersonalText}
                        </span>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'baseline',
                          paddingLeft: '12px',
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>ลาพักร้อน</span>
                        <span style={{ fontWeight: 600, textAlign: 'right' }}>
                          {leaveVacationText}
                        </span>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'baseline',
                          paddingRight: '12px',
                          borderRight: '1px solid #d1d5db',
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>ลาป่วย</span>
                        <span style={{ fontWeight: 600, textAlign: 'right' }}>
                          {leaveSickText}
                        </span>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'baseline',
                          paddingLeft: '12px',
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>ลาอื่นๆ</span>
                        <span style={{ fontWeight: 600, textAlign: 'right' }}>
                          {leaveOtherText}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* แถบสรุปยอด 1 แถว ใต้ตารางยอดเงิน 3 คอลัมน์ พื้นสีเทาอ่อน (#d9d9d9) ขอบดำเส้นเดียวกับตาราง */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr 1fr',
                  borderTop: '1.5px solid #111111',
                  backgroundColor: '#d9d9d9',
                  boxSizing: 'border-box',
                }}
              >
                {/* ใต้คอลัมน์เงินได้: "รวมเงินได้ / Total earnings" ชิดซ้าย และยอด totalEarnings ชิดขวา */}
                <div
                  style={{
                    padding: '6px 14px',
                    borderRight: '1.5px solid #111111',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxSizing: 'border-box',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: '4px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                      รวมเงินได้
                    </span>
                    <span style={{ fontWeight: 500, fontSize: '11px', color: '#333333' }}>
                      / Total earnings
                    </span>
                  </div>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: '15px',
                      color: '#111111',
                      textAlign: 'right',
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {formatSlipAmount(slip.totalEarnings)}
                  </div>
                </div>

                {/* ใต้คอลัมน์รายการหัก: "รวมเงินหัก / Total deductions" และยอด totalDeductions */}
                <div
                  style={{
                    padding: '6px 14px',
                    borderRight: '1.5px solid #111111',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxSizing: 'border-box',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: '4px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                      รวมเงินหัก
                    </span>
                    <span style={{ fontWeight: 500, fontSize: '11px', color: '#333333' }}>
                      / Total deductions
                    </span>
                  </div>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: '15px',
                      color: '#111111',
                      textAlign: 'right',
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {formatSlipAmount(slip.totalDeductions)}
                  </div>
                </div>

                {/* ใต้คอลัมน์ขวา: "เงินได้สุทธิ / Net pay" และยอด netPay */}
                <div
                  style={{
                    padding: '6px 14px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxSizing: 'border-box',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: '4px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontWeight: 700, fontSize: '13.5px', color: '#000000' }}>
                      เงินได้สุทธิ
                    </span>
                    <span style={{ fontWeight: 600, fontSize: '11px', color: '#222222' }}>
                      / Net pay
                    </span>
                  </div>
                  <div
                    style={{
                      fontWeight: 800,
                      fontSize: '16px',
                      color: '#000000',
                      textAlign: 'right',
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {formatSlipAmount(slip.netPay)}
                  </div>
                </div>
              </div>
            </div>

            {/* ใต้ตาราง: หมายเหตุ */}
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '12px',
                marginTop: '7px',
              }}
            >
              <div style={{ flexShrink: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#111111' }}>
                  หมายเหตุ:
                </div>
                <div style={{ fontWeight: 400, fontSize: '10.5px', color: '#333333' }}>
                  Remarks
                </div>
              </div>
              <div
                style={{
                  fontSize: '12.5px',
                  color: '#111111',
                  paddingTop: '1px',
                  whiteSpace: 'pre-wrap',
                  minHeight: '16px',
                }}
              >
                {slip.remark || ''}
              </div>
            </div>

            {/* แถบท้ายสลิป 3 ช่องเรียงกัน: ข้อมูลบริษัทตามกฎหมาย | ผู้จ่ายเงิน | ลงชื่อผู้รับเงิน */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1.25fr 1fr 1fr',
                columnGap: '24px',
                alignItems: 'start',
                marginTop: '6px',
                paddingBottom: '6px',
              }}
            >
              {/* ช่องซ้าย: ชื่อบริษัทตามกฎหมาย / เลขประจำตัวผู้เสียภาษี / ที่อยู่ */}
              <div
                style={{
                  fontSize: '12px',
                  color: '#111111',
                  lineHeight: 1.42,
                  wordBreak: 'break-word',
                }}
              >
                {cleanLegalName && (
                  <div style={{ fontWeight: 700, fontSize: '13px', color: '#111111' }}>
                    {cleanLegalName}
                  </div>
                )}
                {cleanTaxId && (
                  <div style={{ fontWeight: 600, fontSize: '12px', color: '#111111' }}>
                    เลขประจำตัวผู้เสียภาษี {cleanTaxId}
                  </div>
                )}
                {cleanAddress && (
                  <div
                    style={{
                      fontWeight: 400,
                      fontSize: '11.5px',
                      color: '#222222',
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {cleanAddress}
                  </div>
                )}
              </div>

              {/* ช่องกลาง: ผู้จ่ายเงิน + รูปลายเซ็น (ถ้ามี) + ชื่อผู้ลงนาม + กรรมการ */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  fontSize: '12px',
                  color: '#111111',
                }}
              >
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: '13px',
                    height: '20px',
                    lineHeight: '20px',
                  }}
                >
                  ผู้จ่ายเงิน
                </div>
                <div
                  style={{
                    height: '38px',
                    width: '190px',
                    borderBottom: '1.2px solid #111111',
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                    paddingBottom: '2px',
                    boxSizing: 'border-box',
                  }}
                >
                  {hasSignatureImg && (
                    <img
                      src={signatureDataUrl}
                      alt="Signature"
                      style={{
                        maxHeight: '34px',
                        maxWidth: '160px',
                        width: 'auto',
                        objectFit: 'contain',
                        display: 'block',
                      }}
                    />
                  )}
                </div>
                <div
                  style={{
                    height: '18px',
                    lineHeight: '18px',
                    fontWeight: 600,
                    fontSize: '12px',
                    marginTop: '3px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {cleanSignerName || '\u00A0'}
                </div>
                <div
                  style={{
                    height: '17px',
                    lineHeight: '17px',
                    fontWeight: 500,
                    fontSize: '11.5px',
                    color: '#222222',
                  }}
                >
                  กรรมการ
                </div>
              </div>

              {/* ช่องขวา: ลงชื่อผู้รับเงิน + เส้นว่างให้เซ็น + พนักงาน */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  fontSize: '12px',
                  color: '#111111',
                }}
              >
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: '13px',
                    height: '20px',
                    lineHeight: '20px',
                  }}
                >
                  ลงชื่อผู้รับเงิน
                </div>
                <div
                  style={{
                    height: '38px',
                    width: '190px',
                    borderBottom: '1.2px solid #111111',
                    boxSizing: 'border-box',
                  }}
                />
                <div
                  style={{
                    height: '18px',
                    lineHeight: '18px',
                    fontWeight: 600,
                    fontSize: '12px',
                    marginTop: '3px',
                  }}
                >
                  {'\u00A0'}
                </div>
                <div
                  style={{
                    height: '17px',
                    lineHeight: '17px',
                    fontWeight: 500,
                    fontSize: '11.5px',
                    color: '#222222',
                  }}
                >
                  พนักงาน
                </div>
              </div>
            </div>
          </div>

          {/* ท้ายกระดาษ: เส้นคั่นและข้อความข้อมูลส่วนบุคคลสองภาษา */}
          <div
            style={{
              borderTop: '1.2px solid #222222',
              paddingTop: '8px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                fontWeight: 600,
                fontSize: '12px',
                color: '#111111',
                marginBottom: '2px',
              }}
            >
              ข้อมูลเงินเดือนและค่าจ้างเป็นข้อมูลส่วนบุคคล ห้ามเปิดเผยโดยเด็ดขาด นอกจากได้รับอนุญาตจากผู้มีอำนาจของทางบริษัทเท่านั้น
            </div>
            <div
              style={{
                fontWeight: 500,
                fontSize: '11px',
                color: '#222222',
              }}
            >
              Salary and wages are confidential information. Disclosure is strictly prohibited. This document is only valid with an authorized signature and company stamp.
            </div>
          </div>
        </div>
      </div>
    );
  }
);

PayslipDocument.displayName = 'PayslipDocument';

/**
 * แปลง DOM Element ของ PayslipDocument เป็น Canvas ความละเอียดสูง
 * พร้อมป้องกันปัญหาสี oklch ของ Tailwind v4 และรอฟอนต์ภาษาไทยให้พร้อมก่อนเรนเดอร์
 */
async function renderPayslipElementToCanvas(
  element: HTMLElement,
  html2canvasFn?: (element: HTMLElement, options?: Record<string, unknown>) => Promise<HTMLCanvasElement>
): Promise<HTMLCanvasElement> {
  if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
    try {
      await (document as any).fonts.ready;
    } catch {
      // ignore font ready error
    }
  }

  // รอให้รูปภาพทั้งหมดภายในสลิป (เช่น โลโก้บริษัท และรูปลายเซ็น) โหลดและ decode เสร็จสมบูรณ์ก่อนแคปเจอร์เป็น PDF
  const images = Array.from(element.querySelectorAll('img'));
  await Promise.all(
    images.map(async (img) => {
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
      }
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // ignore decode error
        }
      }
    })
  );

  // คำนวณและย่อขนาดเนื้อหาอัตโนมัติ (ถ้าจำเป็น) หลังรูปภาพและฟอนต์พร้อม เพื่อให้ html2canvas จับภาพครบทุกบรรทัดไม่โดนตัด
  applyPayslipAutoScaleToElement(element);

  const renderCanvas = html2canvasFn ?? (await loadPdfTools()).html2canvas;

  return renderCanvas(element, {
    scale: 2.5,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false,
    width: PAYSLIP_WIDTH_PX,
    height: PAYSLIP_HEIGHT_PX,
    windowWidth: 1200,
    onclone: (clonedDoc: Document) => {
      // แปลงฟังก์ชันสี oklch/oklab/color-mix ใน style tags ของ Tailwind v4 เพื่อไม่ให้ html2canvas error
      const styleTags = clonedDoc.querySelectorAll('style');
      styleTags.forEach((styleEl) => {
        if (styleEl.textContent) {
          styleEl.textContent = styleEl.textContent
            .replace(/oklch\([^)]*\)/g, '#111827')
            .replace(/oklab\([^)]*\)/g, '#111827')
            .replace(/color-mix\([^)]*\)/g, '#111827');
        }
      });
    },
  });
}

/**
 * สร้างและดาวน์โหลดไฟล์ PDF สลิปเงินเดือนรายบุคคล (ขนาด A4 แนวนอน) ในเครื่องเท่านั้น
 * ชื่อไฟล์: สลิปเงินเดือน_<ชื่อจริง>_<cycleKey>.pdf
 */
export async function downloadSinglePayslipPdf(
  element: HTMLElement,
  fullName: string,
  cycleKey: string
): Promise<void> {
  const { html2canvas, jsPDF } = await loadPdfTools();
  const canvas = await renderPayslipElementToCanvas(element, html2canvas);
  const imgData = canvas.toDataURL('image/png');

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = pdf.internal.pageSize.getWidth(); // 297 mm
  const pageHeight = pdf.internal.pageSize.getHeight(); // 210 mm

  pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');

  const safeName = (fullName || 'พนักงาน').trim().replace(/[\\/:*?"<>|]/g, '_');
  pdf.save(`สลิปเงินเดือน_${safeName}_${cycleKey}.pdf`);
}

/**
 * สร้างและดาวน์โหลดไฟล์ PDF สลิปเงินเดือนทั้งรอบ (1 หน้าต่อคน เฉพาะที่ยืนยันแล้ว) ในเครื่องเท่านั้น
 */
export async function downloadBatchPayslipsPdf(
  elements: HTMLElement[],
  cycleKey: string
): Promise<void> {
  if (elements.length === 0) return;

  const { html2canvas, jsPDF } = await loadPdfTools();
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  for (let i = 0; i < elements.length; i++) {
    if (i > 0) {
      pdf.addPage('a4', 'landscape');
    }
    const canvas = await renderPayslipElementToCanvas(elements[i], html2canvas);
    const imgData = canvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
  }

  pdf.save(`สลิปเงินเดือน_ทั้งรอบ_${cycleKey}.pdf`);
}
