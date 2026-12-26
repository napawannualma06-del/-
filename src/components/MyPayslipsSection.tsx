import React, { useState, useEffect, useMemo, useRef, useCallback, Suspense } from 'react';
import {
  AlertCircle,
  Calendar,
  Download,
  Eye,
  EyeOff,
  FileText,
  Lock,
  RefreshCw,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store/useStore';
import { HRProfile, PayrollSettingsDoc, PayrollSlip } from '../types';
import {
  MyPayslipYTDTotals,
  OpeningBalanceByYear,
  computeMySlipYTDTotals,
  fetchMyPayslipsData,
  formatThaiBuddhistDate,
  formatThaiCurrencyAmount,
  formatThaiPayrollPeriod,
  getSlipYearAD,
} from '../lib/myPayslipService';
import type { PayslipDocumentProps } from './PayslipDocument';

const PAYSLIP_WIDTH_PX = 1122;
const PAYSLIP_HEIGHT_PX = 793;
const NET_PAY_REVEAL_TIMEOUT_MS = 30 * 1000; // 30 วินาที
const TOOL_LOAD_ERROR_MESSAGE = 'โหลดเครื่องมือไม่สำเร็จ กรุณาลองใหม่';

const LazyPayslipDocument = React.lazy(() =>
  import('./PayslipDocument').then((m) => ({ default: m.PayslipDocument }))
);

interface MyPayslipsSectionProps {
  isVerifiedOwner: boolean;
  hrProfile: HRProfile;
}

interface PdfPrintJob {
  slip: PayrollSlip;
  ytdTotals: MyPayslipYTDTotals;
  fullName: string;
  PayslipComp: React.ForwardRefExoticComponent<
    PayslipDocumentProps & React.RefAttributes<HTMLDivElement>
  >;
  downloadFn: (element: HTMLElement, fullName: string, cycleKey: string) => Promise<void>;
}

export function MyPayslipsSection({ isVerifiedOwner, hrProfile }: MyPayslipsSectionProps) {
  const user = useStore((s) => s.user);
  const currentUid = user?.uid || '';

  const [slips, setSlips] = useState<PayrollSlip[]>([]);
  const [openingByYear, setOpeningByYear] = useState<Record<number, OpeningBalanceByYear>>({});
  const [settings, setSettings] = useState<PayrollSettingsDoc | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  // Net pay reveal map (auto-hides after 30s)
  const [revealedMap, setRevealedMap] = useState<Record<string, boolean>>({});
  const revealTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Preview modal & PDF download states
  const [previewSlip, setPreviewSlip] = useState<PayrollSlip | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfPrintJob, setPdfPrintJob] = useState<PdfPrintJob | null>(null);
  const offscreenPrintRef = useRef<HTMLDivElement | null>(null);

  // Mobile responsive preview scaling
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = useState(1);

  const clearAllRevealTimers = useCallback(() => {
    Object.values(revealTimersRef.current).forEach((t) => clearTimeout(t));
    revealTimersRef.current = {};
    setRevealedMap({});
  }, []);

  const resetAllPayslipState = useCallback(() => {
    clearAllRevealTimers();
    setSlips([]);
    setOpeningByYear({});
    setSettings(null);
    setSelectedYear(null);
    setLoading(false);
    setLoadError(null);
    setPreviewSlip(null);
    setDownloadingKey(null);
    setPdfError(null);
    setPdfPrintJob(null);
  }, [clearAllRevealTimers]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      Object.values(revealTimersRef.current).forEach((t) => clearTimeout(t));
      revealTimersRef.current = {};
    };
  }, []);

  // Load slips ONLY when isVerifiedOwner === true && currentUid exists;
  // immediately wipe data & close preview when unverified, logged out, or account switched.
  useEffect(() => {
    if (!isVerifiedOwner || !currentUid) {
      resetAllPayslipState();
      return;
    }

    let isCancelled = false;
    resetAllPayslipState();
    setLoading(true);
    setLoadError(null);

    async function load() {
      try {
        const bundle = await fetchMyPayslipsData(currentUid);
        if (isCancelled) return;

        setSlips(bundle.slips);
        setOpeningByYear(bundle.openingByYear);
        setSettings(bundle.settings);

        if (bundle.slips.length > 0) {
          const years = Array.from(new Set(bundle.slips.map((s) => getSlipYearAD(s)))).sort(
            (a, b) => b - a
          );
          setSelectedYear(years[0] ?? null);
        } else {
          setSelectedYear(null);
        }
      } catch {
        if (!isCancelled) {
          setSlips([]);
          setOpeningByYear({});
          setSelectedYear(null);
          setLoadError('ไม่สามารถโหลดข้อมูลสลิปเงินเดือนได้ กรุณาลองใหม่อีกครั้ง');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      isCancelled = true;
    };
  }, [isVerifiedOwner, currentUid, reloadSeq, resetAllPayslipState]);

  // Available years sorted newest first
  const availableYears = useMemo(() => {
    const set = new Set<number>();
    slips.forEach((s) => set.add(getSlipYearAD(s)));
    return Array.from(set).sort((a, b) => b - a);
  }, [slips]);

  // Keep selectedYear valid
  const activeYear = useMemo(() => {
    if (selectedYear !== null && availableYears.includes(selectedYear)) {
      return selectedYear;
    }
    return availableYears[0] ?? null;
  }, [selectedYear, availableYears]);

  // Filtered slips for selected year (already sorted newest cycle first)
  const visibleSlips = useMemo(() => {
    if (activeYear === null) return [];
    return slips.filter((s) => getSlipYearAD(s) === activeYear);
  }, [slips, activeYear]);

  // Toggle net pay reveal with 30-second auto-hide
  const toggleRevealNetPay = useCallback((slipKey: string) => {
    setRevealedMap((prev) => {
      const nextVal = !prev[slipKey];
      if (revealTimersRef.current[slipKey]) {
        clearTimeout(revealTimersRef.current[slipKey]);
        delete revealTimersRef.current[slipKey];
      }
      if (nextVal) {
        revealTimersRef.current[slipKey] = setTimeout(() => {
          setRevealedMap((curr) => ({ ...curr, [slipKey]: false }));
          delete revealTimersRef.current[slipKey];
        }, NET_PAY_REVEAL_TIMEOUT_MS);
      }
      return { ...prev, [slipKey]: nextVal };
    });
  }, []);

  // Measure preview container width so mobile fits full payslip width cleanly
  useEffect(() => {
    if (!previewSlip) return;

    const updateScale = () => {
      const el = previewContainerRef.current;
      if (!el) return;
      const style = window.getComputedStyle(el);
      const padX =
        (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const availableWidth = Math.max(240, el.clientWidth - padX);
      const nextScale = Math.min(1, availableWidth / PAYSLIP_WIDTH_PX);
      setPreviewScale(nextScale);
    };

    updateScale();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && previewContainerRef.current) {
      observer = new ResizeObserver(updateScale);
      observer.observe(previewContainerRef.current);
    }
    window.addEventListener('resize', updateScale);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [previewSlip]);

  // Trigger PDF download using dedicated offscreen unscaled PayslipDocument
  const startDownloadPdf = useCallback(
    async (slip: PayrollSlip) => {
      if (!isVerifiedOwner || !currentUid || downloadingKey) return;
      const slipKey = slip.id || slip.cycleKey;
      setDownloadingKey(slipKey);
      setPdfError(null);

      try {
        const mod = await import('./PayslipDocument');
        const ytdTotals = computeMySlipYTDTotals(slip, slips, openingByYear);
        const fullName =
          slip.snapshot?.fullName || slip.employeeName || hrProfile.fullName || user?.name || 'พนักงาน';

        setPdfPrintJob({
          slip,
          ytdTotals,
          fullName,
          PayslipComp: mod.PayslipDocument,
          downloadFn: mod.downloadSinglePayslipPdf,
        });
      } catch (err) {
        setPdfError(
          err instanceof Error && err.message === TOOL_LOAD_ERROR_MESSAGE
            ? TOOL_LOAD_ERROR_MESSAGE
            : 'โหลดเครื่องมือสร้าง PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
        );
        setDownloadingKey(null);
      }
    },
    [isVerifiedOwner, currentUid, downloadingKey, slips, openingByYear, hrProfile.fullName, user?.name]
  );

  // Execute offscreen PDF capture once unscaled PayslipDocument mounts
  useEffect(() => {
    if (!pdfPrintJob) return;
    let isCancelled = false;

    const timer = window.setTimeout(async () => {
      try {
        if (offscreenPrintRef.current && !isCancelled) {
          await pdfPrintJob.downloadFn(
            offscreenPrintRef.current,
            pdfPrintJob.fullName,
            pdfPrintJob.slip.cycleKey
          );
        }
      } catch (err) {
        if (!isCancelled) {
          setPdfError(
            err instanceof Error && err.message === TOOL_LOAD_ERROR_MESSAGE
              ? TOOL_LOAD_ERROR_MESSAGE
              : 'ไม่สามารถสร้างไฟล์ PDF ได้ กรุณาลองใหม่อีกครั้ง'
          );
        }
      } finally {
        if (!isCancelled) {
          setPdfPrintJob(null);
          setDownloadingKey(null);
        }
      }
    }, 120);

    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [pdfPrintJob]);

  const previewYtdTotals = useMemo(() => {
    if (!previewSlip) return null;
    return computeMySlipYTDTotals(previewSlip, slips, openingByYear);
  }, [previewSlip, slips, openingByYear]);

  const companyName = settings?.companyName || 'Thunder Cloud';
  const logoDataUrl = settings?.logoDataUrl || '';
  const legalCompanyName = settings?.legalCompanyName || '';
  const companyTaxId = settings?.companyTaxId || '';
  const companyAddress = settings?.companyAddress || '';
  const signerName = settings?.signerName || '';
  const signatureDataUrl = settings?.signatureDataUrl || '';

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              สลิปของฉัน
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              ดูและดาวน์โหลดสลิปเงินเดือนที่ยืนยันแล้วของตัวเอง (PDF)
            </p>
          </div>
        </div>

        {isVerifiedOwner && !loading && !loadError && availableYears.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            <label
              htmlFor="my-payslip-year-select"
              className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1"
            >
              <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>ปี พ.ศ.:</span>
            </label>
            <select
              id="my-payslip-year-select"
              value={activeYear ?? ''}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  พ.ศ. {y + 543}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Unverified State */}
      {!isVerifiedOwner ? (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
          <div className="p-2 rounded-lg bg-slate-200/70 dark:bg-slate-700/70 text-slate-500 dark:text-slate-300 shrink-0">
            <Lock className="w-4 h-4" />
          </div>
          <span className="font-semibold">
            ยืนยันตัวตนด้วย Google ก่อนเพื่อดูสลิปเงินเดือน
          </span>
        </div>
      ) : loading ? (
        <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-emerald-600 dark:text-emerald-400" />
          <span>กำลังโหลดข้อมูลสลิปเงินเดือนของคุณ...</span>
        </div>
      ) : loadError ? (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadSeq((n) => n + 1)}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>ลองใหม่</span>
          </button>
        </div>
      ) : slips.length === 0 ? (
        <div className="py-8 px-4 text-center rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 font-medium">
          ยังไม่มีสลิปที่ยืนยันแล้ว
        </div>
      ) : (
        <div className="space-y-3">
          {pdfError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{pdfError}</span>
              </div>
              <button
                type="button"
                onClick={() => setPdfError(null)}
                className="p-1 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer"
                aria-label="ปิดข้อความแจ้งเตือน"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden">
            {visibleSlips.map((slip) => {
              const slipKey = slip.id || slip.cycleKey;
              const isRevealed = Boolean(revealedMap[slipKey]);
              const isDownloadingThis = downloadingKey === slipKey;
              const periodLabel = formatThaiPayrollPeriod(slip.cycleKey);
              const payDateLabel = formatThaiBuddhistDate(slip.payDate);

              return (
                <div
                  key={slipKey}
                  className="p-3.5 sm:p-4 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  {/* Period & Pay Date */}
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white break-words">
                      รอบเงินเดือน: {periodLabel}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                      <span>วันที่จ่าย: {payDateLabel}</span>
                    </div>
                  </div>

                  {/* Net Pay (masked with 30s reveal) + Actions */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between md:justify-end gap-2.5 sm:gap-3 shrink-0">
                    <div className="flex items-center justify-between sm:justify-start gap-2 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/80">
                      <div className="text-xs">
                        <span className="text-slate-500 dark:text-slate-400 mr-1.5">
                          ยอดสุทธิ:
                        </span>
                        <span className="font-mono font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                          {isRevealed
                            ? `${formatThaiCurrencyAmount(slip.netPay)} บาท`
                            : '•••••'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleRevealNetPay(slipKey)}
                        className="p-1.5 rounded-lg bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                        title={
                          isRevealed
                            ? 'ซ่อนยอดสุทธิ'
                            : 'แสดงยอดสุทธิ (ซ่อนอัตโนมัติใน 30 วินาที)'
                        }
                        aria-label={isRevealed ? 'ซ่อนยอดสุทธิ' : 'แสดงยอดสุทธิ'}
                      >
                        {isRevealed ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPdfError(null);
                          setPreviewSlip(slip);
                        }}
                        className="flex-1 sm:flex-none px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>ดูสลิป</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(downloadingKey)}
                        onClick={() => startDownloadPdf(slip)}
                        className="flex-1 sm:flex-none px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-2xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isDownloadingThis ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>กำลังโหลด...</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5" />
                            <span>ดาวน์โหลด PDF</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Payslip Preview Modal (Mobile-scaled view, PDF rendered unscaled offscreen) */}
      {isVerifiedOwner && previewSlip && previewYtdTotals && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewSlip(null);
          }}
        >
          <div className="bg-slate-100 dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-300 dark:border-slate-700 w-full max-w-[1180px] max-h-[94vh] flex flex-col overflow-hidden">
            {/* Top Bar */}
            <div className="px-3.5 py-3 sm:px-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    สลิปเงินเดือน: {formatThaiPayrollPeriod(previewSlip.cycleKey)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    วันที่จ่าย {formatThaiBuddhistDate(previewSlip.payDate)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={Boolean(downloadingKey)}
                  onClick={() => startDownloadPdf(previewSlip)}
                  className="flex-1 sm:flex-none min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {downloadingKey === (previewSlip.id || previewSlip.cycleKey) ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>กำลังสร้าง PDF...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>ดาวน์โหลด PDF</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setPreviewSlip(null)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold flex items-center justify-center gap-1 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  <span>ปิด</span>
                </button>
              </div>
            </div>

            {pdfError && (
              <div className="mx-3.5 mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2 shrink-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{pdfError}</span>
              </div>
            )}

            {/* Scaled Payslip Document Preview Area */}
            <div
              ref={previewContainerRef}
              className="p-2.5 sm:p-5 overflow-y-auto overflow-x-hidden flex-1 flex justify-center items-start bg-slate-200/70 dark:bg-slate-950/70"
            >
              <Suspense
                fallback={
                  <div className="py-16 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
                    <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
                    <span>กำลังโหลดเอกสารสลิปเงินเดือน...</span>
                  </div>
                }
              >
                <div
                  className="shadow-xl border border-slate-300 bg-white shrink-0 overflow-hidden"
                  style={{
                    width: `${Math.round(PAYSLIP_WIDTH_PX * previewScale)}px`,
                    height: `${Math.round(PAYSLIP_HEIGHT_PX * previewScale)}px`,
                  }}
                >
                  <div
                    style={{
                      width: `${PAYSLIP_WIDTH_PX}px`,
                      height: `${PAYSLIP_HEIGHT_PX}px`,
                      transform: `scale(${previewScale})`,
                      transformOrigin: 'top left',
                    }}
                  >
                    <LazyPayslipDocument
                      companyName={companyName}
                      logoDataUrl={logoDataUrl}
                      legalCompanyName={legalCompanyName}
                      companyTaxId={companyTaxId}
                      companyAddress={companyAddress}
                      signerName={signerName}
                      signatureDataUrl={signatureDataUrl}
                      slip={previewSlip}
                      employeeUsername={user?.username}
                      employeeCode={hrProfile.employeeCode}
                      ytdTotals={previewYtdTotals}
                    />
                  </div>
                </div>
              </Suspense>
            </div>
          </div>
        </div>
      )}

      {/* Offscreen Unscaled Render Container for Full-Size PDF Download */}
      {isVerifiedOwner && pdfPrintJob && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: '0px',
            zIndex: -100,
            pointerEvents: 'none',
          }}
        >
          <pdfPrintJob.PayslipComp
            ref={offscreenPrintRef}
            companyName={companyName}
            logoDataUrl={logoDataUrl}
            legalCompanyName={legalCompanyName}
            companyTaxId={companyTaxId}
            companyAddress={companyAddress}
            signerName={signerName}
            signatureDataUrl={signatureDataUrl}
            slip={pdfPrintJob.slip}
            employeeUsername={user?.username}
            employeeCode={hrProfile.employeeCode}
            ytdTotals={pdfPrintJob.ytdTotals}
          />
        </div>
      )}
    </div>
  );
}
