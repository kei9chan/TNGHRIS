import {businessUnitName} from '../utils/businessUnitName.ts';
import { supabase } from './supabaseClient';
import { IncidentReport, IRStatus, ChatMessage, User, PipelineStage, Role, IncidentEvidenceItem } from '../types';
import { formatEmployeeName } from './formatEmployeeName';

const isUuid = (value?: string | null) =>
  !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

type IncidentReportRow = {
  id: string;
  category: string;
  description: string;
  location?: string | null;
  date_time: string;
  reported_by?: string | null;
  involved_employee_ids: string[];
  involved_employee_names: string[];
  witness_ids: string[];
  witness_names: string[];
  status: IRStatus;
  pipeline_stage?: string | null;
  nte_ids: string[];
  nte_processing_complete?: boolean | null;
  nte_processing_summary?: Record<string, any> | null;
  resolution_id?: string | null;
  chat_thread: any[];
  attachment_url?: string | null;
  attachment_urls?: unknown[] | null;
  signature_data_url?: string | null;
  assigned_to_id?: string | null;
  assigned_to_name?: string | null;
  business_unit_id?: string | null;
  business_unit_name?: string | null;
  created_at?: string;
  updated_at?: string;
  case_number?: number;
  sla_deadline?: string | null;
  follow_up_count?: number | null;
  last_follow_up_at?: string | null;
  follow_up_history?: any[] | null;
  revision_notes?: string | null;
  rejection_reason?: string | null;
  revision_history?: any[] | null;
};

const evidenceNameFromPath = (path: string, fallback: string) => {
  try {
    const value = decodeURIComponent(path.split('?')[0].split('/').pop() || '').trim();
    return value || fallback;
  } catch {
    return fallback;
  }
};

const normalizeIncidentEvidence = (row: Pick<IncidentReportRow, 'attachment_url' | 'attachment_urls'>): IncidentEvidenceItem[] => {
  const values: unknown[] = [row.attachment_url, ...(Array.isArray(row.attachment_urls) ? row.attachment_urls : [])];
  const seen = new Set<string>();
  const evidence: IncidentEvidenceItem[] = [];

  values.forEach((value, index) => {
    const record = value && typeof value === 'object' ? value as Record<string, unknown> : null;
    const path = typeof value === 'string'
      ? value.trim()
      : String(record?.path || record?.url || record?.href || record?.storagePath || '').trim();
    if (!path || seen.has(path)) return;
    seen.add(path);
    const external = /^https?:\/\//i.test(path);
    const suppliedName = String(record?.name || record?.fileName || record?.label || '').trim();
    evidence.push({
      path,
      name: suppliedName || evidenceNameFromPath(path, `Supporting evidence ${index + 1}`),
      kind: external ? 'link' : 'file',
    });
  });

  return evidence;
};

const mapRow = (row: IncidentReportRow): IncidentReport => ({
  id: row.id,
  category: row.category,
  description: row.description,
  location: row.location || '',
  dateTime: row.date_time ? new Date(row.date_time) : new Date(),
  involvedEmployeeIds: row.involved_employee_ids || [],
  involvedEmployeeNames: row.involved_employee_names || [],
  witnessIds: row.witness_ids || [],
  witnessNames: row.witness_names || [],
  reportedBy: row.reported_by || '',
  status: row.status as IRStatus,
  pipelineStage: row.pipeline_stage || 'ir-review',
  nteIds: row.nte_ids || [],
  nteProcessingComplete: !!row.nte_processing_complete,
  nteProcessingSummary: row.nte_processing_summary ? {
    totalEmployees: Number(row.nte_processing_summary.totalEmployees || 0),
    employeesWithNte: Number(row.nte_processing_summary.employeesWithNte || 0),
    activeNtes: Number(row.nte_processing_summary.activeNtes || 0),
    statusCounts: row.nte_processing_summary.statusCounts || {},
    processingIncomplete: !!row.nte_processing_summary.processingIncomplete,
  } : undefined,
  resolutionId: row.resolution_id || undefined,
  chatThread: (row.chat_thread || []).map((m: any) => ({
    ...m,
    timestamp: m?.timestamp ? new Date(m.timestamp) : new Date(),
  })) as ChatMessage[],
  attachmentUrl: row.attachment_url || undefined,
  attachmentUrls: normalizeIncidentEvidence(row),
  signatureDataUrl: row.signature_data_url || undefined,
  assignedToId: row.assigned_to_id || undefined,
  assignedToName: row.assigned_to_name || undefined,
  businessUnitId: row.business_unit_id || undefined,
  businessUnitName: businessUnitName(row.business_unit_name || undefined) || undefined,
  caseNumber: row.case_number || undefined,
  createdAt: row.created_at ? new Date(row.created_at) : undefined,
  slaDeadline: row.sla_deadline ? new Date(row.sla_deadline) : undefined,
  followUpCount: row.follow_up_count || 0,
  lastFollowUpAt: row.last_follow_up_at ? new Date(row.last_follow_up_at) : undefined,
  followUpHistory: (row.follow_up_history || []).map((entry: any) => ({
    sentAt: entry?.sentAt ? new Date(entry.sentAt) : new Date(),
    sentById: entry?.sentById || '',
    sentByName: entry?.sentByName || 'Employee',
  })),
  revisionNotes: row.revision_notes || undefined,
  rejectionReason: row.rejection_reason || undefined,
  revisionHistory: row.revision_history || [],
});

export const returnIncidentReportForRevision = async (reportId: string, reason: string): Promise<IncidentReport> => {
  const note = reason.trim();
  if (!note) throw new Error('Revision instructions are required.');
  const { data, error } = await supabase.rpc('return_incident_report_for_revision', {
    p_report_id: reportId,
    p_reason: note,
  });
  if (error) throw new Error(error.message || 'Failed to return the incident report for revision.');
  return mapRow(data as IncidentReportRow);
};

export const rejectIncidentReport = async (reportId: string, reason: string): Promise<IncidentReport> => {
  const note = reason.trim();
  if (!note) throw new Error('A rejection reason is required.');
  const { data, error } = await supabase.rpc('reject_incident_report', {
    p_report_id: reportId,
    p_reason: note,
  });
  if (error) throw new Error(error.message || 'Failed to reject the incident report.');
  return mapRow(data as IncidentReportRow);
};

export const resubmitIncidentReport = async (reportId: string): Promise<IncidentReport> => {
  const { data, error } = await supabase.rpc('resubmit_incident_report', { p_report_id: reportId });
  if (error) throw new Error(error.message || 'Failed to resubmit the incident report.');
  return mapRow(data as IncidentReportRow);
};

export const fetchIncidentReportUserDirectory = async (): Promise<User[]> => {
  const { data, error } = await supabase.rpc('get_incident_report_user_directory');
  if (error) throw new Error(error.message || 'Failed to load the incident-report user directory.');

  return (data || []).map((row: any) => ({
    id: row.id,
    name: formatEmployeeName(row.full_name || 'User'),
    email: '',
    role: Role.Employee,
    department: '',
    businessUnit: '',
    status: 'Active',
    isPhotoEnrolled: false,
    position: '',
  })) as User[];
};

export const fetchAssignableIncidentCaseHandlers = async (): Promise<User[]> => {
  const { data, error } = await supabase.rpc('get_assignable_incident_case_handlers');
  if (error) throw new Error(error.message || 'Failed to load eligible incident case handlers.');

  return (data || []).map((row: any) => ({
    id: row.id,
    name: formatEmployeeName(row.full_name || 'User'),
    email: row.email || '',
    role: row.role_id as Role,
    roles: [row.role_id as Role],
    department: '',
    businessUnit: row.business_unit || '',
    businessUnitId: row.business_unit_id || undefined,
    status: 'Active',
    isPhotoEnrolled: false,
    position: row.job_title || '',
  })) as User[];
};

export const fetchIncidentReportById = async (id: string): Promise<IncidentReport | null> => {
  const { data, error } = await supabase
    .from('incident_reports')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message || 'Failed to fetch incident report');
  return data ? mapRow(data as IncidentReportRow) : null;
};

export type ResolvedIncidentEvidence = IncidentEvidenceItem & {
  url?: string;
  unavailable?: boolean;
};

export const resolveIncidentEvidence = async (report: IncidentReport): Promise<ResolvedIncidentEvidence[]> => {
  const evidence = report.attachmentUrls?.length
    ? report.attachmentUrls
    : report.attachmentUrl
      ? [{ path: report.attachmentUrl, name: evidenceNameFromPath(report.attachmentUrl, 'Supporting evidence'), kind: /^https?:\/\//i.test(report.attachmentUrl) ? 'link' as const : 'file' as const }]
      : [];

  return Promise.all(evidence.map(async item => {
    if (item.kind === 'link' || /^https?:\/\//i.test(item.path)) return { ...item, url: item.path };
    const { data, error } = await supabase.storage
      .from('incident_reports_attachments')
      .createSignedUrl(item.path, 60 * 60);
    return error || !data?.signedUrl
      ? { ...item, unavailable: true }
      : { ...item, url: data.signedUrl };
  }));
};

export const fetchIncidentReports = async (): Promise<IncidentReport[]> => {
  const { data, error } = await supabase
    .from('incident_reports')
    .select('id, category, description, location, date_time, reported_by, involved_employee_ids, involved_employee_names, witness_ids, witness_names, status, pipeline_stage, nte_ids, nte_processing_complete, nte_processing_summary, resolution_id, chat_thread, attachment_url, attachment_urls, signature_data_url, assigned_to_id, assigned_to_name, business_unit_id, business_unit_name, created_at, case_number, sla_deadline, follow_up_count, last_follow_up_at, follow_up_history, revision_notes, rejection_reason, revision_history')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message || 'Failed to load incident reports');
  return (data as IncidentReportRow[]).map(mapRow);
};

export async function fetchFiledIncidentPage(user: Pick<User, 'id' | 'authUserId'>, checkOversight: boolean, page: number, pageSize: number) {
  let oversight = false;
  if (checkOversight) {
    // The account setting selects the default list. Report access still comes from row policies.
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user || data.user.id !== user.authUserId) throw new Error('Refresh your session to load incident reports.');
    oversight = data.user.app_metadata?.filed_incident_oversight === true;
  }
  let query = supabase.from('incident_reports').select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (!oversight) {
    if (!isUuid(user.id)) throw new Error('A valid employee account is required.');
    query = query.or(`reported_by.eq.${user.id},involved_employee_ids.cs.{${user.id}}`);
  }
  const { data, count, error } = await query.range(page * pageSize, (page + 1) * pageSize - 1);
  if (error) throw new Error(error.message);
  const reports = (data || []).map((row: IncidentReportRow) => mapRow(row));
  const reportIds = reports.map(report => report.id);
  const nteIds = reports.flatMap(report => report.nteIds.slice(0, 1));
  const [notices, decisions] = await Promise.all([
    nteIds.length ? supabase.from('ntes').select('id,nte_number').in('id', nteIds) : { data: [], error: null },
    reportIds.length ? supabase.from('resolutions').select('id,incident_report_id,status').in('incident_report_id', reportIds) : { data: [], error: null },
  ]);
  return {
    reports,
    oversight,
    total: count ?? 0,
    ntes: (notices.data || []).map(row => ({ id: row.id, nteNumber: row.nte_number })),
    resolutions: (decisions.data || []).map(row => ({ id: row.id, incidentReportId: row.incident_report_id, status: row.status })),
    statusDetailsUnavailable: Boolean(notices.error || decisions.error),
  };
}

export const followUpIncidentReport = async (incidentReportId: string): Promise<IncidentReport> => {
  const { data, error } = await supabase.rpc('follow_up_incident_report', {
    p_incident_report_id: incidentReportId,
  });
  if (error) throw new Error(error.message || 'Failed to send the incident report follow-up.');
  if (!data) throw new Error('The updated incident report was not returned.');
  return mapRow(data as IncidentReportRow);
};

/**
 * Canonically assigns an active HR user to a case. The database function locks
 * the case, validates RBAC, de-duplicates assignment notifications and can move
 * the same persisted row to NTE approval in one transaction.
 */
export const assignIncidentCaseHandler = async (
  incidentReportId: string,
  handlerUserId: string,
  moveToNte = false
): Promise<IncidentReport> => {
  const { data, error } = await supabase.rpc('assign_incident_case_handler', {
    p_incident_report_id: incidentReportId,
    p_handler_user_id: handlerUserId,
    p_move_to_nte: moveToNte,
  });

  if (error) {
    throw new Error(error.message || 'Failed to save the case handler assignment.');
  }
  if (!data) throw new Error('The case handler assignment was not returned after saving.');
  return mapRow(data as IncidentReportRow);
};

export const saveIncidentReport = async (
  report: Partial<IncidentReport>,
  user: User
): Promise<IncidentReport> => {
  const isUpdate = !!report.id;
  const requestedHandlerId = report.assignedToId;

  const payload: Partial<IncidentReportRow> = {};
  const hasBuInput =
    report.businessUnitId !== undefined || report.businessUnitName !== undefined;

  if (isUpdate) {
    if (report.category !== undefined) payload.category = report.category;
    if (report.description !== undefined) payload.description = report.description;
    if (report.location !== undefined) payload.location = report.location;
    if (report.dateTime !== undefined) {
      payload.date_time = report.dateTime.toISOString();
    }
    if (report.reportedBy !== undefined) payload.reported_by = report.reportedBy;
    if (report.involvedEmployeeIds !== undefined) {
      payload.involved_employee_ids = report.involvedEmployeeIds;
    }
    if (report.involvedEmployeeNames !== undefined) {
      payload.involved_employee_names = report.involvedEmployeeNames;
    }
    if (report.witnessIds !== undefined) payload.witness_ids = report.witnessIds;
    if (report.witnessNames !== undefined) payload.witness_names = report.witnessNames;
    if (report.status !== undefined) payload.status = report.status;
    if (report.pipelineStage !== undefined) payload.pipeline_stage = report.pipelineStage;
    if (report.nteIds !== undefined) payload.nte_ids = report.nteIds;
    if (report.resolutionId !== undefined) payload.resolution_id = report.resolutionId;
    if (report.chatThread !== undefined) {
      payload.chat_thread = report.chatThread.map(m => ({
        ...m,
        timestamp: m.timestamp instanceof Date ? m.timestamp.toISOString() : m.timestamp,
      }));
    }
    if (report.attachmentUrl !== undefined) payload.attachment_url = report.attachmentUrl;
    if (report.attachmentUrls !== undefined) {
      payload.attachment_urls = report.attachmentUrls.map(item => ({ path: item.path, name: item.name, kind: item.kind }));
    }
    if (report.signatureDataUrl !== undefined) {
      payload.signature_data_url = report.signatureDataUrl;
    }

    if (hasBuInput) {
      // resolve BU from hris_users if missing or not uuid
      let buId = report.businessUnitId || null;
      let buName = report.businessUnitName || undefined;

      if (!isUuid(buId) && user.id) {
        const { data: requester } = await supabase
          .from('hris_users')
          .select('business_unit_id, business_unit')
          .eq('id', user.id)
          .maybeSingle();
        buId = buId || requester?.business_unit_id || null;
        buName = buName || requester?.business_unit || undefined;
      }

      payload.business_unit_id = isUuid(buId) ? buId : null;
      payload.business_unit_name = buName || null;
    }
  } else {
    // resolve BU from hris_users if missing or not uuid
    let buId = report.businessUnitId || null;
    let buName = report.businessUnitName || undefined;

    if (!isUuid(buId) && user.id) {
      const { data: requester } = await supabase
        .from('hris_users')
        .select('business_unit_id, business_unit')
        .eq('id', user.id)
        .maybeSingle();
      buId = buId || requester?.business_unit_id || null;
      buName = buName || requester?.business_unit || undefined;
    }

    const chatThread = (report.chatThread || []).map(m => ({
      ...m,
      timestamp: m.timestamp instanceof Date ? m.timestamp.toISOString() : m.timestamp,
    }));

    payload.category = report.category;
    payload.description = report.description;
    payload.location = report.location;
    payload.date_time = (report.dateTime || new Date()).toISOString();
    payload.reported_by = report.reportedBy || user.id;
    payload.involved_employee_ids = report.involvedEmployeeIds || [];
    payload.involved_employee_names = report.involvedEmployeeNames || [];
    payload.witness_ids = report.witnessIds || [];
    payload.witness_names = report.witnessNames || [];
    payload.status = report.status || IRStatus.Submitted;
    payload.pipeline_stage = report.pipelineStage || 'ir-review';
    payload.nte_ids = report.nteIds || [];
    payload.resolution_id = report.resolutionId || null;
    payload.chat_thread = chatThread;
    payload.attachment_url = report.attachmentUrl || null;
    payload.attachment_urls = (report.attachmentUrls || []).map(item => ({ path: item.path, name: item.name, kind: item.kind }));
    payload.signature_data_url = report.signatureDataUrl || null;
    payload.assigned_to_id = null;
    payload.assigned_to_name = null;
    payload.business_unit_id = isUuid(buId) ? buId : null;
    payload.business_unit_name = buName || null;
  }

  // Check for previous assignment to know if we need to notify
  let previousAssignedToId: string | null = null;
  if (isUpdate && report.assignedToId !== undefined) {
    const { data: existing } = await supabase
      .from('incident_reports')
      .select('assigned_to_id')
      .eq('id', report.id)
      .single();
    previousAssignedToId = existing?.assigned_to_id || null;
  }

  const query = report.id
    ? supabase.from('incident_reports').update(payload).eq('id', report.id).select().single()
    : supabase.from('incident_reports').insert(payload).select().single();

  const { data, error } = await query;
  if (error) throw new Error(error.message || 'Failed to save incident report');
  
  let mappedRow = mapRow(data as IncidentReportRow);

  // New-report notifications are created by the database trigger so employee
  // reporters do not need access to HR user rows and delivery is reliable.

  if (isUpdate && requestedHandlerId && requestedHandlerId !== previousAssignedToId) {
    mappedRow = await assignIncidentCaseHandler(mappedRow.id, requestedHandlerId, false);
  }

  return mappedRow;
};

export const addIncidentReportMessage = async (
  report: IncidentReport,
  message: ChatMessage,
  user: User
): Promise<IncidentReport> => {
  const updated: Partial<IncidentReport> = {
    ...report,
    chatThread: [...(report.chatThread || []), message],
  };
  return saveIncidentReport(updated, user);
};

export const fetchPipelineStages = async (): Promise<PipelineStage[]> => {
  const { data, error } = await supabase
    .from('pipeline_stages')
    .select('id, name, is_locked, sort_order, code')
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message || 'Failed to load pipeline stages');
  return (data || []).map((row: any) => ({
    id: row.id,
    name: row.name,
    isLocked: !!row.is_locked,
    sort_order: row.sort_order,
    code: row.code,
  }));
};

export const fetchNTEIncidentContext = async (nteId: string): Promise<IncidentReport> => {
  const {data,error}=await supabase.rpc('get_nte_incident_context',{p_nte_id:nteId});
  if(error) throw new Error(error.message);
  return mapRow(data as IncidentReportRow);
};
