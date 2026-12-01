import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  collection, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  doc, 
  onSnapshot, 
  query, 
  orderBy,
  where,
  limit 
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useStore } from '../store/useStore';
import { usePermissions } from '../lib/permissions';
import { OvertimeRequest, OvertimeStatus, OvertimeType, ShiftTemplate, EmployeeShiftPref } from '../types';
import { AnimalAvatar } from './AnimalAvatar';
import { recordSystemAction } from '../lib/activityService';
import { 
  Clock, 
  Calendar, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  Search, 
  X, 
  Send, 
  Trash2, 
  Filter, 
  Plus, 
  Check, 
  Download,
  CalendarCheck,
  Building2,
  FileSpreadsheet,
  User,
  MessageSquare,
  ShieldCheck,
  TrendingUp,
  FileText
} from 'lucide-react';
import { format } from 'date-fns';
import { th } from 'date-fns/locale';
import { clsx } from 'clsx';
import { 
  getOTCycleFromDate, 
  getAvailableOTCycles, 
  calculateHoursBetween, 
  exportOTToExcelCsv, 
  OTCycleInfo,
  OT_TYPE_CONFIG,
  getOTTypeInfo,
  determineSuggestedOTType
} from '../lib/otUtils';
import {
  fetchCycleSchedule,
  fetchShiftPrefs,
  fetchShiftTemplates
} from '../lib/shiftScheduleService';

interface OvertimeModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultTab?: 'my' | 'admin' | 'new';
}

const STATUS_CONFIG: Record<
  OvertimeStatus, 
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  pending: {
    label: 'รออนุมัติ',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    icon: Clock,
  },
  approved: {
    label: 'อนุมัติแล้ว',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    icon: CheckCircle2,
  },
  rejected: {
    label: 'ไม่อนุมัติ',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
    icon: XCircle,
  },
};

export function OvertimeModal({ 
  isOpen, 
  onClose, 
  defaultTab = 'my' 
}: OvertimeModalProps) {
  const { user } = useStore();
  const { viewOTAdmin: isAdmin, approveOT: canApproveOT } = usePermissions();

  const availableCycles = useMemo(() => getAvailableOTCycles(), []);
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>(() => {
    // เลือกตัดรอบปัจจุบัน
    const nowStr = format(new Date(), 'yyyy-MM-dd');
    return getOTCycleFromDate(nowStr).cycleKey;
  });

  const selectedCycleInfo = useMemo(() => {
    return availableCycles.find(c => c.cycleKey === selectedCycleKey) || availableCycles[1] || availableCycles[0];
  }, [availableCycles, selectedCycleKey]);

  // Tab State: 'my' (OT ของฉัน) | 'admin' (แอดมินจัดการ) | 'new' (แบบฟอร์มขอ OT)
  const [activeTab, setActiveTab] = useState<'my' | 'admin' | 'new'>(() => {
    if (defaultTab === 'admin' && isAdmin) return 'admin';
    return defaultTab === 'admin' ? 'my' : defaultTab;
  });

  // Strict Tab Guard: Non-admin can never enter or stay in 'admin' tab
  useEffect(() => {
    if (!isAdmin && activeTab === 'admin') {
      setActiveTab('my');
    }
  }, [isAdmin, activeTab]);

  const [requests, setRequests] = useState<OvertimeRequest[]>([]);
  const [loading, setLoading] = useState(true);

  // Form State
  const [date, setDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('21:00');
  const [manualHours, setManualHours] = useState<string>('');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  // Auto-calculated hours from start and end time
  const autoHours = useMemo(() => {
    return calculateHoursBetween(startTime, endTime);
  }, [startTime, endTime]);

  const effectiveHours = manualHours !== '' ? parseFloat(manualHours) || 0 : autoHours;

  // Allowed date range: not more than 7 days back or 7 days in the future from today
  const { minDateStr, maxDateStr, minDateLabel, maxDateLabel } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const minD = new Date(today);
    minD.setDate(minD.getDate() - 7);

    const maxD = new Date(today);
    maxD.setDate(maxD.getDate() + 7);

    return {
      minDateStr: format(minD, 'yyyy-MM-dd'),
      maxDateStr: format(maxD, 'yyyy-MM-dd'),
      minDateLabel: format(minD, 'd MMM yyyy', { locale: th }),
      maxDateLabel: format(maxD, 'd MMM yyyy', { locale: th }),
    };
  }, []);

  const dateError = useMemo(() => {
    if (!date) return 'กรุณาระบุวันที่ทำ OT ค่ะ';
    if (date < minDateStr) {
      return `ห้ามเลือกวันที่ย้อนหลังเกิน 7 วัน (เลือกได้ตั้งแต่วันที่ ${minDateLabel} ถึง ${maxDateLabel})`;
    }
    if (date > maxDateStr) {
      return `ห้ามเลือกวันที่ล่วงหน้าเกิน 7 วัน (เลือกได้ตั้งแต่วันที่ ${minDateLabel} ถึง ${maxDateLabel})`;
    }
    return null;
  }, [date, minDateStr, maxDateStr, minDateLabel, maxDateLabel]);

  // OT Type (3 Colors: holiday_in_hours=แดง, holiday_after_hours=เขียว, workday=ฟ้า)
  const [otType, setOtType] = useState<OvertimeType | null>(null);
  const [otTypeSuggested, setOtTypeSuggested] = useState<OvertimeType | null>(null);
  const prevSuggestedRef = useRef<OvertimeType | null>(null);
  const [otSuggestionReason, setOtSuggestionReason] = useState<string | null>(null);
  const [isSpanningAdvice, setIsSpanningAdvice] = useState<boolean>(false);
  const [isLoadingShiftData, setIsLoadingShiftData] = useState<boolean>(false);

  // Cached cycle shift data: cycleKey -> { templates, prefs, scheduleDays }
  const cycleDataCacheRef = useRef<Record<string, {
    templates: ShiftTemplate[];
    prefs: Record<string, EmployeeShiftPref>;
    scheduleDays: Record<string, Record<string, string>>;
  }>>({});

  // Auto-detect OT Type from employee shift schedule
  useEffect(() => {
    if (!user?.uid || !date || !startTime || !endTime) return;

    let isCancelled = false;
    const cycleKey = getOTCycleFromDate(date).cycleKey;

    async function evaluateShift() {
      try {
        let cached = cycleDataCacheRef.current[cycleKey];
        if (!cached) {
          setIsLoadingShiftData(true);
          const [loadedTemplates, loadedPrefs, loadedSchedule] = await Promise.all([
            fetchShiftTemplates(),
            fetchShiftPrefs(),
            fetchCycleSchedule(cycleKey),
          ]);
          cached = {
            templates: loadedTemplates,
            prefs: loadedPrefs,
            scheduleDays: loadedSchedule.days || {},
          };
          cycleDataCacheRef.current[cycleKey] = cached;
        }

        if (isCancelled) return;

        const result = determineSuggestedOTType({
          date,
          startTime,
          endTime,
          employeeId: user.uid,
          shiftPrefs: cached.prefs,
          scheduleDays: cached.scheduleDays,
          shiftTemplates: cached.templates,
        });

        if (isCancelled) return;

        const prevSuggested = prevSuggestedRef.current ?? otTypeSuggested;

        setOtTypeSuggested(result.suggestedType);
        setOtSuggestionReason(result.reason || null);
        setIsSpanningAdvice(!!result.isSpanning);

        // Auto-select type if suggested
        if (result.suggestedType) {
          setOtType(result.suggestedType);
        } else if (result.isSpanning) {
          setOtType(null);
        } else {
          // ถ้าประเภทที่เลือกอยู่ตอนนี้มาจากระบบ (ตรงกับ otTypeSuggested ครั้งก่อน) และผลใหม่ไม่ได้แนะนำ ให้ล้างการเลือก (setOtType(null)) เพื่อให้พนักงานเลือกเอง
          // แต่ถ้าพนักงานกดเลือกเองไว้แล้ว ไม่ต้องล้าง
          setOtType((prev) => (prev && prev === prevSuggested ? null : prev));
        }

        prevSuggestedRef.current = result.suggestedType;
      } catch (err) {
        console.error('Error evaluating shift schedule for OT:', err);
      } finally {
        if (!isCancelled) {
          setIsLoadingShiftData(false);
        }
      }
    }

    evaluateShift();

    return () => {
      isCancelled = true;
    };
  }, [date, startTime, endTime, user?.uid]);

  // Admin Change OT Type State
  const [editingOtTypeRequest, setEditingOtTypeRequest] = useState<OvertimeRequest | null>(null);
  const [selectedNewOtType, setSelectedNewOtType] = useState<OvertimeType>('workday');
  const [isSavingOtType, setIsSavingOtType] = useState(false);

  // Search & Filter
  const [statusFilter, setStatusFilter] = useState<'all' | OvertimeStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Admin Review State
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [adminComment, setAdminComment] = useState('');
  const [isReviewing, setIsReviewing] = useState(false);

  // Subscribe to overtime_requests collection (Strictly isolated by role)
  useEffect(() => {
    if (!isOpen) return;
    if (!isAdmin && !user?.uid) {
      setRequests([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const q = isAdmin
      ? query(collection(db, 'overtime_requests'), orderBy('createdAt', 'desc'), limit(100))
      : query(
          collection(db, 'overtime_requests'),
          where('employeeId', '==', user!.uid),
          orderBy('createdAt', 'desc'),
          limit(50)
        );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: OvertimeRequest[] = [];
        snapshot.forEach((docSnap) => {
          const req = { id: docSnap.id, ...(docSnap.data() as Omit<OvertimeRequest, 'id'>) };
          if (isAdmin) {
            list.push(req);
          } else {
            // Strictly guard: non-admin employee can ONLY access and see their own requests!
            const currentUid = (user?.uid || '').toLowerCase();
            const rUid = (req.employeeId || '').toLowerCase();
            if (currentUid && rUid === currentUid) {
              list.push(req);
            }
          }
        });
        list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setRequests(list);
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'overtime_requests');
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [isOpen, isAdmin, user?.uid]);

  // Submit Form: ขอทำ OT
  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dateError) {
      return;
    }

    if (!otType) {
      return;
    }

    if (!user) {
      alert('กรุณาเข้าสู่ระบบก่อนทำรายการค่ะ');
      return;
    }

    if (!date) {
      alert('กรุณาระบุวันที่ทำ OT ค่ะ');
      return;
    }

    if (effectiveHours <= 0) {
      alert('กรุณาระบุเวลาเริ่ม-สิ้นสุด หรือจำนวนชั่วโมงให้ถูกต้อง (มากกว่า 0 ชม.) ค่ะ');
      return;
    }

    if (!reason.trim()) {
      alert('กรุณาระบุเหตุผลการทำ OT ค่ะ');
      return;
    }

    setIsSubmitting(true);
    try {
      const cycleInfo = getOTCycleFromDate(date);
      const isChanged = Boolean(otTypeSuggested && otType !== otTypeSuggested);
      const newOT: any = {
        employeeId: user.uid,
        employeeName: user.name || 'พนักงาน',
        date,
        otType,
        otTypeSuggested: otTypeSuggested || null,
        otTypeChangedByEmployee: isChanged,
        startTime,
        endTime,
        hours: effectiveHours,
        reason: reason.trim(),
        status: 'pending',
        cyclePeriod: cycleInfo.cycleKey,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      if (user.username) {
        newOT.employeeUsername = user.username;
      }
      if (user.avatarEmoji) {
        newOT.employeeAvatarEmoji = user.avatarEmoji;
      }

      await addDoc(collection(db, 'overtime_requests'), newOT);
      if (user?.uid) {
        recordSystemAction(user.uid, 'submit_ot');
      }

      setSubmitSuccess(true);
      setReason('');
      setManualHours('');
      setOtType(null);
      setOtTypeSuggested(null);
      prevSuggestedRef.current = null;
      setOtSuggestionReason(null);
      setIsSpanningAdvice(false);
      setTimeout(() => {
        setSubmitSuccess(false);
        setActiveTab('my');
      }, 1500);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'overtime_requests');
      alert('เกิดข้อผิดพลาดในการบันทึกคำขอ: ' + (error instanceof Error ? error.message : 'กรุณาลองใหม่อีกครั้งค่ะ'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Admin Change OT Type Handler
  const handleSaveOtType = async (newType: OvertimeType) => {
    if (!editingOtTypeRequest || !canApproveOT || !user) return;
    setIsSavingOtType(true);
    try {
      const reqRef = doc(db, 'overtime_requests', editingOtTypeRequest.id);
      const updatePayload = {
        otType: newType,
        otTypeModifiedBy: user.name || 'แอดมิน',
        otTypeModifiedAt: Date.now(),
        previousOtType: editingOtTypeRequest.otType || null,
        updatedAt: Date.now(),
      };
      await updateDoc(reqRef, updatePayload);
      setRequests((prev) =>
        prev.map((r) => (r.id === editingOtTypeRequest.id ? { ...r, ...updatePayload } : r))
      );
      setEditingOtTypeRequest(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `overtime_requests/${editingOtTypeRequest.id}`);
      alert('เกิดข้อผิดพลาดในการบันทึกประเภท OT ค่ะ');
    } finally {
      setIsSavingOtType(false);
    }
  };

  // Admin Approve / Reject
  const handleReviewAction = async (requestId: string, status: 'approved' | 'rejected') => {
    if (!canApproveOT || !user) return;
    setIsReviewing(true);

    try {
      const reqRef = doc(db, 'overtime_requests', requestId);
      await updateDoc(reqRef, {
        status,
        approvedBy: user.name || 'แอดมิน',
        approvedById: user.uid,
        reviewedAt: Date.now(),
        adminComment: adminComment.trim() || null,
        updatedAt: Date.now(),
      });

      setReviewingId(null);
      setAdminComment('');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `overtime_requests/${requestId}`);
      alert('เกิดข้อผิดพลาดในการบันทึกผลการพิจารณาค่ะ');
    } finally {
      setIsReviewing(false);
    }
  };

  // Delete Request
  const handleDeleteRequest = async (requestId: string) => {
    if (!window.confirm('คุณต้องการลบคำขอ OT นี้ใช่หรือไม่?')) return;

    try {
      await deleteDoc(doc(db, 'overtime_requests', requestId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `overtime_requests/${requestId}`);
      alert('ไม่สามารถลบรายการได้ค่ะ');
    }
  };

  // Filter requests based on selected cycle and tabs
  const myRequests = useMemo(() => {
    if (!user) return [];
    const currentUid = (user.uid || '').toLowerCase();
    const currentUsername = (user.username || '').toLowerCase();
    const currentName = (user.name || '').toLowerCase();

    return requests.filter(r => {
      const rUid = (r.employeeId || '').toLowerCase();
      const rUsername = (r.employeeUsername || '').toLowerCase();
      const rName = (r.employeeName || '').toLowerCase();

      return (
        rUid === currentUid ||
        (currentUsername && rUsername === currentUsername) ||
        (currentName && rName === currentName)
      );
    });
  }, [requests, user]);

  // Auto switch / sync cycle when pending requests exist or on modal open
  useEffect(() => {
    if (!isOpen) return;
    const pending = requests.find(r => r.status === 'pending');
    if (pending) {
      const pCycle = pending.cyclePeriod || getOTCycleFromDate(pending.date).cycleKey;
      const currentCycleHasPending = requests.some(
        r => r.status === 'pending' && (r.cyclePeriod || getOTCycleFromDate(r.date).cycleKey) === selectedCycleKey
      );
      if (!currentCycleHasPending && pCycle) {
        setSelectedCycleKey(pCycle);
      }
    }
  }, [isOpen, requests, selectedCycleKey]);

  // All pending requests across all cycles (Strictly real-time for admin)
  const allPendingRequests = useMemo(() => {
    return requests.filter(r => r.status === 'pending');
  }, [requests]);

  const otherCyclePendingRequests = useMemo(() => {
    return allPendingRequests.filter(r => {
      const reqCycle = r.cyclePeriod || getOTCycleFromDate(r.date).cycleKey;
      return reqCycle !== selectedCycleKey;
    });
  }, [allPendingRequests, selectedCycleKey]);

  const cycleFilteredRequests = useMemo(() => {
    return requests.filter(r => {
      // จับคู่งวดตัดรอบ cyclePeriod หรือคำนวณจากวันที่ r.date
      const reqCycle = r.cyclePeriod || getOTCycleFromDate(r.date).cycleKey;
      return reqCycle === selectedCycleKey;
    });
  }, [requests, selectedCycleKey]);

  const cycleFilteredMyRequests = useMemo(() => {
    return myRequests.filter(r => {
      const reqCycle = r.cyclePeriod || getOTCycleFromDate(r.date).cycleKey;
      return reqCycle === selectedCycleKey;
    });
  }, [myRequests, selectedCycleKey]);

  // Total summary for current cycle (Admin & Employee)
  const cycleSummary = useMemo(() => {
    const list = isAdmin && activeTab === 'admin' ? cycleFilteredRequests : cycleFilteredMyRequests;
    const approvedList = list.filter(r => r.status === 'approved');
    const totalApprovedHours = approvedList
      .reduce((sum, r) => sum + (Number(r.hours) || 0), 0);

    let holidayInHours = 0;
    let holidayAfterHours = 0;
    let workdayHours = 0;
    let unspecifiedHours = 0;

    approvedList.forEach(r => {
      const h = Number(r.hours) || 0;
      if (r.otType === 'holiday_in_hours') {
        holidayInHours += h;
      } else if (r.otType === 'holiday_after_hours') {
        holidayAfterHours += h;
      } else if (r.otType === 'workday') {
        workdayHours += h;
      } else {
        unspecifiedHours += h;
      }
    });
    
    // For admin, pending requests should reflect ALL pending requests requiring approval across all cycles
    const pendingList = isAdmin && activeTab === 'admin' 
      ? allPendingRequests 
      : list.filter(r => r.status === 'pending');

    const totalPendingHours = pendingList
      .reduce((sum, r) => sum + (Number(r.hours) || 0), 0);
    const totalRequestsCount = list.length;
    const pendingCount = pendingList.length;

    return {
      totalApprovedHours: Math.round(totalApprovedHours * 100) / 100,
      holidayInHours: Math.round(holidayInHours * 100) / 100,
      holidayAfterHours: Math.round(holidayAfterHours * 100) / 100,
      workdayHours: Math.round(workdayHours * 100) / 100,
      unspecifiedHours: Math.round(unspecifiedHours * 100) / 100,
      totalPendingHours: Math.round(totalPendingHours * 100) / 100,
      totalRequestsCount,
      pendingCount,
    };
  }, [isAdmin, activeTab, cycleFilteredRequests, cycleFilteredMyRequests, allPendingRequests]);

  // Export to Excel CSV
  const handleExportExcel = () => {
    // กรองเฉพาะรายการที่อนุมัติแล้ว หรือทั้งหมดในรอบบิล
    const targetData = isAdmin && activeTab === 'admin' ? cycleFilteredRequests : cycleFilteredMyRequests;
    if (targetData.length === 0) {
      alert(`ไม่พบข้อมูล OT ใน ${selectedCycleInfo.cycleLabel} ค่ะ`);
      return;
    }
    const prefix = isAdmin && activeTab === 'admin' ? 'สรุปยอด_OT_บริษัท_Thaiplus' : `สรุปยอด_OT_${user?.name || 'พนักงาน'}`;
    exportOTToExcelCsv(targetData, selectedCycleInfo, prefix);
  };

  // Filtered list based on status & search
  const displayedRequests = useMemo(() => {
    // If admin is specifically filtering for pending, show ALL pending requests across all cycles so nothing is hidden!
    if (activeTab === 'admin' && isAdmin && statusFilter === 'pending') {
      return allPendingRequests.filter(r => {
        const q = searchQuery.toLowerCase().trim();
        return q === '' ||
          (r.employeeName && r.employeeName.toLowerCase().includes(q)) ||
          (r.employeeUsername && r.employeeUsername.toLowerCase().includes(q)) ||
          (r.reason && r.reason.toLowerCase().includes(q)) ||
          (r.date && r.date.includes(q));
      });
    }

    const baseList = activeTab === 'admin' && isAdmin ? cycleFilteredRequests : cycleFilteredMyRequests;
    return baseList.filter(r => {
      const matchStatus = statusFilter === 'all' || r.status === statusFilter;
      const q = searchQuery.toLowerCase().trim();
      const matchSearch = q === '' ||
        (r.employeeName && r.employeeName.toLowerCase().includes(q)) ||
        (r.employeeUsername && r.employeeUsername.toLowerCase().includes(q)) ||
        (r.reason && r.reason.toLowerCase().includes(q)) ||
        (r.date && r.date.includes(q));
      return matchStatus && matchSearch;
    });
  }, [activeTab, isAdmin, statusFilter, allPendingRequests, cycleFilteredRequests, cycleFilteredMyRequests, searchQuery]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white/15 flex items-center justify-center backdrop-blur-xs border border-white/20 shadow-xs">
              <Clock className="w-5 h-5 sm:w-6 sm:h-6 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-full bg-white/20 text-white border border-white/20">
                  Thaiplus OT
                </span>
                <span className="text-xs text-blue-100 hidden sm:inline">
                  ระบบบันทึกและอนุมัติทำงานล่วงเวลา (OT)
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-white flex items-center gap-1.5 mt-0.5">
                ระบบจัดการและขออนุมัติ OT
                <span className="text-xs font-normal text-blue-200">(ตัดรอบทุกวันที่ 25 ของเดือน)</span>
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 sm:p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab & Cycle Filter Bar */}
        <div className="px-4 sm:px-6 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          
          {/* Main Navigation Tabs */}
          <div className="flex items-center gap-1 bg-slate-200/70 dark:bg-slate-800 p-1 rounded-xl overflow-x-auto no-scrollbar max-w-full shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('my')}
              className={clsx(
                "px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap",
                activeTab === 'my'
                  ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <User className="w-3.5 h-3.5" />
              <span>OT ของฉัน</span>
              {myRequests.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                  {myRequests.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('new')}
              className={clsx(
                "px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap",
                activeTab === 'new'
                  ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>กรอกฟอร์มขอ OT</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={clsx(
                  "px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer relative whitespace-nowrap",
                  activeTab === 'admin'
                    ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                )}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-amber-500" />
                <span>แอดมินตรวจอนุมัติ</span>
                {requests.filter(r => r.status === 'pending').length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-white shadow-2xs animate-pulse">
                    {requests.filter(r => r.status === 'pending').length}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Right Controls: รอบบิลตัดยอด & ปุ่มดาวน์โหลด Excel (แสดงเฉพาะแท็บ OT ของฉัน และ แอดมินตรวจอนุมัติ) */}
          {activeTab !== 'new' && (
            <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
              {/* Cycle Selector */}
              <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1 rounded-xl shadow-2xs min-w-0 flex-1 sm:flex-none">
                <CalendarCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="flex flex-col min-w-0">
                  <span className="text-[9px] font-semibold text-slate-400 leading-none truncate">รอบตัดยอด (26 - 25)</span>
                  <select
                    value={selectedCycleKey}
                    onChange={(e) => setSelectedCycleKey(e.target.value)}
                    className="bg-transparent text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden cursor-pointer max-w-[170px] sm:max-w-none truncate"
                  >
                    {availableCycles.map(c => (
                      <option key={c.cycleKey} value={c.cycleKey}>
                        {c.cycleLabel} ({c.periodLabel})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Export Excel Button */}
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-xs active:scale-95 whitespace-nowrap shrink-0"
                title="ส่งออกสรุปยอด OT ตามรอบบิลเป็นไฟล์ Excel CSV"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ดาวน์โหลด Excel</span>
                <span className="inline sm:hidden">Excel</span>
              </button>
            </div>
          )}
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1">

          {/* TAB 1: NEW REQUEST FORM (กรอกฟอร์มขอ OT) */}
          {activeTab === 'new' && (
            <div className="max-w-xl mx-auto py-2">
              <div className="bg-slate-50 dark:bg-slate-800/60 p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs">
                <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-200 dark:border-slate-700">
                  <div className="w-8 h-8 rounded-lg bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      แบบฟอร์มบันทึกขอทำงานล่วงเวลา (OT)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      ตัดรอบคำนวณทุกวันที่ 25 (นับ 26 เดือนก่อนหน้า ถึง 25 เดือนปัจจุบัน)
                    </p>
                  </div>
                </div>

                {submitSuccess ? (
                  <div className="p-6 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-center animate-in fade-in">
                    <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto mb-2" />
                    <h4 className="text-base font-bold text-emerald-900 dark:text-emerald-200">
                      ส่งคำขอทำ OT เรียบร้อยแล้วค่ะ!
                    </h4>
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1">
                      ระบบได้ส่งข้อมูลให้แอดมินพิจารณาอนุมัติเรียบร้อยแล้ว กำลังนำท่านไปยังหน้ารายการ...
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitRequest} className="space-y-4">
                    {/* ข้อมูลผู้ยื่น */}
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <AnimalAvatar 
                          avatarEmoji={user?.avatarEmoji}
                          identifier={user?.username || user?.uid || 'user'}
                          name={user?.name || 'พนักงาน'}
                          size="sm"
                        />
                        <div>
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                            {user?.name}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            @{user?.username || 'member'} • ผู้ขอทำ OT
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 rounded-full border border-indigo-200 dark:border-indigo-900">
                        {user?.role === 'admin' ? 'แอดมิน' : 'พนักงาน'}
                      </span>
                    </div>

                    {/* วันที่ทำ OT */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          วันที่ทำงานล่วงเวลา (OT) <span className="text-rose-500">*</span>
                        </label>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDate(format(new Date(), 'yyyy-MM-dd'))}
                            className="text-[10px] px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-bold border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition cursor-pointer"
                          >
                            วันนี้ ({format(new Date(), 'd MMM', { locale: th })})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const y = new Date();
                              y.setDate(y.getDate() - 1);
                              setDate(format(y, 'yyyy-MM-dd'));
                            }}
                            className="text-[10px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium hover:bg-slate-200 transition cursor-pointer"
                          >
                            เมื่อวาน
                          </button>
                        </div>
                      </div>
                      <div className="relative">
                        <input
                          type="date"
                          min={minDateStr}
                          max={maxDateStr}
                          value={date}
                          onChange={(e) => setDate(e.target.value)}
                          className={clsx(
                            "w-full px-3 py-2 bg-white dark:bg-slate-900 border rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2",
                            dateError
                              ? "border-rose-400 dark:border-rose-600 focus:ring-rose-500"
                              : "border-slate-300 dark:border-slate-700 focus:ring-indigo-500"
                          )}
                          required
                        />
                      </div>
                      {dateError ? (
                        <div className="mt-1.5 p-2 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-1.5 animate-in fade-in">
                          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                          <span className="font-semibold">{dateError}</span>
                        </div>
                      ) : date ? (
                        <div className="text-[10px] text-indigo-600 dark:text-indigo-400 mt-1 flex items-center gap-1 font-medium">
                          <CalendarCheck className="w-3 h-3 shrink-0" />
                          <span>จะถูกนับรวมใน: <strong>{getOTCycleFromDate(date).cycleLabel}</strong> ({getOTCycleFromDate(date).periodLabel})</span>
                        </div>
                      ) : null}
                    </div>

                    {/* ประเภท OT (3 สี: แดง เขียว ฟ้า) */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          ประเภท OT <span className="text-rose-500">* (บังคับเลือก)</span>
                        </label>
                        {otType && (
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                            เลือก: <strong className={OT_TYPE_CONFIG[otType].textClass}>{OT_TYPE_CONFIG[otType].label}</strong>
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {/* 1. holiday_in_hours = สีแดง */}
                        <button
                          type="button"
                          onClick={() => setOtType('holiday_in_hours')}
                          className={clsx(
                            "p-2.5 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between",
                            otType === 'holiday_in_hours'
                              ? OT_TYPE_CONFIG.holiday_in_hours.buttonSelectedClass
                              : OT_TYPE_CONFIG.holiday_in_hours.buttonBorderClass
                          )}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs">
                            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                            <span className="text-rose-700 dark:text-rose-300">OT วันหยุด ในเวลางาน</span>
                          </div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-tight">
                            {OT_TYPE_CONFIG.holiday_in_hours.description}
                          </p>
                        </button>

                        {/* 2. holiday_after_hours = สีเขียว */}
                        <button
                          type="button"
                          onClick={() => setOtType('holiday_after_hours')}
                          className={clsx(
                            "p-2.5 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between",
                            otType === 'holiday_after_hours'
                              ? OT_TYPE_CONFIG.holiday_after_hours.buttonSelectedClass
                              : OT_TYPE_CONFIG.holiday_after_hours.buttonBorderClass
                          )}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs">
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                            <span className="text-emerald-700 dark:text-emerald-300">OT วันหยุด หลังเวลางาน</span>
                          </div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-tight">
                            {OT_TYPE_CONFIG.holiday_after_hours.description}
                          </p>
                        </button>

                        {/* 3. workday = สีฟ้า */}
                        <button
                          type="button"
                          onClick={() => setOtType('workday')}
                          className={clsx(
                            "p-2.5 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between",
                            otType === 'workday'
                              ? OT_TYPE_CONFIG.workday.buttonSelectedClass
                              : OT_TYPE_CONFIG.workday.buttonBorderClass
                          )}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs">
                            <span className="w-2.5 h-2.5 rounded-full bg-sky-500 shrink-0" />
                            <span className="text-sky-700 dark:text-sky-300">OT วันทำงานปกติ</span>
                          </div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-tight">
                            {OT_TYPE_CONFIG.workday.description}
                          </p>
                        </button>
                      </div>

                      {/* ข้อมูลแนะนำประเภท OT จากตารางกะ */}
                      {isLoadingShiftData ? (
                        <div className="mt-2 p-2 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-[11px] text-slate-500 flex items-center gap-1.5 animate-pulse">
                          <Clock className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                          <span>กำลังตรวจสอบตารางกะงานเพื่อแนะนำประเภท OT...</span>
                        </div>
                      ) : isSpanningAdvice && otSuggestionReason ? (
                        <div className="mt-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 animate-in fade-in flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <span className="font-bold text-[11px] block text-amber-900 dark:text-amber-100">
                              ตรวจพบ OT คร่อมทั้งในและนอกเวลากะ:
                            </span>
                            <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5 leading-relaxed">
                              {otSuggestionReason}
                            </p>
                          </div>
                        </div>
                      ) : otSuggestionReason ? (
                        <div className="mt-2 p-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 text-xs text-indigo-950 dark:text-indigo-200 animate-in fade-in flex items-start gap-2">
                          <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-[11px] font-medium leading-relaxed">
                              {otSuggestionReason}
                            </p>
                            {otType && otTypeSuggested && otType !== otTypeSuggested && (
                              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 block mt-0.5">
                                (คุณเลือกเปลี่ยนเป็น: {OT_TYPE_CONFIG[otType].label})
                              </span>
                            )}
                          </div>
                        </div>
                      ) : null}

                      {!otType && (
                        <div className="mt-1.5 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-1.5 animate-in fade-in">
                          <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <span className="font-semibold">กรุณาเลือกประเภท OT (สีแดง / เขียว / ฟ้า) ด้านบนก่อนกดส่งคำขอค่ะ</span>
                        </div>
                      )}
                    </div>

                    {/* เวลาเริ่ม - เวลาสิ้นสุด */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          เวลาเริ่มต้น <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="time"
                          value={startTime}
                          onChange={(e) => setStartTime(e.target.value)}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          เวลาสิ้นสุด <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="time"
                          value={endTime}
                          onChange={(e) => setEndTime(e.target.value)}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                          required
                        />
                      </div>
                    </div>

                    {/* จำนวนชั่วโมง (คำนวณให้อัตโนมัติ + แก้ไขได้) */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          จำนวนชั่วโมง OT รวม <span className="text-rose-500">*</span>
                        </label>
                        <span className="text-[10px] text-slate-400">
                          (คำนวณอัตโนมัติ {autoHours} ชม. หรือแก้ไขตัวเลขได้)
                        </span>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          step="any"
                          min="0.1"
                          max="24"
                          placeholder={`${autoHours}`}
                          value={manualHours}
                          onChange={(e) => setManualHours(e.target.value)}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold text-indigo-600 dark:text-indigo-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                        />
                        <span className="absolute right-3 top-2 text-xs font-medium text-slate-400">
                          ชั่วโมง
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>ยอดชั่วโมงที่จะบันทึก: <strong className="text-slate-900 dark:text-white font-bold">{effectiveHours} ชั่วโมง</strong></span>
                        {manualHours !== '' && (
                          <button
                            type="button"
                            onClick={() => setManualHours('')}
                            className="text-indigo-600 dark:text-indigo-400 underline text-[10px] cursor-pointer"
                          >
                            รีเซ็ตใช้ยอดอัตโนมัติ ({autoHours} ชม.)
                          </button>
                        )}
                      </div>
                    </div>

                    {/* เหตุผลการทำ OT */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        เหตุผลการทำ OT / รายละเอียดงานที่ทำ <span className="text-rose-500">*</span>
                      </label>
                      <textarea
                        rows={3}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="ระบุเหตุผล เช่น เคลียร์คิวเคสคงค้างช่วงเย็น, ดูแลลูกค้ารีไฟแนนซ์รอบดึก, สรุปยอดสัญญา..."
                        className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                        required
                      />
                    </div>

                    {/* Submit Button */}
                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={isSubmitting || !!dateError || !otType || effectiveHours <= 0 || !reason.trim()}
                        className={clsx(
                          "w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white transition flex items-center justify-center gap-2 shadow-md active:scale-98",
                          isSubmitting || !!dateError || !otType || effectiveHours <= 0 || !reason.trim()
                            ? "bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed shadow-none"
                            : "bg-indigo-600 hover:bg-indigo-700 shadow-indigo-500/20 cursor-pointer"
                        )}
                      >
                        {isSubmitting ? (
                          <>กำลังบันทึกข้อมูล...</>
                        ) : dateError ? (
                          <>
                            <AlertCircle className="w-4 h-4" />
                            วันที่ไม่อยู่ในช่วงที่อนุญาต (เลือกได้ ±7 วัน)
                          </>
                        ) : !otType ? (
                          <>
                            <AlertCircle className="w-4 h-4" />
                            กรุณาเลือกประเภท OT (สีแดง / เขียว / ฟ้า) ด้านบน
                          </>
                        ) : (
                          <>
                            <Send className="w-4 h-4" />
                            ส่งคำขอทำ OT ({effectiveHours} ชม.)
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* TAB 2 & 3: LIST VIEW (OT ของฉัน & แอดมินตรวจอนุมัติ) */}
          {(activeTab === 'my' || activeTab === 'admin') && (
            <div className="space-y-4">
              
              {/* Summary Stats Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-gradient-to-br from-indigo-500/10 to-indigo-500/5 border border-indigo-200 dark:border-indigo-900/60">
                  <div className="flex items-center justify-between text-indigo-700 dark:text-indigo-400 text-xs font-bold">
                    <span>{activeTab === 'admin' ? 'OT อนุมัติรวมทั้งทีม' : 'OT ของฉันที่อนุมัติ'}</span>
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div className="mt-1 text-2xl font-black text-indigo-900 dark:text-white">
                    {cycleSummary.totalApprovedHours}
                    <span className="text-xs font-normal text-slate-400 ml-1">ชม.</span>
                  </div>
                  <div className="mt-2 pt-2 border-t border-indigo-200/60 dark:border-indigo-900/40 flex flex-wrap gap-1 text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 font-bold" title="OT วันหยุด ในเวลางาน">
                      แดง {cycleSummary.holidayInHours}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 font-bold" title="OT วันหยุด หลังเวลางาน">
                      เขียว {cycleSummary.holidayAfterHours}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 font-bold" title="OT วันทำงานปกติ">
                      ฟ้า {cycleSummary.workdayHours}
                    </span>
                    {cycleSummary.unspecifiedHours > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 font-bold" title="ไม่ระบุ">
                        เทา {cycleSummary.unspecifiedHours}
                      </span>
                    )}
                  </div>
                </div>

                <div 
                  onClick={() => setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending')}
                  className={clsx(
                    "p-3.5 rounded-xl border transition cursor-pointer active:scale-98 select-none",
                    statusFilter === 'pending'
                      ? "bg-amber-100/80 dark:bg-amber-950/80 border-amber-400 dark:border-amber-600 ring-2 ring-amber-400/30"
                      : "bg-gradient-to-br from-amber-500/10 to-amber-500/5 border-amber-200 dark:border-amber-900/60 hover:border-amber-300"
                  )}
                  title="คลิกเพื่อกรองเฉพาะรายการรออนุมัติทั้งหมด"
                >
                  <div className="flex items-center justify-between text-amber-700 dark:text-amber-400 text-xs font-bold">
                    <span>รออนุมัติ</span>
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="mt-1 text-2xl font-black text-amber-900 dark:text-amber-200">
                    {cycleSummary.totalPendingHours}
                    <span className="text-xs font-normal text-slate-400 ml-1">ชม.</span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400 mt-0.5">
                    <span>({cycleSummary.pendingCount} คำขอ)</span>
                    {otherCyclePendingRequests.length > 0 && isAdmin && activeTab === 'admin' && (
                      <span className="text-amber-600 dark:text-amber-400 font-bold">
                        (มีรอบอื่น)
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-slate-600 dark:text-slate-400 text-xs font-bold flex items-center justify-between">
                    <span>รอบบิลคำนวณ</span>
                    <CalendarCheck className="w-4 h-4 text-indigo-500" />
                  </div>
                  <div className="mt-1 text-xs font-extrabold text-slate-900 dark:text-white truncate">
                    {selectedCycleInfo.cycleLabel}
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                    {selectedCycleInfo.periodLabel}
                  </span>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col justify-between">
                  <div className="text-slate-600 dark:text-slate-400 text-xs font-bold flex items-center justify-between">
                    <span>ดาวน์โหลดไฟล์</span>
                    <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
                  </div>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="mt-1 w-full py-1.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer shadow-2xs"
                  >
                    <Download className="w-3 h-3" />
                    ส่งออก Excel (.csv)
                  </button>
                </div>
              </div>

              {/* Real-time Pending Review Section for Admin */}
              {activeTab === 'admin' && isAdmin && allPendingRequests.length > 0 && (
                <div className="p-4 rounded-2xl bg-gradient-to-br from-amber-500/15 via-amber-500/5 to-transparent border-2 border-amber-400/80 dark:border-amber-600 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="relative flex h-3 w-3">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500"></span>
                      </span>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        คำขอ OT รอตรวจอนุมัติ (เรียลไทม์)
                        <span className="px-2 py-0.5 rounded-full text-xs font-black bg-amber-500 text-white shadow-2xs">
                          {allPendingRequests.length} รายการ
                        </span>
                      </h3>
                    </div>
                    {otherCyclePendingRequests.length > 0 && (
                      <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-950/80 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-800">
                        ดึงคำขอรอตรวจมาแสดงให้ทันที แม้จะอยู่นอกรอบที่เลือก ({otherCyclePendingRequests.length} รายการ)
                      </span>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {allPendingRequests.map((req) => {
                      const reqCycleInfo = getOTCycleFromDate(req.date);
                      const isDiffCycle = reqCycleInfo.cycleKey !== selectedCycleKey;
                      const isReviewingThis = reviewingId === req.id;

                      return (
                        <div
                          key={req.id}
                          className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 shadow-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2.5">
                            <div className="flex items-start gap-3">
                              <AnimalAvatar
                                avatarEmoji={req.employeeAvatarEmoji}
                                identifier={req.employeeUsername || req.employeeId}
                                name={req.employeeName}
                                size="md"
                              />
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-sm text-slate-900 dark:text-white">
                                    {req.employeeName}
                                  </span>
                                  {req.employeeUsername && (
                                    <span className="text-[11px] text-slate-400">
                                      @{req.employeeUsername}
                                    </span>
                                  )}
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-700 flex items-center gap-1">
                                    <Clock className="w-3 h-3 text-amber-600" />
                                    รออนุมัติ
                                  </span>
                                  {isDiffCycle && (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedCycleKey(reqCycleInfo.cycleKey)}
                                      className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition cursor-pointer"
                                      title="คลิกเพื่อสลับไปยังรอบนี้"
                                    >
                                      รอบ {reqCycleInfo.cycleLabel.replace('รอบตัดยอด ', '')} ↗
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-slate-600 dark:text-slate-300">
                                  <span className="flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400">
                                    <Calendar className="w-3.5 h-3.5" />
                                    {req.date}
                                  </span>
                                  {(() => {
                                    const tInfo = getOTTypeInfo(req.otType);
                                    const suggestedInfo = req.otTypeSuggested ? getOTTypeInfo(req.otTypeSuggested) : null;
                                    return (
                                      <div className="inline-flex items-center gap-1.5 flex-wrap">
                                        <span className={clsx("px-2 py-0.5 rounded-md text-[10px] font-bold border inline-flex items-center gap-1", tInfo.badgeClass)}>
                                          <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", tInfo.dotClass)} />
                                          {tInfo.label}
                                        </span>
                                        {req.otTypeChangedByEmployee && (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                                            พนักงานเปลี่ยนจากที่ระบบแนะนำ (ระบบแนะนำ: {suggestedInfo ? suggestedInfo.label : 'ไม่ระบุ'})
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })()}
                                  <span className="flex items-center gap-1">
                                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                                    {req.startTime} - {req.endTime} น.
                                  </span>
                                  <span className="font-bold text-slate-900 dark:text-white px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                                    {req.hours} ชั่วโมง
                                  </span>
                                </div>

                                <div className="mt-2 text-xs text-slate-700 dark:text-slate-300 bg-amber-50/50 dark:bg-amber-950/20 p-2.5 rounded-lg border border-amber-200/80 dark:border-amber-900/60">
                                  <span className="font-semibold text-slate-500 dark:text-slate-400 block text-[10px]">
                                    เหตุผลที่ทำ OT:
                                  </span>
                                  <p className="mt-0.5 whitespace-pre-wrap">{req.reason}</p>
                                </div>
                              </div>
                            </div>

                            {canApproveOT && (
                              <div className="flex items-center gap-1.5 self-start">
                                {!isReviewingThis ? (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingOtTypeRequest(req);
                                        setSelectedNewOtType(req.otType || 'workday');
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-xs font-semibold border border-indigo-200 dark:border-indigo-800 transition flex items-center gap-1 cursor-pointer"
                                      title="เปลี่ยนประเภท OT"
                                    >
                                      เปลี่ยนประเภท
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleReviewAction(req.id, 'approved')}
                                      disabled={isReviewing}
                                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                                      title="อนุมัติคำขอ OT ทันที"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      อนุมัติ
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReviewingId(req.id);
                                        setAdminComment('');
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 text-xs font-bold border border-rose-300 dark:border-rose-800 transition flex items-center gap-1 cursor-pointer"
                                      title="ไม่อนุมัติ หรือระบุเหตุผล"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      ไม่อนุมัติ
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteRequest(req.id)}
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                                      title="ลบคำขอนี้"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                ) : null}
                              </div>
                            )}
                          </div>

                          {/* Review Comment Box for Rejection or Note */}
                          {isReviewingThis && (
                            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                ระบุเหตุผลหรือข้อความแจ้งพนักงาน (ไม่บังคับ):
                              </label>
                              <textarea
                                rows={2}
                                value={adminComment}
                                onChange={(e) => setAdminComment(e.target.value)}
                                placeholder="เช่น ไม่อนุมัติเนื่องจากเกินเวลาที่กำหนด, ยอดชั่วโมงไม่ตรง..."
                                className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReviewingId(null);
                                    setAdminComment('');
                                  }}
                                  className="px-3 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                                >
                                  ยกเลิก
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReviewAction(req.id, 'rejected')}
                                  disabled={isReviewing}
                                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs"
                                >
                                  ยืนยันไม่อนุมัติ
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Filter Chips & Search Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1 shrink-0">
                    สถานะ:
                  </span>
                  {[
                    { id: 'all', label: 'ทั้งหมด' },
                    { id: 'pending', label: 'รออนุมัติ' },
                    { id: 'approved', label: 'อนุมัติแล้ว' },
                    { id: 'rejected', label: 'ไม่อนุมัติ' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setStatusFilter(s.id as any)}
                      className={clsx(
                        "px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition cursor-pointer",
                        statusFilter === s.id
                          ? "bg-indigo-600 text-white font-bold shadow-2xs"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="ค้นหาชื่อพนักงาน, วันที่, เหตุผล..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 text-xs"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* Requests List */}
              {loading ? (
                <div className="py-12 text-center text-slate-400">
                  กำลังโหลดข้อมูลคำขอ OT...
                </div>
              ) : displayedRequests.length === 0 ? (
                <div className="py-12 text-center rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 space-y-2">
                  <Clock className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
                  <p className="text-sm font-semibold">
                    {activeTab === 'my' 
                      ? `ไม่พบประวัติการขอ OT ของคุณใน ${selectedCycleInfo.cycleLabel}` 
                      : `ไม่มีคำขอ OT ใน ${selectedCycleInfo.cycleLabel}`}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('new')}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition cursor-pointer"
                  >
                    + กรอกฟอร์มขอ OT ตอนนี้
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {displayedRequests.map((req) => {
                    const statusCfg = STATUS_CONFIG[req.status] || STATUS_CONFIG.pending;
                    const StatusIcon = statusCfg.icon;
                    const isMyOwn = user && req.employeeId === user.uid;
                    const isReviewingThis = reviewingId === req.id;

                    return (
                      <div
                        key={req.id}
                        className={clsx(
                          "p-4 rounded-xl border transition-all bg-white dark:bg-slate-900 shadow-2xs",
                          req.status === 'pending'
                            ? "border-amber-200 dark:border-amber-900/60"
                            : req.status === 'approved'
                            ? "border-emerald-200 dark:border-emerald-900/60"
                            : "border-slate-200 dark:border-slate-800"
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2.5">
                          {/* Left: Employee Info & OT details */}
                          <div className="flex items-start gap-3">
                            <AnimalAvatar
                              avatarEmoji={req.employeeAvatarEmoji}
                              identifier={req.employeeUsername || req.employeeId}
                              name={req.employeeName}
                              size="md"
                            />
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-slate-900 dark:text-white">
                                  {req.employeeName}
                                </span>
                                {req.employeeUsername && (
                                  <span className="text-[11px] text-slate-400">
                                    @{req.employeeUsername}
                                  </span>
                                )}
                                <span className={clsx(
                                  "px-2 py-0.5 rounded-full text-[10px] font-bold border flex items-center gap-1",
                                  statusCfg.badgeClass
                                )}>
                                  <StatusIcon className="w-3 h-3" />
                                  {statusCfg.label}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-slate-600 dark:text-slate-300">
                                <span className="flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400">
                                  <Calendar className="w-3.5 h-3.5" />
                                  {req.date}
                                </span>
                                {(() => {
                                  const tInfo = getOTTypeInfo(req.otType);
                                  const suggestedInfo = req.otTypeSuggested ? getOTTypeInfo(req.otTypeSuggested) : null;
                                  return (
                                    <div className="inline-flex items-center gap-1.5 flex-wrap">
                                      <span className={clsx("px-2 py-0.5 rounded-md text-[10px] font-bold border inline-flex items-center gap-1", tInfo.badgeClass)}>
                                        <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", tInfo.dotClass)} />
                                        {tInfo.label}
                                      </span>
                                      {req.otTypeChangedByEmployee && (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                                          พนักงานเปลี่ยนจากที่ระบบแนะนำ (ระบบแนะนำ: {suggestedInfo ? suggestedInfo.label : 'ไม่ระบุ'})
                                        </span>
                                      )}
                                    </div>
                                  );
                                })()}
                                <span className="flex items-center gap-1">
                                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                                  {req.startTime} - {req.endTime} น.
                                </span>
                                <span className="font-bold text-slate-900 dark:text-white px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                                  {req.hours} ชั่วโมง
                                </span>
                              </div>

                              {/* เหตุผล */}
                              <div className="mt-2 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800">
                                <span className="font-semibold text-slate-500 dark:text-slate-400 block text-[10px]">
                                  เหตุผลที่ทำ OT:
                                </span>
                                <p className="mt-0.5 whitespace-pre-wrap">{req.reason}</p>
                              </div>

                              {/* ข้อมูลการอนุมัติ / หมายเหตุแอดมิน (ถ้ามี) */}
                              {req.status !== 'pending' && (
                                <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                                  <span>พิจารณาโดย: <strong>{req.approvedBy || 'แอดมิน'}</strong></span>
                                  {req.reviewedAt && (
                                    <span>• {format(new Date(req.reviewedAt), 'd MMM yyyy HH:mm', { locale: th })}</span>
                                  )}
                                  {req.adminComment && (
                                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                                      (หมายเหตุ: {req.adminComment})
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Right: Actions */}
                          <div className="flex items-center gap-1.5 self-start">
                            {/* Admin Change OT Type Button */}
                            {canApproveOT && activeTab === 'admin' && !isReviewingThis && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingOtTypeRequest(req);
                                  setSelectedNewOtType(req.otType || 'workday');
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-xs font-semibold border border-indigo-200 dark:border-indigo-800 transition flex items-center gap-1 cursor-pointer"
                                title="เปลี่ยนประเภท OT"
                              >
                                เปลี่ยนประเภท
                              </button>
                            )}

                            {/* Admin Review Action Buttons */}
                            {canApproveOT && activeTab === 'admin' && req.status === 'pending' && !isReviewingThis && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleReviewAction(req.id, 'approved')}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                                  title="อนุมัติคำขอ OT นี้"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  อนุมัติ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReviewingId(req.id);
                                    setAdminComment('');
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 text-xs font-bold border border-rose-300 dark:border-rose-800 transition flex items-center gap-1 cursor-pointer"
                                  title="พิจารณาหรือไม่อนุมัติ"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  ไม่อนุมัติ / บันทึก
                                </button>
                              </div>
                            )}

                            {/* ลบคำขอ (ถ้าเป็นของตัวเองและยังรออนุมัติ หรือผู้มีสิทธิ์อนุมัติ OT) */}
                            {(canApproveOT || (isMyOwn && req.status === 'pending')) && (
                              <button
                                type="button"
                                onClick={() => handleDeleteRequest(req.id)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                                title="ลบคำขอ OT นี้"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Admin Detailed Review Box (เมื่อกดปุ่มไม่อนุมัติ / บันทึกหมายเหตุ) */}
                        {isReviewingThis && (
                          <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 animate-in fade-in">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                              หมายเหตุการพิจารณา (ตัวเลือก):
                            </label>
                            <input
                              type="text"
                              value={adminComment}
                              onChange={(e) => setAdminComment(e.target.value)}
                              placeholder="ระบุเหตุผลที่ไม่อนุมัติ หรือหมายเหตุถึงพนักงาน..."
                              className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100 mb-2 focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setReviewingId(null)}
                                className="px-3 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                ยกเลิก
                              </button>
                              <button
                                type="button"
                                disabled={isReviewing}
                                onClick={() => handleReviewAction(req.id, 'rejected')}
                                className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                              >
                                ยืนยันไม่อนุมัติ
                              </button>
                              <button
                                type="button"
                                disabled={isReviewing}
                                onClick={() => handleReviewAction(req.id, 'approved')}
                                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                              >
                                ยืนยันอนุมัติพร้อมบันทึก
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Bar */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-indigo-500" />
            <span>Thaiplus: ตัดรอบ OT ทุกวันที่ 25 ของเดือน (นับ 26 เดือนก่อนหน้า ถึง 25 เดือนปัจจุบัน)</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 text-xs font-semibold transition cursor-pointer"
          >
            ปิด
          </button>
        </div>

      </div>

      {/* Modal สำหรับแอดมินเปลี่ยนประเภท OT (3 สี) */}
      {editingOtTypeRequest && (
        <div className="fixed inset-0 z-[60] overflow-y-auto bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-5 overflow-hidden">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>เปลี่ยนประเภท OT</span>
                <span className="text-xs font-normal text-slate-400">({editingOtTypeRequest.employeeName})</span>
              </h4>
              <button
                type="button"
                onClick={() => setEditingOtTypeRequest(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                เลือกประเภท OT ใหม่สำหรับวันที่ <strong>{editingOtTypeRequest.date}</strong> ({editingOtTypeRequest.hours} ชม.):
              </p>
              
              {(['holiday_in_hours', 'holiday_after_hours', 'workday'] as OvertimeType[]).map((t) => {
                const cfg = OT_TYPE_CONFIG[t];
                const isSelected = selectedNewOtType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setSelectedNewOtType(t)}
                    className={clsx(
                      "w-full p-3 rounded-xl border text-left transition cursor-pointer flex items-start gap-2.5",
                      isSelected ? cfg.buttonSelectedClass : cfg.buttonBorderClass
                    )}
                  >
                    <span className={clsx("w-3 h-3 rounded-full mt-0.5 shrink-0", cfg.dotClass)} />
                    <div>
                      <span className="text-xs font-bold block">{cfg.label}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">{cfg.description}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingOtTypeRequest(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isSavingOtType}
                onClick={() => handleSaveOtType(selectedNewOtType)}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-50 transition"
              >
                {isSavingOtType ? 'กำลังบันทึก...' : 'บันทึกประเภทใหม่'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
