export type Role = 'employee' | 'admin';
export type WorkStatus = 'working' | 'off_work';
export type AccountStatus = 'pending' | 'approved' | 'rejected';

export interface UserProfile {
  uid: string;
  username: string;
  name: string;
  role: Role;
  pin?: string;
  hasPin?: boolean;
  email?: string;
  fcmToken?: string;
  workStatus?: WorkStatus;
  offWorkAt?: number;
  lastActiveAt?: number;
  lastActionAt?: number;
  clockedInAt?: number;
  autoClockOutReason?: string;
  avatarEmoji?: string;
  avatarPhoto?: string;
  avatarPhotoUpdatedAt?: number;
  createdAt: number;
  accountStatus?: AccountStatus;
  approvedAt?: number;
  approvedBy?: string;
  passwordResetRequested?: boolean;
  passwordResetRequestedAt?: number;
  authMethod?: 'google' | 'pin' | 'password';
  systemRole?: SystemRole;
  isRoleOnlyUser?: boolean;
  photoURL?: string;
}

export interface DutyWorker {
  uid: string;
  name: string;
  username: string;
  joinedAt: number;
}

export interface CreditCheckDuty {
  workers: DutyWorker[];
  updatedAt: number;
}

export interface Agent {
  id: string;
  name: string;
  createdAt: number;
  createdBy?: string;
  createdById?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  promptpayType?: string;
  phone?: string;
  province?: string;
  notes?: string;
  qrImageUrl?: string;
  updatedAt?: number;
  updatedBy?: string;
}

export interface Case {
  id: string;
  caseKey?: string; // Key สุ่ม 6 หลักสำหรับระบุเคส เช่น 'A9B2K7'
  agentName: string;
  iphoneModel: string;
  province: string;
  status: 'pending' | 'credit_check' | 'processing' | 'closed' | 'cancelled';
  contractNumber?: string;
  contractUpdatedAt?: number;
  contractUpdatedBy?: string;
  remarks?: string;
  remarksUpdatedAt?: number;
  remarksUpdatedBy?: string;
  assigneeId?: string;
  assigneeName?: string;
  previousAssigneeName?: string;
  previousAssigneeId?: string;
  returnedBy?: string;
  returnedById?: string;
  returnedAt?: number;
  returnedReason?: string;
  isStuck?: boolean;
  stuckAt?: number;
  stuckBy?: string;
  stuckReason?: string;
  createdAt: number;
  updatedAt: number;
  acceptedAt?: number;
  durationMs?: number; // ระยะเวลาตั้งแต่เริ่มรับเคสจนจบเคส (มิลลิวินาที)
  completedAt?: number;
  cancelledAt?: number;
  cancelledBy?: string;
  taskTitle?: string;
  isCustomTask?: boolean;
  caseType?: string;
}

export interface ActivityLog {
  id: string;
  type: 'create_case' | 'accept_case' | 'stuck_case' | 'return_case' | 'transfer_case' | 'close_case' | 'contract_case' | 'remark_case' | 'cancel_case' | 'auto_clock_out' | 'clock_in' | 'clock_out';
  actorId: string;
  actorName: string;
  actorAvatarEmoji?: string;
  description: string;
  caseId?: string;
  caseKey?: string; // Key สุ่ม 6 หลักของเคส
  iphoneModel?: string;
  contractNumber?: string;
  timestamp: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderRole: string;
  senderAvatarEmoji?: string;
  text: string;
  mentions?: string[];
  createdAt: number;
}

export type TechnicalIssueStatus = 'pending' | 'in_progress' | 'resolved';

export interface TechnicalIssue {
  id: string;
  title: string;              // หัวข้อ
  serialNumber: string;       // เลข SN
  description: string;        // กล่อง Text รายละเอียด
  status: TechnicalIssueStatus; // รอแก้ ('pending') | รับเรื่อง ('in_progress') | เสร็จสิ้น ('resolved')
  reporterId: string;         // รหัสผู้ส่งแจ้ง
  reporterName: string;       // ชื่อผู้ส่งแจ้ง
  reporterUsername?: string;  // @username ผู้ส่งแจ้ง
  reporterAvatarEmoji?: string;
  createdAt: number;
  updatedAt: number;
  resolvedAt?: number;
  resolvedBy?: string;
  adminNote?: string;         // บันทึก/หมายเหตุตอบกลับจากแอดมิน
  statusChangedBy?: string;   // ผู้เปลี่ยนสถานะล่าสุด (เช่น แอดมิน)
}

export type OvertimeStatus = 'pending' | 'approved' | 'rejected';

export type OvertimeType = 'holiday_in_hours' | 'holiday_after_hours' | 'workday';

export interface OvertimeRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeUsername?: string;
  employeeAvatarEmoji?: string;
  date: string;               // YYYY-MM-DD
  startTime: string;          // HH:mm
  endTime: string;            // HH:mm
  hours: number;              // Total hours e.g. 2.5
  reason: string;             // Reason
  status: OvertimeStatus;     // 'pending' | 'approved' | 'rejected'
  otType?: OvertimeType;      // holiday_in_hours (แดง) | holiday_after_hours (เขียว) | workday (ฟ้า)
  otTypeSuggested?: OvertimeType | null;
  otTypeChangedByEmployee?: boolean;
  otTypeModifiedBy?: string;
  otTypeModifiedAt?: number;
  previousOtType?: OvertimeType;
  dateModifiedBy?: string;
  dateModifiedById?: string;
  dateModifiedAt?: number;
  previousDate?: string;
  approvedBy?: string;
  approvedById?: string;
  reviewedAt?: number;
  adminComment?: string;
  cyclePeriod: string;        // e.g. "2026-09" (26 Aug - 25 Sep)
  createdAt: number;
  updatedAt: number;
}

export type AdvanceStatus = 'pending' | 'approved' | 'rejected';

export interface AdvanceRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeUsername?: string;
  employeeAvatarEmoji?: string;
  amount: number;             // จำนวนเงินที่ขอเบิกแอดวานซ์ (บาท)
  requestDate: string;        // วันที่ขอเบิก YYYY-MM-DD
  reason: string;             // เหตุผลหรือวัตถุประสงค์ในการขอเบิก
  bankName?: string;          // ธนาคารที่ให้โอนเข้า (ตัวเลือก)
  accountNumber?: string;     // เลขที่บัญชี (ตัวเลือก)
  accountName?: string;       // ชื่อบัญชี (ตัวเลือก)
  status: AdvanceStatus;      // 'pending' | 'approved' | 'rejected'
  cyclePeriod: string;        // รอบบิลตัดยอด 25 (e.g. "2026-09" คือ 26 ส.ค. - 25 ก.ย.)
  slipUrl?: string;           // รูปภาพสลิปการโอนเงิน (base64 data url)
  slipFileName?: string;      // ชื่อไฟล์สลิป
  slipUploadedAt?: number;    // วันเวลาที่แนบสลิป
  slipUploadedBy?: string;    // ผู้แนบสลิป (เช่น แอดมิน หรือ พนักงาน)
  approvedBy?: string;        // ชื่อแอดมินที่พิจารณา
  approvedById?: string;      // ID แอดมิน
  reviewedAt?: number;        // วันเวลาที่พิจารณา
  adminComment?: string;      // หมายเหตุจากแอดมิน
  createdAt: number;
  updatedAt: number;
}

export type LeaveType = 'sick' | 'personal' | 'vacation' | 'maternity' | 'military';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeUsername?: string;
  employeeAvatarEmoji?: string;
  leaveType: LeaveType;
  startDate: string;          // YYYY-MM-DD
  endDate: string;            // YYYY-MM-DD
  dates: string[];            // รายการวันที่นับจริง (YYYY-MM-DD)
  dayCount: number;           // จำนวนวันที่นับจริง
  reason: string;
  shortNotice: boolean;       // แจ้งล่วงหน้าไม่ถึง 3 วัน (สำหรับลากิจ/พักร้อน)
  overQuota: boolean;         // เกินโควต้าประจำปี
  status: LeaveStatus;        // 'pending' | 'approved' | 'rejected' | 'cancelled'
  reviewedBy?: string | null;
  reviewedAt?: number | null;
  adminComment?: string | null;
  scheduleBackup?: Record<string, string | null> | null;
  createdAt: number;
  updatedAt: number;
}

export type PromptPayTargetType = 'phone' | 'id_card' | 'bank_account' | 'other';

export interface EmployeePaymentMethod {
  id: string;                 // unique id (often employee's user uid or doc id)
  employeeId: string;         // User UID
  employeeName: string;       // ชื่อพนักงาน
  employeeUsername?: string;  // @username
  avatarEmoji?: string;       // อิโมจิประจำตัว
  bankName: string;           // ธนาคาร หรือ 'พร้อมเพย์'
  accountNumber: string;      // เลขบัญชี หรือ เบอร์พร้อมเพย์
  accountName: string;        // ชื่อ-นามสกุล บัญชีผู้รับ
  promptpayType?: PromptPayTargetType; // ประเภท เช่น เบอร์โทร, บัตรประชาชน, บัญชีธนาคาร
  qrImageUrl?: string;        // รูป QR Code ที่พนักงานอัปโหลดเอง (Base64)
  note?: string;              // หมายเหตุ เช่น "ฝากซื้อของโอนคืนเบอร์นี้นะครับ", "พร้อมเพย์เบอร์นี้เลย"
  createdAt: number;
  updatedAt: number;
  updatedBy?: string;
}

export type RepaymentCategory = 'buy_for_me' | 'excess_refund' | 'shared_expense' | 'other';

export interface PeerRepayment {
  id: string;
  fromEmployeeId: string;     // ผู้โอนคืน
  fromEmployeeName: string;
  fromEmployeeUsername?: string;
  fromAvatarEmoji?: string;
  toEmployeeId: string;       // ผู้รับเงิน
  toEmployeeName: string;
  toEmployeeUsername?: string;
  toAvatarEmoji?: string;
  amount: number;             // ยอดเงิน (บาท)
  category: RepaymentCategory; // 'buy_for_me' (ฝากซื้อของ) | 'excess_refund' (จ่ายเงินเกิน) | 'shared_expense' (หารกัน) | 'other'
  description?: string;       // รายละเอียด เช่น "ค่าข้าวมันไก่", "เงินทอนค่าของ"
  slipUrl?: string;           // แนบรูปสลิปการโอนคืน (Base64)
  status: 'completed' | 'pending';
  createdAt: number;
}

// ===============================================================
// Shift & Work Schedule Types
// ===============================================================

export interface ShiftTemplate {
  id: string;
  name: string;        // ชื่อกะ เช่น "กะเช้า", "กะบ่าย", "กะดึก"
  startTime: string;   // เวลาเริ่ม "HH:mm" เช่น "08:00"
  endTime: string;     // เวลาเลิก "HH:mm" เช่น "17:00"
  color: string;       // รหัสสี เช่น "#10b981", "emerald"
  shortCode?: string;  // ตัวย่อในช่อง เช่น "เช้า", "บ่าย", "ดึก"
}

export interface EmployeeShiftPref {
  employeeId: string;
  regularOffDays: number[]; // วันหยุดประจำสัปดาห์ (0 = อาทิตย์, 1 = จันทร์, ..., 6 = เสาร์)
  defaultShiftId?: string;  // กะประจำ
  hiddenFromSchedule?: boolean; // ซ่อนจากตารางหรือไม่
}

export type SpecialDayType = 'off' | 'leave' | 'holiday';

export interface CycleScheduleDoc {
  // days[employeeId][dateStr YYYY-MM-DD] = shiftId | 'off' | 'leave' | 'holiday'
  days: Record<string, Record<string, string>>;
  updatedAt?: number;
  updatedBy?: string;
}

// ===============================================================
// HR Basic Employee Profile Types (system_settings/hr_profiles)
// ===============================================================

export type HRProbationStatus = 'probation' | 'passed';

export interface HRProfile {
  fullName: string;
  nickname: string;
  position: string;
  startDate: string; // YYYY-MM-DD
  probationDays: number; // ค่าเริ่ม 119
  probationEndDate: string; // YYYY-MM-DD
  probationStatus: HRProbationStatus; // 'probation' | 'passed'
  notEmployee: boolean;
  employeeCode?: string; // รหัสพนักงาน เช่น TDE-001
  lastWorkingDate?: string; // วันทำงานวันสุดท้าย YYYY-MM-DD ว่าง = ยังทำงานอยู่
}

export interface HRProfilesDoc {
  profiles: Record<string, HRProfile>;
  allowPinLogin?: boolean;
  updatedAt?: number;
  updatedBy?: string;
}

// ===============================================================
// HR Confidential Private Data (hr_private/{employeeId})
// ===============================================================

export type HRSSOStatus = 'enrolled' | 'not_enrolled';

export interface HRPrivateData {
  bankName: string;
  accountNumber: string;
  accountName: string;
  salary: number;
  ssoNumber: string;
  ssoStatus: HRSSOStatus; // 'enrolled' | 'not_enrolled'
  ssoRatePercent: number; // ค่าเริ่ม 5
  ssoCapAmount: number;   // ค่าเริ่ม 875
  address?: string;       // ที่อยู่ตามบัตรประชาชน (สำหรับ 50 ทวิ)
  // ก. ข้อมูลส่วนตัว
  title?: string;         // นาย/นาง/นางสาว
  firstNameTh?: string;
  lastNameTh?: string;
  firstNameEn?: string;
  lastNameEn?: string;
  birthDate?: string;     // YYYY-MM-DD
  maritalStatus?: string; // โสด/สมรส/หย่า/หม้าย
  // ข. บัตรประชาชน (ssoNumber, address ใช้ช่องเดิมด้านบน)
  idCardExpiry?: string;  // YYYY-MM-DD
  // ค. ติดต่อ
  currentAddress?: string;
  phone?: string;
  email?: string;
  lineId?: string;
  // ง. ผู้ติดต่อฉุกเฉิน
  emergencyName?: string;
  emergencyRelation?: string;
  emergencyPhone?: string;
  // ฉ. ประกันสังคม
  ssoHospital?: string;
  hadSsoBefore?: string;  // 'เคยมี' | 'ไม่เคย' | ''
  // ช. ลดหย่อนภาษี
  spouseHasIncome?: string; // 'ไม่มีคู่สมรส' | 'มีรายได้' | 'ไม่มีรายได้' | ''
  childrenCount?: number;
  parentsSupportedCount?: number; // 0-4
  lifeInsurancePerYear?: number;
  healthInsurancePerYear?: number;
  // ซ. การศึกษา
  educationLevel?: string;
  educationInstitute?: string;
  updatedAt?: number;
  updatedBy?: string;
}

// ===============================================================
// Employee Self-Service Profile Requests & Masked Status
// ===============================================================

export interface EmployeeSelfSubmittedFields {
  // ก. ข้อมูลส่วนตัว (nickname เก็บใน hr_profiles, ที่เหลือเก็บใน hr_private)
  title?: string;
  firstNameTh?: string;
  lastNameTh?: string;
  firstNameEn?: string;
  lastNameEn?: string;
  nickname?: string;
  birthDate?: string;
  maritalStatus?: string;
  // ข. บัตรประชาชน
  ssoNumber?: string;
  idCardExpiry?: string;
  address?: string;
  // ค. ติดต่อ
  currentAddress?: string;
  phone?: string;
  email?: string;
  lineId?: string;
  // ง. ผู้ติดต่อฉุกเฉิน
  emergencyName?: string;
  emergencyRelation?: string;
  emergencyPhone?: string;
  // จ. บัญชีรับเงินเดือน
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
  // ฉ. ประกันสังคม
  ssoHospital?: string;
  hadSsoBefore?: string;
  // ช. ลดหย่อนภาษี
  spouseHasIncome?: string;
  childrenCount?: number;
  parentsSupportedCount?: number;
  lifeInsurancePerYear?: number;
  healthInsurancePerYear?: number;
  // ซ. การศึกษา
  educationLevel?: string;
  educationInstitute?: string;
}

export type ProfileRequestType = 'first_time' | 'edit';
export type ProfileRequestStatus = 'first_time' | 'pending' | 'approved' | 'rejected' | 'applied';

export interface ProfileRequestDoc {
  id?: string;
  employeeId: string;
  employeeName: string;
  type: ProfileRequestType;
  status: ProfileRequestStatus;
  data: Partial<EmployeeSelfSubmittedFields>;
  submittedAt: number;
  decidedAt?: number | null;
  decidedBy?: string | null;
  rejectReason?: string;
}

export interface ProfileMaskedSummary {
  // ชื่อ-สกุล คำนำหน้า ชื่อเล่น (แสดงเต็มได้)
  title?: string;
  firstNameTh?: string;
  lastNameTh?: string;
  firstNameEn?: string;
  lastNameEn?: string;
  nickname?: string;
  maritalStatus?: string;
  birthDateStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  // เลขบัตร maskSensitiveNumber
  ssoNumberMasked?: string;
  idCardExpiryStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  // เบอร์โทรเห็นแค่ 4 ตัวท้าย
  phoneMasked?: string;
  emailStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  lineIdStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  // ธนาคาร + เลขบัญชี maskSensitiveNumber
  bankName?: string;
  accountName?: string;
  accountNumberMasked?: string;
  // ที่อยู่ / ผู้ติดต่อฉุกเฉิน / ลดหย่อน / ประกันสังคม / การศึกษา = แค่ "กรอกแล้ว" หรือ "ยังไม่กรอก"
  addressStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  currentAddressStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  emergencyStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  ssoSectionStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  taxDeductionStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
  educationStatus?: 'กรอกแล้ว' | 'ยังไม่กรอก';
}

export interface ProfileStatusDoc {
  employeeId?: string;
  hasSubmittedFirstTime: boolean;
  pendingRequestId?: string | null;
  lastStatus: 'pending' | 'approved' | 'rejected' | 'applied';
  rejectReason?: string;
  submittedAt: number;
  decidedAt?: number | null;
  maskedSummary: ProfileMaskedSummary;
}

export interface EmployeeLoginDoc {
  employeeId?: string;
  email: string; // ตัวพิมพ์เล็ก
  linkedAt: number;
  linkedBy: string;
}

// ===============================================================
// Payroll Settings (system_settings/payroll_settings) & Slips (payroll_slips/{cycleKey}_{employeeId})
// ===============================================================

export type PayrollItemType = 'earning' | 'deduction';

export interface PayrollItemDefinition {
  id: string;
  name: string;        // ชื่อ (ไทย)
  nameEn?: string;     // ชื่ออังกฤษ (ไม่บังคับ)
  type: PayrollItemType; // 'earning' = เงินได้ | 'deduction' = รายการหัก
  enabled: boolean;    // เปิด/ปิดใช้งาน
}

export interface PayrollSettingsDoc {
  companyName: string; // ค่าเริ่ม "Thunder Cloud"
  logoDataUrl?: string; // โลโก้บริษัท (data URL PNG/JPG ย่อไม่เกิน 400px และไม่เกิน 300KB)
  otMultiplierHolidayInHours: number | null;     // แดง
  otMultiplierHolidayAfterHours: number | null;  // เขียว
  otMultiplierWorkday: number | null;            // ฟ้า
  otMultiplierUnspecified: number | null;        // ไม่ระบุ
  payItems: PayrollItemDefinition[];
  usedPayItemIds?: string[]; // รายการที่เคยใช้ในสลิปที่ยืนยันแล้ว (ห้ามลบจริง ให้ปิดใช้งานแทน)
  defaultPayDates?: Record<string, string>; // วันที่จ่ายของแต่ละรอบ (ถ้าบันทึกไว้)
  employeeCodePrefix?: string; // รหัสนำหน้าพนักงาน ค่าเริ่ม 'TDE'
  // ข้อมูลสำหรับหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)
  legalCompanyName?: string;   // ชื่อนิติบุคคลตามกฎหมาย (แยกจาก companyName ที่ใช้บนสลิป)
  companyAddress?: string;     // ที่อยู่บริษัท
  companyTaxId?: string;       // เลขประจำตัวผู้เสียภาษี 13 หลัก
  ssoEmployerAccount?: string; // เลขที่บัญชีนายจ้างประกันสังคม
  signerName?: string;         // ชื่อผู้ลงนาม
  signatureDataUrl?: string;   // รูปลายเซ็น (data URL ไม่บังคับ ย่อไม่เกิน 400px และไม่เกิน 300KB)
  updatedAt?: number;
  updatedBy?: string;
}

export type PayrollSlipStatus = 'draft' | 'confirmed';

export interface PayrollOTLine {
  hours: number;
  multiplier: number;
  amount: number;
}

export interface PayrollOTLines {
  holiday_in_hours: PayrollOTLine;
  holiday_after_hours: PayrollOTLine;
  workday: PayrollOTLine;
  unspecified: PayrollOTLine;
}

export interface PayrollSlipItem {
  id: string;
  name: string;
  nameEn?: string;
  type: PayrollItemType;
  amount: number;
  paidDate?: string; // YYYY-MM-DD (ไม่บังคับ)
}

export interface PayrollEmployeeSnapshot {
  fullName: string;
  nickname?: string;
  position: string;
  bankName: string;
  accountNumber: string;
  accountName?: string;
}

export interface PayrollLeaveDays {
  personal?: number;
  sick?: number;
  vacation?: number;
  other?: number;
}

export interface PayrollSalaryProration {
  fullSalary: number;
  startDate: string;
  paidDays: number;
  endDate?: string; // วันทำงานวันสุดท้าย กรณีลาออกกลางรอบ (startDate เป็น '' ได้ ถ้าไม่ได้เข้างานกลางรอบ)
}

export interface PayrollSlip {
  id?: string; // <cycleKey>_<employeeId>
  employeeId: string;
  cycleKey: string;
  year: number; // ปี ค.ศ. ของ cycleKey
  payDate: string; // YYYY-MM-DD แอดมินเลือก
  status: PayrollSlipStatus; // 'draft' | 'confirmed'
  salary: number;
  proration?: PayrollSalaryProration;
  hourlyRate: number;
  otLines: PayrollOTLines;
  otTotal: number;
  ssoAmount: number;
  advanceAmount: number;
  withholdingTax: number;
  items: PayrollSlipItem[];
  totalEarnings: number;
  totalDeductions: number;
  netPay: number;
  remark: string;
  leaveDays?: PayrollLeaveDays;
  snapshot?: PayrollEmployeeSnapshot;
  employeeName?: string;
  position?: string;
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
  confirmedAt?: number | null;
  confirmedBy?: string | null;
  unconfirmedAt?: number;
  unconfirmedBy?: string;
  unconfirmReason?: string;
  updatedAt: number;
  updatedBy: string;
}

// ===============================================================
// Tax Certificates 50 ทวิ (tax_certificates/{year}_{employeeId})
// ===============================================================

export interface TaxCertificateDoc {
  id?: string; // <year>_<employeeId>
  year: number; // ปี ค.ศ.
  employeeId: string;
  seqNo: number; // ลำดับที่บนเอกสาร
  openingIncome: number; // ยอดยกมาเงินได้ (ค่าเริ่ม 0)
  openingTax: number; // ยอดยกมาภาษี (ค่าเริ่ม 0)
  openingSso: number; // ยอดยกมาประกันสังคม (ค่าเริ่ม 0)
  openingNote: string; // หมายเหตุยอดยกมา
  nameOnDoc: string; // ชื่อบนเอกสาร (ค่าเริ่ม = ชื่อ-สกุลจาก HR แก้ได้)
  issueDate: string; // วันที่ออกหนังสือรับรอง YYYY-MM-DD
  updatedAt: number;
  updatedBy: string;
}

// ===============================================================
// Role & Access Request Types (Round A: user_roles, access_requests, role_audit)
// ===============================================================

export type SystemRole = 'employee' | 'supervisor' | 'hr' | 'executive' | 'super';

export interface UserRoleDoc {
  email?: string; // docId = email ตัวพิมพ์เล็ก
  role: SystemRole;
  displayName: string;
  employeeId?: string;
  updatedAt: number;
  updatedBy: string;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccessRequestDoc {
  email: string; // docId = email ตัวพิมพ์เล็ก
  displayName: string;
  photoURL: string;
  status: AccessRequestStatus;
  createdAt: number;
  decidedAt?: number | null;
  decidedBy?: string | null;
}

export interface RoleAuditDoc {
  id?: string;
  targetEmail: string;
  fromRole: string;
  toRole: string;
  detail?: string;
  byEmail: string;
  at: number;
}

export type ConfigurablePermissionKey =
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
  | 'viewAllTechnicalIssues'
  | 'manageTechnicalIssues';

export type ConfigurableSystemRole = 'employee' | 'supervisor' | 'hr' | 'executive';

export type RolePermissionsMatrix = Partial<
  Record<ConfigurableSystemRole, Partial<Record<ConfigurablePermissionKey, boolean>>>
>;

export interface RolePermissionsConfigDoc {
  roles: RolePermissionsMatrix;
  updatedAt: number;
  updatedBy: string;
}

export interface UserPermissionDoc {
  email: string; // docId = email ตัวพิมพ์เล็ก
  approveAdvance?: boolean;
  overrides?: Partial<Record<ConfigurablePermissionKey, boolean>>;
  updatedAt: number;
  updatedBy: string;
}


