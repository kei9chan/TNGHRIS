import {otInterval} from '../../utils/otReviewDisplay';

import React, { useState, useEffect, useMemo } from 'react';
import { OTRequest, OTStatus, Role, AttendanceRecord, AttendanceException, Permission, ShiftAssignment, ShiftTemplate } from '../../types';
import Modal from '../ui/Modal';
import Input from '../ui/Input';
import Button from '../ui/Button';
import Textarea from '../ui/Textarea';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../hooks/usePermissions';
import FileUploader from '../ui/FileUploader';
import { supabase } from '../../services/supabaseClient';
import { useRef } from 'react';
import {
    formatApprovalNumber,
    getApprovalStatusLabel,
    getApprovalStepLabel,
    getOvertimeWeekDetails,
    getTimeApprovalNextStep,
    getTimeApprovalReason,
} from '../../utils/approvalPresentation';

interface OTRequestModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (request: Partial<OTRequest>, status: OTStatus, filingId?: string) => Promise<void> | void;
    onApproveOrReject: (request: Partial<OTRequest>, newStatus: OTStatus.Approved | OTStatus.Rejected, details: { approvedHours?: number, managerNote?: string }) => void | Promise<void>;
    requestToEdit: OTRequest | null;
    attendanceRecords: AttendanceRecord[];
    shiftAssignments?: ShiftAssignment[];
    shiftTemplates?: ShiftTemplate[];
    canApproveOverride?: boolean;
}

const calculatePlannedHours = (start: string, end: string): number => {
    if (!start || !end) return 0;
    const startTime = new Date(`1970-01-01T${start.length === 5 ? start + ':00' : start}`);
    const endTime = new Date(`1970-01-01T${end.length === 5 ? end + ':00' : end}`);
    if (!Number.isFinite(startTime.getTime()) || !Number.isFinite(endTime.getTime())) return 0;
    
    // Handle overnight shifts where end time is smaller than start time
    if (endTime < startTime) {
        endTime.setDate(endTime.getDate() + 1);
    }
    
    const diffMs = endTime.getTime() - startTime.getTime();
    const diffHours = diffMs / (1000 * 60 * 60);
    return Math.round(diffHours * 60) / 60; // Keep exact minutes; never round to quarter-hours.
};

const overtimeDateFormatter = new Intl.DateTimeFormat('en-PH', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Manila',
});

const formatOvertimeDate = (value: unknown): string => {
    if (!value) return 'Date not specified';
    const date = value instanceof Date ? value : new Date(String(value));
    return Number.isNaN(date.getTime()) ? 'Date not specified' : overtimeDateFormatter.format(date);
};

const isTimeOverlap = (start1: string, end1: string, start2: string, end2: string): boolean => {
    if (!start1 || !end1 || !start2 || !end2) return false;
    
    const toMinutes = (t: string) => {
        const [h, m] = t.split(':').map(Number);
        return h * 60 + m;
    };
    
    const s1 = toMinutes(start1);
    let e1 = toMinutes(end1);
    const s2 = toMinutes(start2);
    let e2 = toMinutes(end2);
    
    if (e1 < s1) e1 += 24 * 60; // Overnight fix
    if (e2 < s2) e2 += 24 * 60; // Overnight fix

    return Math.max(s1, s2) < Math.min(e1, e2);
};


const OTRequestModal: React.FC<OTRequestModalProps> = ({ isOpen, onClose, onSave, onApproveOrReject, requestToEdit, attendanceRecords, shiftAssignments = [], shiftTemplates = [], canApproveOverride }) => {
    const { user } = useAuth();
    const { can } = usePermissions();
    const [request, setRequest] = useState<Partial<OTRequest>>({});
    const [approvedHours, setApprovedHours] = useState('');
    const [managerNote, setManagerNote] = useState('');
    const [error, setError] = useState('');
    const [confirmedOvernight, setConfirmedOvernight] = useState(false);
    const interval = request.date && Number.isFinite(new Date(request.date).getTime()) ? otInterval({date:new Date(request.date).toISOString().slice(0,10),start_time:request.startTime||null,end_time:request.endTime||null,end_date:request.endDate}) : null;
    useEffect(()=>setConfirmedOvernight(false),[request.startTime,request.endTime,request.date,request.endDate,isOpen]);
    const [rejecting, setRejecting] = useState(false);
    const [deciding, setDeciding] = useState(false);
    const [saving, setSaving] = useState(false);
    const saveInFlight = useRef(false);
    const filingId = useRef<string | undefined>(undefined);
    const decisionInFlight = useRef(false);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [shiftInfo, setShiftInfo] = useState<string>('');
    const [attachmentPreviewUrl, setAttachmentPreviewUrl] = useState<string | null>(null);
    const initializedRef = useRef<string | null>(null);

    const openAttachment = () => {
        if (!attachmentPreviewUrl) return;
        window.open(attachmentPreviewUrl, '_blank', 'noopener,noreferrer');
    };

    useEffect(() => {
        if (!isOpen) { initializedRef.current = null; return; }

        const currentKey = requestToEdit?.id || 'new';
        if (initializedRef.current === currentKey) {
            // Already initialized for this request; do not reset form.
            return;
        }
        initializedRef.current = currentKey;
        filingId.current = undefined;

        const initialRequest = requestToEdit || {
            employeeId: user?.id,
            employeeName: user?.name,
            date: new Date(),
            startTime: '', // Will be populated dynamically
            endTime: '',
            reason: '',
            otType: 'Paid',
            paidOtType: 'Regular Overtime',
            status: OTStatus.Draft,
            historyLog: [],
        };
        setRequest(initialRequest);
        const savedApprovedHours = requestToEdit?.approvedHours;
        setApprovedHours(savedApprovedHours != null ? savedApprovedHours.toString() : '');
        setManagerNote(requestToEdit?.managerNote || '');
        setError('');
        setRejecting(false);
        setWarnings([]);
        setShiftInfo('');
        setAttachmentPreviewUrl(null);
        
        // If creating new, try to auto-populate start time from shift
        if (!requestToEdit && initialRequest.date && initialRequest.employeeId) {
             const dateStr = new Date(initialRequest.date).toDateString();
             const assignment = shiftAssignments.find(s => 
                 s.employeeId === initialRequest.employeeId && 
                 new Date(s.date).toDateString() === dateStr
             );
             
             if (assignment) {
                 const template = shiftTemplates.find(t => t.id === assignment.shiftTemplateId);
                 if (template) {
                     setShiftInfo(`${template.name} (${template.startTime} - ${template.endTime})`);
                     // Auto-set OT Start Time to Shift End Time
                     // Published shift is context only; do not invent an extra-work start.
                 }
             }
        }

        // Build preview URL for existing attachment
        if (requestToEdit?.attachmentUrl) {
            getSignedAttachmentUrl(requestToEdit.attachmentUrl).then((signed) => {
                if (signed) setAttachmentPreviewUrl(signed);
            }).catch(() => {});
        }
    }, [isOpen, requestToEdit, user, shiftAssignments, shiftTemplates]); // allow shift lookups
    
    // Validation Logic
    useEffect(() => {
        if (!isOpen || !request.date || !request.employeeId) return;

        const newWarnings: string[] = [];
        const planned = calculatePlannedHours(request.startTime || '', request.endTime || '');
        const dateStr = new Date(request.date).toDateString();

        // 1. Fatigue Warning
        if (planned > 4) {
            newWarnings.push('⚠️ High Duration: Overtime beyond 4 hours requires explicit manager approval to prevent fatigue.');
        }

        // 3. Future Limit Check
        const futureLimit = new Date();
        futureLimit.setDate(futureLimit.getDate() + 14);
        if (new Date(request.date) > futureLimit) {
             newWarnings.push('⚠️ Advance Notice: You are filing for a date more than 2 weeks in advance.');
        }
        
        // 4. Shift Overlap Check
        const assignment = shiftAssignments.find(s => 
             s.employeeId === request.employeeId && 
             new Date(s.date).toDateString() === dateStr
        );
        if (assignment) {
            const template = shiftTemplates.find(t => t.id === assignment.shiftTemplateId);
            if (template && request.startTime && request.endTime) {
                if (isTimeOverlap(request.startTime, request.endTime, template.startTime, template.endTime)) {
                    newWarnings.push(`⚠️ Overlap Detected: OT overlaps with assigned shift (${template.startTime} - ${template.endTime}).`);
                }
            }
        }

        setWarnings(newWarnings);
    }, [request.startTime, request.endTime, request.date, request.employeeId, attendanceRecords, isOpen, shiftAssignments, shiftTemplates]);


    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const { name, value, type } = e.target;
        
        // Special handling for Date change to update Shift Info and Auto-Populate
        if (name === 'date') {
            const newDate = new Date(value);
            const dateStr = newDate.toDateString();
            const assignment = shiftAssignments.find(s => 
                 s.employeeId === request.employeeId && 
                 new Date(s.date).toDateString() === dateStr
            );
            
            let newStartTime = request.startTime;
            
            if (assignment) {
                 const template = shiftTemplates.find(t => t.id === assignment.shiftTemplateId);
                 if (template) {
                     setShiftInfo(`${template.name} (${template.startTime} - ${template.endTime})`);
                     // Only auto-fill if start time is empty to avoid overwriting user input
                     if (!request.startTime) {
                         newStartTime = request.startTime; // Schedule is context, never evidence of extra work.
                     }
                 } else {
                     setShiftInfo('');
                 }
            } else {
                setShiftInfo('No shift assigned');
            }
            
            setRequest(prev => ({ ...prev, date: newDate, startTime: newStartTime }));
        } else {
             setRequest(prev => ({
                ...prev,
                [name]: type === 'date' ? new Date(value) : value,
                ...(['startTime','endTime'].includes(name)?{requestedMinutes:undefined,requestedHours:undefined}:{}),
            }));
        }
    };
    
    const getSignedAttachmentUrl = async (path: string): Promise<string | null> => {
        const { data, error: signError } = await supabase.storage
            .from('overtime_request_attachments')
            .createSignedUrl(path, 60 * 60); // 1 hour
        if (signError) {
            console.error('Failed to sign attachment URL', signError);
            return null;
        }
        return data?.signedUrl || null;
    };

    const handleFile = async (file: File) => {
        if (!user) {
            setError('You must be signed in to upload attachments.');
            return;
        }
        setError('');
        const ext = file.name.split('.').pop() || 'bin';
        const key = `${user.id}/${crypto.randomUUID?.() || Date.now()}-${Date.now()}.${ext}`;

        const { error: uploadError } = await supabase.storage
            .from('overtime_request_attachments')
            .upload(key, file, { upsert: false });

        if (uploadError) {
            setError(uploadError.message || 'Failed to upload attachment.');
            return;
        }

        const signed = await getSignedAttachmentUrl(key);
        if (signed) setAttachmentPreviewUrl(signed);
        setRequest(prev => ({ ...prev, attachmentUrl: key }));
    };

    const handleSaveDraftOrSubmit = async (status: OTStatus) => {
        if (saveInFlight.current) return;
        setError('');
        if (!request.date || (!request.requestedMinutes && (!request.startTime || !request.endTime)) || !request.reason) {
            setError('Please fill out all required fields.');
            return;
        }
        const duration = request.startTime && request.endTime ? (interval?.minutes??0)/60-(request.unpaidBreakMinutes??0)/60 : (request.requestedMinutes??0)/60;
        if (duration <= 0) {
            setError('End time must be after start time, or check AM/PM.');
            return;
        }
        if (status !== OTStatus.Draft && interval?.overnight && !confirmedOvernight) {
            setError('Confirm the overnight dates and AM/PM times shown below before submitting.');
            return;
        }
        saveInFlight.current = true;
        setSaving(true);
        try {
            if (!request.id && !filingId.current) filingId.current = crypto.randomUUID();
            await onSave(request, status, filingId.current);
        } catch (error) {
            setError(error instanceof Error ? error.message : 'Could not save this overtime request.');
        } finally {
            saveInFlight.current = false;
            setSaving(false);
        }
    };

    const recordDecision = async (status: OTStatus.Approved | OTStatus.Rejected, hours: number) => {
        if (decisionInFlight.current) return;
        decisionInFlight.current = true; setDeciding(true); setError('');
        try { await onApproveOrReject(request, status, { approvedHours: hours, managerNote: managerNote.trim() }); }
        catch (e) { setError(e instanceof Error ? e.message : 'The decision could not be saved. Your note is retained; please retry.'); }
        finally { decisionInFlight.current = false; setDeciding(false); }
    };
    const handleApprove = () => {
        const hours = parseFloat(approvedHours);
        if (isNaN(hours) || hours < 0) {
            setError('Approved hours must be zero or more, within the requested amount.');
            return;
        }
        setError('');
        void recordDecision(OTStatus.Approved, hours);
    };

    const handleReject = () => {
        if (!rejecting) { setRejecting(true); setError(''); return; }
        if (!managerNote.trim()) {
            setError('A note is required when rejecting a request.');
            return;
        }
        setError('');
        void recordDecision(OTStatus.Rejected, 0);
    };

    const plannedHours = request.startTime && request.endTime ? (interval?.minutes??0)/60-(request.unpaidBreakMinutes??0)/60 : (request.requestedMinutes??0)/60;
    
    const isFinalized = request.status === OTStatus.Approved || request.status === OTStatus.Rejected;
    const isManagerReviewing = user?.role !== Role.Employee && requestToEdit?.employeeId !== user?.id && (
        requestToEdit?.status === OTStatus.Submitted ||
        requestToEdit?.status === OTStatus.PendingBOD
    );
    const canApprove = can('OT', Permission.Approve) || !!canApproveOverride;
    const approvalStep = requestToEdit ? getApprovalStepLabel(request.status) : '';
    const approvalStatus = requestToEdit ? getApprovalStatusLabel(request.status) : '';
    const requiresBod = request.approvalRoute === 'BOD_REQUIRED';
    const approvalReason = requestToEdit ? getTimeApprovalReason('overtime', request.approvalContext, request.approvalReason, requiresBod) : undefined;
    const nextStep = requestToEdit ? getTimeApprovalNextStep(request.status, requiresBod) : undefined;
    const overtimeWeek = getOvertimeWeekDetails(request.approvalContext);
    const overtimeReason = request.reason || approvalReason || 'No reason provided';

    // Auto-set approved hours for manager convenience
    useEffect(() => {
        if (isManagerReviewing && approvedHours === '' && plannedHours > 0) {
            setApprovedHours(plannedHours.toString());
        }
    }, [isManagerReviewing, plannedHours, approvedHours]);

    const renderFooter = () => {
        if (isManagerReviewing) {
            return (
                <div className="w-full space-y-3">
                    {rejecting && <Textarea label="Reason for disapproval (required)" id="ot-rejection-reason" name="rejectionReason" autoFocus value={managerNote} onChange={e => setManagerNote(e.target.value)} disabled={deciding} />}
                    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
                    <div className="flex flex-col gap-3 w-full sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-sm text-gray-600 dark:text-gray-400 text-center sm:text-left">
                        Planned: {formatApprovalNumber(plannedHours)}h
                    </span>
                    <div className="flex flex-col gap-2 w-full sm:w-auto sm:flex-row sm:gap-2">
                        <Button variant="secondary" disabled={deciding} onClick={() => rejecting ? setRejecting(false) : onClose()} className="w-full sm:w-auto">Cancel</Button>
                        <Button variant="danger" onClick={handleReject} disabled={!canApprove || deciding} isLoading={deciding && rejecting} className="w-full sm:w-auto">{rejecting ? 'Confirm disapproval' : 'Reject'}</Button>
                        {!rejecting && <Button variant="primary" onClick={handleApprove} disabled={!canApprove || deciding} isLoading={deciding} className="w-full sm:w-auto">Approve</Button>}
                    </div>
                    </div>
                </div>
            )
        }
        
        if (isFinalized) {
            return <div className="flex justify-end w-full"><Button variant="secondary" onClick={onClose}>Close</Button></div>;
        }

        return (
            <div className="flex flex-col gap-3 w-full sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm font-bold text-indigo-600 dark:text-indigo-400 text-center sm:text-left">
                    Duration: {formatApprovalNumber(plannedHours)} Hours
                </span>
                <div className="flex flex-col gap-2 w-full sm:w-auto sm:flex-row sm:gap-2">
                    <Button variant="secondary" disabled={saving} onClick={onClose} className="w-full sm:w-auto">Cancel</Button>
                    <Button disabled={saving} onClick={() => handleSaveDraftOrSubmit(OTStatus.Draft)} className="w-full sm:w-auto">Save Draft</Button>
                    <Button variant="primary" disabled={saving} onClick={() => handleSaveDraftOrSubmit(OTStatus.Submitted)} className="w-full sm:w-auto">Submit</Button>
                </div>
            </div>
        )
    };

    return (
        <Modal acknowledgmentRequestType={!requestToEdit || requestToEdit.status === OTStatus.Draft ? "Overtime" : undefined} acknowledgmentDraft={!!requestToEdit}
            isOpen={isOpen}
            onClose={() => { if (!decisionInFlight.current && !saveInFlight.current) onClose(); }}
            title={requestToEdit ? `Overtime Request: ${requestToEdit.id}` : 'New Overtime Request'}
            footer={renderFooter()}
        >
            <div className="space-y-4">
                <div className="rounded-xl bg-violet-50 p-4 text-violet-950"><b>Temporary manual OT mode</b><p>Enter only the actual extra work beyond normal hours. Your manager verifies it; HRIS punches are not required. Never enter the whole workday as overtime.</p></div>
                {requestToEdit && (
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-600 dark:bg-slate-800">
                        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-950/40">
                            <p className="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-200">Reason for overtime</p>
                            <p className="mt-1 text-base font-semibold text-amber-950 dark:text-amber-50">{overtimeReason}</p>
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Employee</p><p className="mt-1 font-semibold text-slate-900 dark:text-white">{request.employeeName || '—'}</p></div>
                            <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Position</p><p className="mt-1 font-semibold text-slate-900 dark:text-white">{request.employeePosition || 'Position not recorded'}</p></div>
                            <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Current step</p><p className="mt-1 font-semibold text-slate-900 dark:text-white">{approvalStep}</p></div>
                            <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Status</p><p className="mt-1"><span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">{approvalStatus}</span></p></div>
                            <div className="sm:col-span-2 rounded-xl border border-indigo-200 bg-indigo-50 p-3 dark:border-indigo-800 dark:bg-indigo-950/40"><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-200">Requested overtime date</p><p className="mt-1 text-lg font-bold text-indigo-950 dark:text-indigo-50">{formatOvertimeDate(request.date)}</p></div>
                            {overtimeWeek.range && <div className="sm:col-span-2"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Week covered</p><p className="mt-1 font-semibold text-slate-900 dark:text-white">{overtimeWeek.range}</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{overtimeWeek.workweekNote}</p></div>}
                            {(overtimeWeek.detail || approvalReason) && <div className="sm:col-span-2"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Details</p><p className="mt-1 text-slate-800 dark:text-slate-100">{overtimeWeek.detail || approvalReason}</p></div>}
                            {overtimeWeek.weeklyOt && <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Weekly OT</p><p className="mt-1 font-semibold text-slate-900 dark:text-white">{overtimeWeek.weeklyOt}</p></div>}
                            {overtimeWeek.total && <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Weekly total — {overtimeWeek.range || 'covered week'}</p><p className="mt-1 font-semibold text-slate-900 dark:text-white">{overtimeWeek.total}</p></div>}
                        </div>
                        {nextStep && <span className="mt-4 inline-flex rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-200">{nextStep}</span>}
                    </div>
                )}
                {shiftInfo && (
                    <div className="text-xs text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-700 p-2 rounded">
                        <span className="font-semibold">Assigned Shift:</span> {shiftInfo}
                    </div>
                )}
                
                <Input
                    label="Date"
                    id="date"
                    name="date"
                    type="date"
                    value={request.date ? new Date(request.date).toISOString().split('T')[0] : ''}
                    onChange={handleChange}
                    required
                    disabled={isFinalized || isManagerReviewing || request.status === OTStatus.Submitted}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                        label="Extra work started"
                        id="startTime"
                        name="startTime"
                        type="time"
                        value={request.startTime || ''}
                        onChange={handleChange}
                        required
                        disabled={isFinalized || isManagerReviewing || request.status === OTStatus.Submitted}
                    />
                    <Input
                        label="Extra work ended"
                        id="endTime"
                        name="endTime"
                        type="time"
                        value={request.endTime || ''}
                        onChange={handleChange}
                        required
                        disabled={isFinalized || isManagerReviewing || request.status === OTStatus.Submitted}
                    />
                </div>
                
                {!isManagerReviewing && !isFinalized && <div className="grid gap-3 sm:grid-cols-2">
                    <Input label="End date (for overnight extra work)" type="date" value={request.endDate||''} onChange={e=>setRequest(prev=>({...prev,endDate:e.target.value}))}/>
                    <Input label="Unpaid breaks during extra work (minutes)" type="number" min="0" step="1" value={request.unpaidBreakMinutes??0} onChange={e=>setRequest(prev=>({...prev,unpaidBreakMinutes:Number(e.target.value)}))}/>
                    <Input label="Or enter total extra-work minutes (leave both times blank)" type="number" min="1" max="1440" step="1" disabled={!!request.startTime||!!request.endTime} value={request.requestedMinutes??''} onChange={e=>setRequest(prev=>({...prev,requestedMinutes:Number(e.target.value)}))}/>
                    <p className="text-sm text-slate-500">For example, 75 means 1h 15m. Duration-only minutes exclude unpaid breaks. A next-day end date preserves overnight work.</p>
                </div>}
                {interval&&<div className={`rounded-xl border p-4 text-sm ${interval.overnight?'border-amber-300 bg-amber-50 text-amber-950':'border-slate-300 bg-slate-50 text-slate-900'}`}><strong className="block">{interval.overnight?'Overnight OT — check AM/PM':'Requested time range'}</strong><p className="mt-1">{interval.label}</p><p>{Math.max(0,plannedHours).toFixed(2)} hours requested after unpaid breaks.</p>{interval.overnight&&!isManagerReviewing&&!isFinalized&&request.status!==OTStatus.Submitted&&<label className="mt-3 flex gap-2"><input type="checkbox" checked={confirmedOvernight} onChange={e=>setConfirmedOvernight(e.target.checked)}/><span>I confirm this extra work ends on {interval.endDate}. I checked the start and end AM/PM times.</span></label>}</div>}
                <div className="mb-4">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" htmlFor="otType">
                        Overtime Type
                    </label>
                    <select
                        id="otType"
                        name="otType"
                        value={request.otType || 'Paid'}
                        onChange={(e) => setRequest(prev => ({ ...prev, otType: e.target.value as 'Paid' | 'Offset' }))}
                        disabled={isFinalized || isManagerReviewing || request.status === OTStatus.Submitted}
                        className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-900 dark:text-white focus:ring-indigo-500 focus:border-indigo-500"
                    >
                        <option value="Paid">Paid Overtime</option>
                        <option value="Offset">Offset Overtime</option>
                    </select>
                </div>

                {request.otType === 'Paid' && (
                    <div className="mb-4">
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" htmlFor="paidOtType">
                            Paid Overtime Category
                        </label>
                        <select
                            id="paidOtType"
                            name="paidOtType"
                            value={request.paidOtType || 'Regular Overtime'}
                            onChange={(e) => setRequest(prev => ({ ...prev, paidOtType: e.target.value as any }))}
                            disabled={isFinalized || isManagerReviewing || request.status === OTStatus.Submitted}
                            className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-900 dark:text-white focus:ring-indigo-500 focus:border-indigo-500"
                        >
                            <option value="Regular Overtime">Regular Overtime</option>
                            <option value="Legal Holiday">Legal Holiday</option>
                            <option value="Special Holiday">Special Holiday</option>
                            <option value="Rest Day">Rest Day</option>
                        </select>
                    </div>
                )}
                
                <Textarea
                    label="Reason"
                    id="reason"
                    name="reason"
                    value={request.reason || ''}
                    onChange={handleChange}
                    required
                    disabled={isFinalized || isManagerReviewing}
                    placeholder="Why is overtime needed? (e.g. Critical report deadline)"
                />
                <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Attachment</label>
                    {isManagerReviewing || isFinalized ? (
                        attachmentPreviewUrl ? (
                            <div className="text-sm text-gray-600 dark:text-gray-400">
                                <button
                                    type="button"
                                    className="text-indigo-600 hover:underline"
                                    onClick={openAttachment}
                                >
                                    View submitted file
                                </button>
                            </div>
                        ) : (
                            <p className="text-sm text-gray-500 dark:text-gray-400">No attachment submitted.</p>
                        )
                    ) : (
                        <>
                            <FileUploader onFileUpload={handleFile} />
                            {attachmentPreviewUrl && (
                                <div className="mt-2 text-sm text-gray-600 dark:text-gray-400">
                                    <button
                                        type="button"
                                        className="text-indigo-600 hover:underline"
                                        onClick={openAttachment}
                                    >
                                        View file
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>

                 {warnings.length > 0 && (
                    <div className="p-3 my-2 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-300 dark:border-yellow-700 rounded-md space-y-1">
                        {warnings.map((warn, index) => (
                            <p key={index} className="text-sm text-yellow-800 dark:text-yellow-200">{warn}</p>
                        ))}
                    </div>
                )}
                {error && <p className="text-sm text-red-500 mt-2">{error}</p>}

                {(isManagerReviewing || isFinalized) && (
                     <div className="space-y-4 pt-4 mt-4 border-t border-gray-200 dark:border-gray-700">
                        <h4 className="text-lg font-medium text-gray-900 dark:text-white">
                            {request.status === OTStatus.PendingBOD ? 'BOD review' : 'Direct Manager review'}
                        </h4>
                         <Input
                            label="Approved Hours"
                            id="approvedHours"
                            name="approvedHours"
                            type="number"
                            step="0.25"
                            min="0.25"
                            inputMode="decimal"
                            placeholder={plannedHours > 0 ? plannedHours.toString() : 'e.g. 2.75'}
                            value={approvedHours}
                            onChange={(e) => setApprovedHours(e.target.value)}
                            disabled={isFinalized || !canApprove}
                            required={isManagerReviewing}
                        />
                        <Textarea
                            label="Manager Note (Required for Rejection)"
                            id="managerNote"
                            name="managerNote"
                            value={managerNote}
                            onChange={(e) => setManagerNote(e.target.value)}
                            disabled={isFinalized || !canApprove}
                        />
                     </div>
                )}
                
                {(request.historyLog && request.historyLog.length > 0) && (
                    <div className="space-y-2 pt-4 mt-4 border-t border-gray-200 dark:border-gray-700">
                        <h4 className="text-lg font-medium text-gray-900 dark:text-white">Request History</h4>
                        <ul className="space-y-3 max-h-40 overflow-y-auto pr-2">
                            {[...request.historyLog].reverse().map((log, index) => (
                                <li key={index} className="text-sm text-gray-600 dark:text-gray-400 border-l-2 border-gray-200 dark:border-gray-600 pl-3">
                                    <p>
                                        <span className="font-semibold text-gray-800 dark:text-gray-200">{log.userName}</span> ({log.action})
                                    </p>
                                    <p className="text-xs text-gray-500">{new Date(log.timestamp).toLocaleString()}</p>
                                    {log.details && <p className="text-xs mt-1 pl-2 italic">"{log.details}"</p>}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
        </Modal>
    );
};

export default OTRequestModal;

