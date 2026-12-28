import {isInLeavePeriod} from '../../utils/leaveDates';
import {supabase} from '../../services/supabaseClient';
import {parseLocalCalendarDate,toLocalCalendarDate} from '../../utils/calendarDate';

import React, { useState, useMemo } from 'react';
import { LeaveRequest, User } from '../../types';
import Button from '../ui/Button';

interface LeaveCalendarProps {
    leaves: LeaveRequest[]; // Expected to be only APPROVED leaves relevant to the context
    currentUser: User;
    leaveTypes?: {id:string;name:string}[];
    employees?: User[]; // Needed to map IDs to names if not present in LeaveRequest (though mock has employeeName)
}

// Icons
const ChevronLeftIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" /></svg>;
const ChevronRightIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" /></svg>;

const LeaveCalendar: React.FC<LeaveCalendarProps> = ({ leaves, currentUser, leaveTypes=[] }) => {
    const [currentDate, setCurrentDate] = useState(new Date());

    type Entry = {id:string; employeeName:string; mine:boolean; offset:boolean; startDate:Date; endDate:Date};
    const monthKey = toLocalCalendarDate(new Date(currentDate.getFullYear(),currentDate.getMonth(),1));
    const key = currentUser.id + ':' + monthKey;
    const [team,setTeam] = useState<{key:string; rows:Entry[]; failed?:boolean}>();
    const [retry,setRetry] = useState(0);
    React.useEffect(()=>{
        let active=true, sequence=0;
        async function load(){
            const request=++sequence;
            try {
                const {data,error}=await supabase.rpc('my_team_leave_calendar',{p_month:monthKey});
                if(error) throw error;
                const rows=(data||[]).map((row:any)=>({
                    id:row.request_id, employeeName:row.display_name, mine:false, offset:row.is_offset,
                    startDate:parseLocalCalendarDate(row.starts), endDate:parseLocalCalendarDate(row.ends)
                }));
                if(active && sequence===request) setTeam({key,rows});
            } catch {
                if(active && sequence===request) setTeam({key,rows:[],failed:true});
            }
        }
        void load();
        window.addEventListener('focus',load);
        return ()=>{active=false;window.removeEventListener('focus',load);};
    },[key,monthKey,retry]);
    const entries=new Map<string,Entry>();
    for(const leave of leaves) entries.set(leave.id,{
        id:leave.id,employeeName:leave.employeeName||'Team member',mine:leave.employeeId===currentUser.id,
        offset:leaveTypes.some(t=>t.id===leave.leaveTypeId && /offset/i.test(t.name)),
        startDate:leave.startDate,endDate:leave.endDate
    });
    if(team?.key===key) for(const row of team.rows) entries.set(row.id,row);

    const getMonthData = useMemo(() => {
        const year = currentDate.getFullYear();
        const month = currentDate.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        
        const daysInMonth = lastDay.getDate();
        const startingDayOfWeek = firstDay.getDay(); // 0 (Sun) to 6 (Sat)

        const calendarDays: (Date | null)[] = [];
        
        // Pad empty days at start
        for (let i = 0; i < startingDayOfWeek; i++) {
            calendarDays.push(null);
        }
        
        // Fill actual days
        for (let i = 1; i <= daysInMonth; i++) {
            calendarDays.push(new Date(year, month, i));
        }

        return { year, month, calendarDays };
    }, [currentDate]);

    const handlePrevMonth = () => {
        setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
    };

    const handleNextMonth = () => {
        setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
    };

    const handleToday = () => {
        setCurrentDate(new Date());
    };

    const isSameDate = (d1: Date, d2: Date) => {
        return d1.getFullYear() === d2.getFullYear() &&
               d1.getMonth() === d2.getMonth() &&
               d1.getDate() === d2.getDate();
    };

    const getLeavesForDay = (date: Date) => {
        return Array.from(entries.values()).filter(leave => isInLeavePeriod(date, leave.startDate, leave.endDate));
    };

    const weekDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const monthName = currentDate.toLocaleString('default', { month: 'long' });

    return (
        <div className="bg-white dark:bg-slate-800 rounded-lg shadow overflow-x-auto">
            {team?.key!==key ? <p role="status" className="p-2 text-sm">Checking team availability…</p> :
             team.failed && <p role="alert" className="p-2 text-sm">Team calendar may be incomplete. <button type="button" className="underline" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-slate-700">
                <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center">
                    <span className="mr-2">📅</span> {monthName} {getMonthData.year}
                </h2>
                <div className="flex space-x-2">
                    <Button variant="secondary" size="sm" onClick={handlePrevMonth}><ChevronLeftIcon/></Button>
                    <Button variant="secondary" size="sm" onClick={handleToday}>Today</Button>
                    <Button variant="secondary" size="sm" onClick={handleNextMonth}><ChevronRightIcon/></Button>
                </div>
            </div>

            {/* Calendar Grid */}
            <div className="grid min-w-[770px] grid-cols-7 border-b border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900/50">
                {weekDays.map(day => (
                    <div key={day} className="py-2 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                        {day}
                    </div>
                ))}
            </div>
            
            <div className="grid min-w-[770px] grid-cols-7 auto-rows-fr bg-gray-200 dark:bg-slate-700 gap-px border-b border-gray-200 dark:border-slate-700">
                {getMonthData.calendarDays.map((day, index) => {
                    if (!day) {
                        return <div key={`empty-${index}`} className="bg-white dark:bg-slate-800 min-h-[100px]"></div>;
                    }

                    const dayLeaves = getLeavesForDay(day);
                    const isToday = isSameDate(day, new Date());

                    return (
                        <div key={toLocalCalendarDate(day)} data-date={toLocalCalendarDate(day)} className={`bg-white dark:bg-slate-800 min-h-[100px] p-2 relative hover:bg-gray-50 dark:hover:bg-slate-700/50 transition-colors`}>
                            <div className="flex justify-between items-start">
                                <span className={`text-sm font-medium w-7 h-7 flex items-center justify-center rounded-full ${isToday ? 'bg-indigo-600 text-white' : 'text-gray-700 dark:text-gray-300'}`}>
                                    {day.getDate()}
                                </span>
                            </div>
                            
                            <div className="mt-1 space-y-1 overflow-y-auto max-h-[80px] custom-scrollbar">
                                {dayLeaves.map(leave => {
                                    const isMyLeave = leave.mine;
                                    const label = (isMyLeave ? 'Me' : leave.employeeName) + (leave.offset ? ' · Offset' : ' · Leave');
                                    return (
                                        <div 
                                            key={leave.id} 
                                            className={`text-xs px-2 py-1 rounded break-words shadow-sm border-l-2 ${
                                                isMyLeave 
                                                ? 'bg-green-100 text-green-800 border-green-500 dark:bg-green-900/30 dark:text-green-200' 
                                                : 'bg-blue-100 text-blue-800 border-blue-500 dark:bg-blue-900/30 dark:text-blue-200'
                                            }`}
                                            title={label}
                                        >
                                            {label}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    );
                })}
            </div>
            
            {/* Legend */}
            <div className="p-4 bg-gray-50 dark:bg-slate-900/30 flex gap-4 text-xs text-gray-600 dark:text-gray-400">
                <div className="flex items-center">
                    <span className="w-3 h-3 rounded-sm bg-green-100 border border-green-500 mr-2"></span>
                    My approved time off
                </div>
                <div className="flex items-center">
                    <span className="w-3 h-3 rounded-sm bg-blue-100 border border-blue-500 mr-2"></span>
                    Team approved time off
                </div>
            </div>
        </div>
    );
};

export default LeaveCalendar;
