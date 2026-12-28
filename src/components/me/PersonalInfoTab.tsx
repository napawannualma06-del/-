import React from 'react';
import {
  AlertCircle,
  BookOpen,
  Building2,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  HeartHandshake,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { HRPrivateData, HRProfile, ProfileMaskedSummary, ProfileStatusDoc } from '../../types';
import { maskPhoneLast4, maskSensitiveNumber } from '../../lib/hrService';
import { GoogleVerifyBanner } from './GoogleVerifyBanner';
import { SecretFieldKey } from './types';

interface PersonalInfoTabProps {
  hrProfile: HRProfile;
  profileStatus: ProfileStatusDoc | null;
  masked: ProfileMaskedSummary;
  isVerifiedOwner: boolean;
  googleEmail: string | null;
  googleSigningIn: boolean;
  loadingFullPrivate: boolean;
  googleAuthError: string | null;
  fullPrivateData: HRPrivateData | null;
  revealedSecrets: Record<string, boolean>;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  renderFillStatusBadge: (statusVal?: 'กรอกแล้ว' | 'ยังไม่กรอก') => React.ReactNode;
  renderEyeToggleButton: (fieldKey: SecretFieldKey) => React.ReactNode;
  renderActionButton: (sectionKey: string) => React.ReactNode;
}

export function PersonalInfoTab({
  hrProfile,
  profileStatus,
  masked,
  isVerifiedOwner,
  googleEmail,
  googleSigningIn,
  loadingFullPrivate,
  googleAuthError,
  fullPrivateData,
  revealedSecrets,
  onGoogleSignIn,
  onGoogleSignOut,
  renderFillStatusBadge,
  renderEyeToggleButton,
  renderActionButton,
}: PersonalInfoTabProps) {
  return (
    <div className="space-y-4">
      {/* แถบยืนยันตัวตน Google เดิม */}
      <GoogleVerifyBanner
        isVerifiedOwner={isVerifiedOwner}
        googleEmail={googleEmail}
        googleSigningIn={googleSigningIn}
        loadingFullPrivate={loadingFullPrivate}
        googleAuthError={googleAuthError}
        onSignIn={onGoogleSignIn}
        onSignOut={onGoogleSignOut}
      />

      {/* สถานะอนุมัติแล้ว / บันทึกแล้ว ของเดิม */}
      {profileStatus?.lastStatus === 'approved' && (
        <div className="p-4 rounded-2xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3">
            <span className="p-2 rounded-xl bg-emerald-600 text-white shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs sm:text-sm font-extrabold">สถานะคำขอ: อนุมัติแล้ว</div>
              <p className="text-xs text-emerald-800/90 dark:text-emerald-300/90 mt-0.5">
                คำขอแก้ไขข้อมูลล่าสุดของคุณได้รับการอนุมัติและอัปเดตเข้าระบบ HR เรียบร้อยแล้ว
              </p>
            </div>
          </div>
          {profileStatus.decidedAt && (
            <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 shrink-0">
              อนุมัติเมื่อ {new Date(profileStatus.decidedAt).toLocaleString('th-TH')}
            </span>
          )}
        </div>
      )}

      {profileStatus?.lastStatus === 'applied' && (
        <div className="p-4 rounded-2xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 flex items-start sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3">
            <span className="p-2 rounded-xl bg-emerald-600 text-white shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs sm:text-sm font-extrabold">สถานะข้อมูล: บันทึกแล้ว</div>
              <p className="text-xs text-emerald-800/90 dark:text-emerald-300/90 mt-0.5">
                บันทึกข้อมูลพนักงานเรียบร้อยแล้ว หากต้องการเปลี่ยนแปลงข้อมูลในอนาคตสามารถกดปุ่ม
                &quot;ขอแก้ไข&quot; ได้
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Category Cards (ก - ซ) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* ก. ข้อมูลส่วนตัว */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 shrink-0">
                <User className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  ก. ข้อมูลส่วนตัว
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  ชื่อ-นามสกุล ไทย/อังกฤษ วันเกิด สถานภาพ
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('personal')}</div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">คำนำหน้า</span>
              <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                {(isVerifiedOwner ? fullPrivateData?.title : masked.title) || masked.title || '-'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">ชื่อเล่น</span>
              <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                {masked.nickname || hrProfile.nickname || '-'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">ชื่อ-นามสกุล (ไทย)</span>
              <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                {isVerifiedOwner && (fullPrivateData?.firstNameTh || fullPrivateData?.lastNameTh)
                  ? `${fullPrivateData?.firstNameTh || ''} ${fullPrivateData?.lastNameTh || ''}`.trim()
                  : masked.firstNameTh || masked.lastNameTh
                  ? `${masked.firstNameTh} ${masked.lastNameTh}`.trim()
                  : '-'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">ชื่อ-นามสกุล (อังกฤษ)</span>
              <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                {isVerifiedOwner && (fullPrivateData?.firstNameEn || fullPrivateData?.lastNameEn)
                  ? `${fullPrivateData?.firstNameEn || ''} ${fullPrivateData?.lastNameEn || ''}`.trim()
                  : masked.firstNameEn || masked.lastNameEn
                  ? `${masked.firstNameEn} ${masked.lastNameEn}`.trim()
                  : '-'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">วันเกิด</span>
              <div className="mt-0.5">
                {isVerifiedOwner ? (
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.birthDate || '-'}
                  </span>
                ) : (
                  renderFillStatusBadge(masked.birthDateStatus)
                )}
              </div>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">สถานภาพสมรส</span>
              <span className="font-bold text-slate-800 dark:text-slate-100">
                {(isVerifiedOwner ? fullPrivateData?.maritalStatus : masked.maritalStatus) ||
                  masked.maritalStatus ||
                  '-'}
              </span>
            </div>
          </div>
        </div>

        {/* ข. บัตรประชาชน */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 shrink-0">
                <CreditCard className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  ข. บัตรประชาชน
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  เลขบัตร 13 หลัก วันหมดอายุ และที่อยู่ตามบัตร
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('idcard')}</div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="col-span-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400 block text-[11px]">เลขบัตรประชาชน 13 หลัก</span>
                {renderEyeToggleButton('ssoNumber')}
              </div>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5 block">
                {isVerifiedOwner && revealedSecrets.ssoNumber
                  ? fullPrivateData?.ssoNumber || '-'
                  : isVerifiedOwner && fullPrivateData?.ssoNumber
                  ? maskSensitiveNumber(fullPrivateData.ssoNumber)
                  : masked.ssoNumberMasked || '-'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">วันหมดอายุบัตร</span>
              <div className="mt-0.5">
                {isVerifiedOwner ? (
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.idCardExpiry || '-'}
                  </span>
                ) : (
                  renderFillStatusBadge(masked.idCardExpiryStatus)
                )}
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="text-slate-400 block text-[11px] truncate">
                  ที่อยู่ตามบัตรประชาชน
                </span>
                {renderEyeToggleButton('address')}
              </div>
              <div className="mt-0.5">
                {isVerifiedOwner && revealedSecrets.address ? (
                  <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                    {fullPrivateData?.address || '-'}
                  </span>
                ) : (
                  renderFillStatusBadge(
                    isVerifiedOwner
                      ? fullPrivateData?.address
                        ? 'กรอกแล้ว'
                        : 'ยังไม่กรอก'
                      : masked.addressStatus
                  )
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ค. ติดต่อ */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400 shrink-0">
                <Phone className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  ค. ข้อมูลการติดต่อ
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  ที่อยู่ปัจจุบัน เบอร์มือถือ อีเมล LINE ID
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('contact')}</div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="text-slate-400 block text-[11px]">เบอร์มือถือ</span>
                {renderEyeToggleButton('phone')}
              </div>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5 block">
                {isVerifiedOwner && revealedSecrets.phone
                  ? fullPrivateData?.phone || '-'
                  : isVerifiedOwner && fullPrivateData?.phone
                  ? maskPhoneLast4(fullPrivateData.phone)
                  : masked.phoneMasked || '-'}
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="text-slate-400 block text-[11px] truncate">ที่อยู่ปัจจุบัน</span>
                {renderEyeToggleButton('currentAddress')}
              </div>
              <div className="mt-0.5">
                {isVerifiedOwner && revealedSecrets.currentAddress ? (
                  <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                    {fullPrivateData?.currentAddress || '-'}
                  </span>
                ) : (
                  renderFillStatusBadge(
                    isVerifiedOwner
                      ? fullPrivateData?.currentAddress
                        ? 'กรอกแล้ว'
                        : 'ยังไม่กรอก'
                      : masked.currentAddressStatus
                  )
                )}
              </div>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">อีเมลส่วนตัว</span>
              <div className="mt-0.5">
                {isVerifiedOwner ? (
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100 break-all">
                    {fullPrivateData?.email || '-'}
                  </span>
                ) : (
                  renderFillStatusBadge(masked.emailStatus)
                )}
              </div>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">LINE ID</span>
              <div className="mt-0.5">
                {isVerifiedOwner ? (
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100 break-all">
                    {fullPrivateData?.lineId || '-'}
                  </span>
                ) : (
                  renderFillStatusBadge(masked.lineIdStatus)
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ง. ผู้ติดต่อฉุกเฉิน */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 shrink-0">
                <HeartHandshake className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  ง. ผู้ติดต่อฉุกเฉิน
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  ชื่อผู้ติดต่อ ความสัมพันธ์ และเบอร์โทรศัพท์
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('emergency')}</div>
          </div>

          <div className="text-xs space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-slate-500">ข้อมูลผู้ติดต่อฉุกเฉิน</span>
              <div className="flex items-center gap-1.5">
                {renderFillStatusBadge(
                  isVerifiedOwner
                    ? fullPrivateData?.emergencyName || fullPrivateData?.emergencyPhone
                      ? 'กรอกแล้ว'
                      : 'ยังไม่กรอก'
                    : masked.emergencyStatus
                )}
                {renderEyeToggleButton('emergency')}
              </div>
            </div>
            {isVerifiedOwner && revealedSecrets.emergency ? (
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 block">ชื่อผู้ติดต่อ</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                    {fullPrivateData?.emergencyName || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">ความสัมพันธ์</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.emergencyRelation || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">เบอร์โทรศัพท์</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.emergencyPhone || '-'}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                ข้อมูลชื่อ ความสัมพันธ์ และเบอร์ติดต่อฉุกเฉินถูกซ่อนไว้เพื่อความปลอดภัย
              </p>
            )}
          </div>
        </div>

        {/* จ. บัญชีรับเงินเดือน */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 shrink-0">
                <Building2 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  จ. บัญชีรับเงินเดือน
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  ธนาคาร ชื่อบัญชี และเลขที่บัญชีรับเงินเดือน
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('bank')}</div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">ธนาคาร</span>
              <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                {(isVerifiedOwner ? fullPrivateData?.bankName : masked.bankName) ||
                  masked.bankName ||
                  '-'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-slate-400 block text-[11px]">ชื่อบัญชี</span>
              <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                {(isVerifiedOwner ? fullPrivateData?.accountName : masked.accountName) ||
                  masked.accountName ||
                  '-'}
              </span>
            </div>
            <div className="col-span-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400 block text-[11px]">เลขที่บัญชี</span>
                {renderEyeToggleButton('accountNumber')}
              </div>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5 block">
                {isVerifiedOwner && revealedSecrets.accountNumber
                  ? fullPrivateData?.accountNumber || '-'
                  : isVerifiedOwner && fullPrivateData?.accountNumber
                  ? maskSensitiveNumber(fullPrivateData.accountNumber)
                  : masked.accountNumberMasked || '-'}
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>การเปลี่ยนบัญชีรับเงินต้องรอ HR อนุมัติทุกครั้ง</span>
          </div>
        </div>

        {/* ฉ. ประกันสังคม (ไม่บังคับ) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-purple-50 dark:bg-purple-950/70 text-purple-600 dark:text-purple-400 shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  ฉ. ประกันสังคม{' '}
                  <span className="text-[11px] font-normal text-slate-400">(ไม่บังคับ)</span>
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  สถานพยาบาลที่ต้องการ และประวัติประกันสังคม
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('sso')}</div>
          </div>

          <div className="text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">ข้อมูลสถานพยาบาลและประวัติ สปส.</span>
              {renderFillStatusBadge(masked.ssoSectionStatus)}
            </div>
            {isVerifiedOwner && (
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 grid grid-cols-2 gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-400 block">รพ. ประกันสังคม</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                    {fullPrivateData?.ssoHospital || '-'}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-400 block">เคยมี สปส. มาก่อน</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.hadSsoBefore || '-'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ช. ลดหย่อนภาษี (ไม่บังคับ) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-600 dark:text-teal-400 shrink-0">
                <FileCheck2 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  ช. ลดหย่อนภาษี{' '}
                  <span className="text-[11px] font-normal text-slate-400">(ไม่บังคับ)</span>
                </h3>
                <p className="text-[11px] text-teal-600 dark:text-teal-400 font-semibold truncate">
                  ใช้คำนวณภาษีหัก ณ ที่จ่ายในอนาคต
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('tax')}</div>
          </div>

          <div className="text-xs space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-slate-500">ข้อมูลคู่สมรส บุตร บิดามารดา และเบี้ยประกัน</span>
              <div className="flex items-center gap-1.5">
                {renderFillStatusBadge(masked.taxDeductionStatus)}
                {renderEyeToggleButton('taxDeduction')}
              </div>
            </div>
            {isVerifiedOwner && revealedSecrets.taxDeduction && (
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 block">คู่สมรส</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.spouseHasIncome || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">บุตร (คน)</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.childrenCount ?? 0}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">บิดามารดา (คน)</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {fullPrivateData?.parentsSupportedCount ?? 0}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">ประกันชีวิต/ปี</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {(fullPrivateData?.lifeInsurancePerYear ?? 0).toLocaleString()} บ.
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">ประกันสุขภาพ/ปี</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                    {(fullPrivateData?.healthInsurancePerYear ?? 0).toLocaleString()} บ.
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ซ. การศึกษา (ไม่บังคับ) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400 shrink-0">
                <BookOpen className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  ซ. การศึกษา{' '}
                  <span className="text-[11px] font-normal text-slate-400">(ไม่บังคับ)</span>
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  วุฒิการศึกษาสูงสุด และชื่อสถานศึกษา
                </p>
              </div>
            </div>
            <div className="shrink-0">{renderActionButton('education')}</div>
          </div>

          <div className="text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">ข้อมูลวุฒิการศึกษาและสถานศึกษา</span>
              {renderFillStatusBadge(masked.educationStatus)}
            </div>
            {isVerifiedOwner && (
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 grid grid-cols-2 gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-400 block">วุฒิการศึกษาสูงสุด</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                    {fullPrivateData?.educationLevel || '-'}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-400 block">สถานศึกษา</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                    {fullPrivateData?.educationInstitute || '-'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
