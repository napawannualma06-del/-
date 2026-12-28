import { AdvanceRequest, LeaveRequest, OvertimeRequest } from '../../types';

export type MeTabKey = 'overview' | 'requests' | 'payslips' | 'personal';

export const ME_VALID_TABS: readonly MeTabKey[] = [
  'overview',
  'requests',
  'payslips',
  'personal',
];

export type SecretFieldKey =
  | 'ssoNumber'
  | 'accountNumber'
  | 'phone'
  | 'address'
  | 'currentAddress'
  | 'emergency'
  | 'taxDeduction';

export type UnifiedRequestCategory = 'leave' | 'ot' | 'advance';

export type UnifiedRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface UnifiedRequestItem {
  id: string;
  category: UnifiedRequestCategory;
  title: string;
  subtitle?: string;
  dateLabel: string;
  quantityLabel: string;
  status: UnifiedRequestStatus;
  reason: string;
  rejectReason?: string | null;
  sortTimestamp: number;
  rawLeave?: LeaveRequest;
  rawOt?: OvertimeRequest;
  rawAdvance?: AdvanceRequest;
}

export interface RequestSourceState<T> {
  items: T[];
  loading: boolean;
  error: string | null;
}

export interface MyRequestsBundle {
  leave: RequestSourceState<LeaveRequest>;
  ot: RequestSourceState<OvertimeRequest>;
  advance: RequestSourceState<AdvanceRequest>;
}
