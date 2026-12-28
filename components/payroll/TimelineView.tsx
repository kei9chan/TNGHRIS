import {HolidayDate,DutyTag} from './HolidayPlanning';
import {ApprovedBadges} from './ApprovedTime';
import {DayStatus,DayTag,dateKey,statusPresets,leaveForDay,leaveLabel} from '../../services/scheduleStatuses';
import {scheduleLabel} from '../../services/schedulePolicy';
import React from 'react';
import {useAttendanceIssues} from '../../services/attendanceIssues';
import AttendanceIssueBadges from '../attendance/AttendanceIssueBadges';
import { ShiftTemplate, ShiftAssignment, User, OperatingHours, LeaveRequest } from '../../types';

interface TimelineViewProps {
    dayStatuses:DayStatus[];leaves:LeaveRequest[];onStatus:(employee:User,date:Date,tag:DayTag|null)=>void;
    weekDates: Date[];
    employees: User[];
    assignments: ShiftAssignment[];
    templates: ShiftTemplate[];
    operatingHours: OperatingHours | null;
    onOpenDrawer: (employee: User, date: Date) => void;
    isEditable: boolean;
    canEditEmployee?:(id:string)=>boolean;
    employeeStates?:Record<string,string>;
}

const timeToPercent = (time: string): number => {
    const [hours, minutes] = time.split(':').map(Number);
    return ((hours * 60 + minutes) / (24 * 60)) * 100;
};

const TimelineView: React.FC<TimelineViewProps> = ({ dayStatuses,leaves,onStatus,weekDates, employees, assignments, templates, operatingHours, onOpenDrawer, isEditable: globalEditable,canEditEmployee,employeeStates }) => {
    const attendance=useAttendanceIssues();

    const hours = Array.from({ length: 24 }, (_, i) => i); // 0 to 23

    const getShiftStyle = (shift: ShiftTemplate) => {
        if (shift.isFlexible || (shift.scheduleKind ?? 'work') !== 'work') return {left: '0%', width: '100%'};
        const startPercent = timeToPercent(shift.startTime);
        const endPercent = timeToPercent(shift.endTime);
        let widthPercent = endPercent - startPercent;
        if (widthPercent < 0) { // Handles overnight shifts
            widthPercent = 100 - startPercent + endPercent;
        }
        return {
            left: `${startPercent}%`,
            width: `${Math.min(widthPercent,100-startPercent)}%`,
        };
    };

    const shiftColorClasses: Record<string, string> = {
        blue: 'bg-blue-500 border-blue-700 text-white',
        indigo: 'bg-indigo-500 border-indigo-700 text-white',
        yellow: 'bg-yellow-400 border-yellow-600 text-yellow-900',
        green: 'bg-green-500 border-green-700 text-white',
        cyan: 'bg-cyan-500 border-cyan-700 text-white',
        gray: 'bg-gray-400 border-gray-600 text-white',
    };

    return (
        <div className="overflow-x-auto border dark:border-gray-700 rounded-lg">
            <div className="flex" style={{ width: 'fit-content' }}>
                {/* Employee Column */}
                <div className="w-48 flex-shrink-0 sticky left-0 bg-white dark:bg-slate-800 z-10">
                    <div className="h-20 flex items-center px-3 font-semibold border-b border-r dark:border-gray-700">Employee</div>
                    {employees.map(employee => (
                        <div key={employee.id} className="h-28 flex items-center px-3 border-b border-r dark:border-gray-700">
                            <div>
                                <p className="font-medium text-sm text-gray-900 dark:text-white">{employee.name}</p>
                                <p className="text-xs text-gray-500">{employeeStates?.[employee.id]}{canEditEmployee&&!canEditEmployee(employee.id)?" · View only":""}</p>
                            </div>
                        </div>
                    ))}
                </div>

                {/* Timeline Columns for each day */}
                {weekDates.map(date => (
                    <div key={date.toISOString()} className="w-96 flex-shrink-0">
                        {/* Day Header */}
                        <div className="h-12 flex flex-col items-center justify-center border-b border-r dark:border-gray-700">
                            <p className="font-semibold text-gray-900 dark:text-white">{date.toLocaleDateString('en-US', { weekday: 'short' })}</p>
                            <p className="text-lg font-bold text-gray-900 dark:text-white">{date.getDate()}</p><HolidayDate date={dateKey(date)}/>
                        </div>
                        {/* Hour Header */}
                        <div className="h-8 flex border-b border-r dark:border-gray-700 text-xs text-gray-500">
                            {hours.map(hour => (
                                <div key={hour} className="flex-1 text-center border-l dark:border-gray-700 pt-1">
                                    {hour % 2 === 0 ? hour.toString().padStart(2, '0') : ''}
                                </div>
                            ))}
                        </div>

                        {/* Shift Rows */}
                        {employees.map(employee => {
                            const workDate=dateKey(date);
                            const employed=(!employee.dateHired||dateKey(employee.dateHired)<=workDate)&&(!employee.endDate||dateKey(employee.endDate)>=workDate);
                            if(!employed)return <div key={employee.id} className="h-28 border-b border-r bg-slate-100 p-3 text-xs text-slate-500 dark:bg-slate-900">Outside employment dates</div>;
                            const isEditable=globalEditable&&(canEditEmployee?.(employee.id)??true);
                            const assignment = assignments.find(a => a.employeeId === employee.id && new Date(a.date).toDateString() === date.toDateString());
                            const leave=leaveForDay(leaves,employee.id,date);
                            const ds=dayStatuses.find(s=>s.employee_id===employee.id&&s.work_date===dateKey(date));
                            const template = assignment ? templates.find(t => t.id === assignment.shiftTemplateId) : null;
                            
                            return (
                                <div 
                                    key={employee.id}
                                    onDragOver={e=>{if(isEditable)e.preventDefault();}} onDrop={e=>{e.preventDefault();const tag=e.dataTransfer.getData('application/x-tng-status') as DayTag;if(isEditable&&statusPresets.some(s=>s.tag===tag))onStatus(employee,date,tag);}}
                                    className={`h-28 relative border-b border-r dark:border-gray-700 bg-gray-50 dark:bg-slate-800/50 ${isEditable ? 'cursor-pointer hover:bg-gray-100 dark:hover:bg-slate-700/50' : ''}`}
                                    onClick={isEditable ? () => onOpenDrawer(employee, date) : undefined}
                                >
                                    {(leave||ds?.tag)&&<div className={`absolute inset-x-2 top-1 bottom-10 overflow-auto z-10 rounded p-2 text-xs ${leave?'bg-green-100 text-green-900':statusPresets.find(p=>p.tag===ds?.tag)?.color}`}><b>{leave?leaveLabel(leave):statusPresets.find(p=>p.tag===ds?.tag)?.label}</b>{template&&<p>{scheduleLabel(template)}</p>}{!leave&&isEditable&&<button className="ml-2 underline" onClick={e=>{e.stopPropagation();onStatus(employee,date,null);}}>Restore shift</button>}</div>}
                                    <div className="absolute right-1 top-0 z-20 max-w-56" onClick={e=>e.stopPropagation()}><AttendanceIssueBadges rows={attendance.rows} employee={employee.id} date={dateKey(date)}/></div>
                                    <div className="absolute bottom-0 inset-x-0 z-20 max-h-10 overflow-auto"><DutyTag employee={employee.id} date={dateKey(date)}/><ApprovedBadges employee={employee.id} date={dateKey(date)}/></div>
                                    {/* Hour grid lines */}
                                    {hours.slice(1).map(hour => (
                                        <div key={hour} className="absolute h-full border-l border-dashed border-gray-200 dark:border-gray-700" style={{ left: `${(hour / 24) * 100}%` }}></div>
                                    ))}
                                    {!template&&!leave&&!ds?.tag && <span className="absolute top-5 left-3 text-xs text-amber-700">Missing Schedule</span>}
                                    {!leave&&!ds?.tag&&template && (
                                        <div 
                                            className={`absolute top-2 bottom-10 rounded-md flex items-center px-2 text-xs font-bold overflow-hidden ${shiftColorClasses[template.color]} ${isEditable ? 'cursor-pointer' : 'cursor-default'}`} 
                                            style={getShiftStyle(template)} title={`${template.name} · ${scheduleLabel(template)}`}
                                        >
                                            <span className="truncate">{template.name}<br/>{scheduleLabel(template)}</span>
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                ))}
            </div>
        </div>
    );
};

export default TimelineView;
