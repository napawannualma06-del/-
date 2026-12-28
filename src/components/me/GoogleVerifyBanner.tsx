import React from 'react';
import { AlertCircle, KeyRound, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';

interface GoogleVerifyBannerProps {
  isVerifiedOwner: boolean;
  googleEmail: string | null;
  googleSigningIn: boolean;
  loadingFullPrivate: boolean;
  googleAuthError: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function GoogleVerifyBanner({
  isVerifiedOwner,
  googleEmail,
  googleSigningIn,
  loadingFullPrivate,
  googleAuthError,
  onSignIn,
  onSignOut,
}: GoogleVerifyBannerProps) {
  return (
    <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/60 space-y-3 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5 sm:mt-0" />
          <div className="min-w-0">
            <div className="font-bold text-slate-900 dark:text-white break-words">
              {isVerifiedOwner
                ? `ยืนยันตัวตนด้วย Google แล้ว (${googleEmail})`
                : 'ระบบปกป้องข้อมูลส่วนบุคคลของพนักงาน'}
            </div>
            <p className="text-slate-600 dark:text-slate-300 text-[11px] mt-0.5">
              {isVerifiedOwner
                ? 'กดไอคอนรูปตาในแต่ละช่องเพื่อดูข้อมูลลับ (ซ่อนอัตโนมัติใน 30 วินาที)'
                : 'ข้อมูลลับจะถูกปิดบางส่วน หากต้องการดูข้อมูลเต็มของคุณ กรุณาเข้าสู่ระบบด้วยบัญชี Google ที่ผูกไว้กับฝ่ายบุคคล'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!googleEmail ? (
            <button
              type="button"
              disabled={googleSigningIn}
              onClick={onSignIn}
              className="w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 text-xs font-bold flex items-center gap-2 shadow-2xs transition cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>
                {googleSigningIn
                  ? 'กำลังเข้าสู่ระบบ...'
                  : 'เข้าสู่ระบบด้วย Google เพื่อดูข้อมูลเต็ม'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignOut}
              className="w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer max-w-full"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">ออกจากระบบ ({googleEmail})</span>
            </button>
          )}
        </div>
      </div>

      {loadingFullPrivate && (
        <div className="p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/80 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 flex items-center gap-2 font-semibold">
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>กำลังตรวจสอบสิทธิ์บัญชี Google และโหลดข้อมูลส่วนบุคคล...</span>
        </div>
      )}

      {googleAuthError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2 font-bold">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span className="break-words">{googleAuthError}</span>
          </div>
          {googleEmail && (
            <button
              type="button"
              onClick={onSignOut}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              ออกจากระบบ
            </button>
          )}
        </div>
      )}
    </div>
  );
}
