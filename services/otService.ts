import { supabase } from './supabaseClient';
import { OTRequest, OTStatus, OTRequestHistory, User, Role } from '../types';

type OtRequestRow = {
  end_date?: string;
  requested_minutes?: number;
  unpaid_break_minutes?: number;
  evidence_mode?: string;
  business_unit_id?: string;
  hours?: number;
  id: string;
  employee_id: string;
  employee_name: string;
  position?: string | null;
  date: string;
  start_time: string;
  end_time: string;
  reason: string;
  status: OTStatus;
  submitted_at?: string;
  approved_hours?: number | null;
  manager_note?: string | null;
  history_log?: any;
  attachment_url?: string | null;
  ot_type?: string;
  paid_ot_type?: string;
  created_at?: string;
  updated_at?: string;
  is_converted?: boolean;
  converted_at?: string;
  approval_route?: 'MANAGER_ONLY' | 'BOD_REQUIRED' | null;
  approval_reason?: string | null;
  approval_context?: Record<string, unknown> | null;
};

const mapRow = (row: OtRequestRow): OTRequest => ({
  endDate:row.end_date,requestedMinutes:row.requested_minutes,unpaidBreakMinutes:row.unpaid_break_minutes,evidenceMode:row.evidence_mode,
  id: row.id,
  businessUnitId: row.business_unit_id,
  requestedHours: row.hours == null ? undefined : Number(row.hours),
  employeeId: row.employee_id,
  employeeName: row.employee_name,
  employeePosition: row.position || undefined,
  date: row.date ? new Date(row.date) : new Date(),
  startTime: row.start_time || '',
  endTime: row.end_time || '',
  reason: row.reason,
  status: row.status as OTStatus,
  submittedAt: row.submitted_at ? new Date(row.submitted_at) : undefined,
  approvedHours: row.approved_hours ?? undefined,
  managerNote: row.manager_note ?? undefined,
  historyLog: (row.history_log as OTRequestHistory[]) || [],
  attachmentUrl: row.attachment_url ?? undefined,
  otType: (row.ot_type as 'Paid' | 'Offset') || 'Paid',
  paidOtType: (row.paid_ot_type as 'Regular Overtime' | 'Legal Holiday' | 'Special Holiday' | 'Rest Day') || undefined,
  isConverted: row.is_converted ?? false,
  convertedAt: row.converted_at ? new Date(row.converted_at) : undefined,
  approvalRoute: row.approval_route || undefined,
  approvalReason: row.approval_reason || undefined,
  approvalContext: row.approval_context || undefined,
});

export const fetchOtRequests = async (): Promise<OTRequest[]> => {
  const rows: OtRequestRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.rpc('list_visible_ot_requests',{p_offset:offset,p_limit:500});
    if (error) throw new Error(error.message || 'Failed to load OT requests');
    rows.push(...(data || []) as OtRequestRow[]);
    if (!data || data.length < 500) break;
  }
  return rows.map(mapRow);
};

export const fetchOtRequestById = async (id: string): Promise<OTRequest | null> => {
  const { data, error } = await supabase
    .from('ot_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) throw new Error(error.message || 'Failed to load the overtime request');
  if (!data) return null;
  return mapRow(data as OtRequestRow);
};

export const saveOtRequest = async (
  request: Partial<OTRequest>,
  status: OTStatus,
  user: User,
  managerIsBOD: boolean = false,
  filingId?: string
): Promise<OTRequest> => {
  let finalStatus = status;
  if (status === OTStatus.Submitted && managerIsBOD) {
    finalStatus = OTStatus.Submitted; // The direct manager reviews first, including a BOD manager.
  }

  const payload: Partial<OtRequestRow> = {
    employee_id: request.employeeId || user.id,
    employee_name: request.employeeName || user.name,
    date: request.date ? new Date(request.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    start_time: request.startTime || null,
    end_date:request.endDate||null,requested_minutes:request.requestedMinutes??null,unpaid_break_minutes:request.unpaidBreakMinutes??0,evidence_mode:'manual',
    end_time: request.endTime || null,
    reason: request.reason || '',
    status: finalStatus,
    submitted_at: status === OTStatus.Submitted ? new Date().toISOString() : request.submittedAt?.toISOString(),
    approved_hours: request.approvedHours ?? null,
    manager_note: request.managerNote || null,
    history_log: request.historyLog || [],
    attachment_url: request.attachmentUrl || null,
    ot_type: request.otType || 'Paid',
    paid_ot_type: (request.otType || 'Paid') === 'Offset' ? null : (request.paidOtType || 'Regular Overtime'),
  };

  const query = request.id
    ? supabase.from('ot_requests').update(payload).eq('id', request.id).select().single()
    : supabase.from('ot_requests').insert(filingId ? { ...payload, id: filingId } : payload).select().single();

  const { data, error } = await query;
  if (error?.code === '23505' && error.message.includes('ot_requests_pkey') && filingId) {
    throw new Error(`This filing was already saved as OT-${filingId.slice(0, 8).toUpperCase()}. Close the form and open My Requests to view it.`);
  }
  if (error) throw new Error(error.message || 'Failed to save OT request');
  return mapRow(data as OtRequestRow);
};

export const approveRejectOtRequest = async (
  requestId: string,
  newStatus: OTStatus.Approved | OTStatus.Rejected,
  details: { approvedHours?: number; managerNote?: string }
): Promise<OTRequest> => {
  const updates: Partial<OtRequestRow> = {
    status: newStatus,
    approved_hours: details.approvedHours ?? null,
    manager_note: details.managerNote || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('ot_requests')
    .update(updates)
    .eq('id', requestId)
    .select()
    .single();

  if (error) throw new Error(error.message || 'Failed to update OT request');

  return mapRow(data as OtRequestRow);
};

export const deleteOtRequest = async (requestId: string): Promise<void> => {
  const { error } = await supabase.from('ot_requests').delete().eq('id', requestId);
  if (error) throw new Error(error.message || 'Failed to delete OT request');
};

export const withdrawOtRequest = async (
  requestToUpdate: OTRequest,
  user: User
): Promise<OTRequest> => {
  const newHistoryEntry: OTRequestHistory = {
    userId: user.id,
    userName: user.name,
    timestamp: new Date(),
    action: 'Withdrawn',
    details: 'Request withdrawn by employee.'
  };

  const payload: Partial<OtRequestRow> = {
    status: OTStatus.Draft,
    history_log: [...(requestToUpdate.historyLog || []), newHistoryEntry],
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('ot_requests')
    .update(payload)
    .eq('id', requestToUpdate.id)
    .select()
    .single();

  if (error) throw new Error(error.message || 'Failed to withdraw OT request');
  return mapRow(data as OtRequestRow);
};

/** Reporting Manager approves a rank-and-file employee's OT request, advancing it to PendingBOD */
export const managerApproveOtRequest = async (
  requestId: string,
  details: { approvedHours?: number; managerNote?: string }
): Promise<OTRequest> => {
  const updates: Partial<OtRequestRow> = {
    status: OTStatus.PendingBOD,
    approved_hours: details.approvedHours ?? null,
    manager_note: details.managerNote || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('ot_requests')
    .update(updates)
    .eq('id', requestId)
    .select()
    .single();

  if (error) throw new Error(error.message || 'Failed to approve OT request (Reporting Manager)');
  return mapRow(data as OtRequestRow);
};



/** BOD gives final approval to a manager's OT request */
export const bodApproveOtRequest = async (
  requestId: string,
  details: { approvedHours?: number; managerNote?: string }
): Promise<OTRequest> => {
  const updates: Partial<OtRequestRow> = {
    status: OTStatus.Approved,
    approved_hours: details.approvedHours ?? null,
    manager_note: details.managerNote || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('ot_requests')
    .update(updates)
    .eq('id', requestId)
    .select()
    .single();

  if (error) throw new Error(error.message || 'Failed to approve OT request (BOD)');

  return mapRow(data as OtRequestRow);
};

export const verifyAndConvertOT = async (requestId: string, userId: string): Promise<OTRequest> => {
  const { data: request, error: fetchError } = await supabase
    .from('ot_requests')
    .select('*')
    .eq('id', requestId)
    .single();

  if (fetchError || !request) throw new Error(fetchError?.message || 'Request not found');
  if (request.ot_type !== 'Offset') throw new Error('Only Offset OT can be converted');
  if (request.status !== OTStatus.Approved) throw new Error('OT must be Approved before conversion');
  if (request.is_converted) throw new Error('OT has already been converted');
  if (!request.approved_hours) throw new Error('OT requires approved hours to convert');

  const { data: userRecord } = await supabase.from('hris_users').select('leave_quota_offset').eq('id', request.employee_id).single();
  if (userRecord) {
    const currentOffset = Number(userRecord.leave_quota_offset) || 0;
    const earnedDays = request.approved_hours / 8;
    await supabase.from('hris_users').update({ leave_quota_offset: currentOffset + earnedDays }).eq('id', request.employee_id);
  }

  const historyLog: OTRequestHistory[] = [
    ...(request.history_log || []),
    {
      userId,
      userName: 'HR/Timekeeping',
      timestamp: new Date(),
      action: 'CONVERTED',
      details: 'Converted approved Offset OT hours to Offset Leave balance'
    }
  ];

  const { data, error } = await supabase
    .from('ot_requests')
    .update({ 
      is_converted: true, 
      converted_at: new Date().toISOString(),
      history_log: historyLog 
    })
    .eq('id', requestId)
    .select()
    .single();

  if (error) throw new Error(error.message || 'Failed to convert OT');
  return mapRow(data as OtRequestRow);
};
