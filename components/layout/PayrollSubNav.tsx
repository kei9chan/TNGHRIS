import React from 'react';
import {Link,useLocation,useNavigate} from 'react-router-dom';
import {usePermissions} from '../../hooks/usePermissions';
import {useAuth} from '../../hooks/useAuth';
import {NAV_LINKS} from '../../constants';
import {payrollGroups,payrollGroupFor} from '../../modules/payroll/workspace';
export default function PayrollSubNav(){
 const {can}=usePermissions();const {user}=useAuth();const location=useLocation();const navigate=useNavigate();
 const links=(NAV_LINKS.find(l=>l.name==='Payroll')?.children||[]).filter(l=>(!l.visibilityRoles?.length||l.visibilityRoles.some(r=>user?.role===r||user?.roles?.includes(r)))&&l.requiredPermission&&can(l.requiredPermission.resource,l.requiredPermission.permission));
 if(!links.length)return null;
 // The kiosk is a separate document. Keep it out of the in-app screen selector.
 const kiosk=links.find(l=>l.path==='/punch-station/');
 const screens=links.filter(l=>l!==kiosk);
 const current=screens.find(l=>location.pathname===l.path||location.pathname.startsWith(l.path+'/'));
 const active=location.pathname==='/payroll/schedule-requests'?'Schedule Builder':location.pathname==='/payroll/home'?'Run Payroll':current?payrollGroupFor(current.name):'Run Payroll';
 const groups=payrollGroups.map(g=>({...g,links:screens.filter(l=>payrollGroupFor(l.name)===g.name).sort((a,b)=>g.names.length?g.names.indexOf(a.name)-g.names.indexOf(b.name):0)})).filter(g=>g.name==='Payroll Home'||g.name==='Schedule Builder'||g.links.length);
 const detail=groups.find(g=>g.name===active);
 return <div className="border-b bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900 sm:px-6"><nav aria-label="Payroll sections" className="flex flex-wrap gap-2">{groups.map(g=><Link key={g.name} to={g.name==='Overview'?'/payroll/overview?view=overview':g.name==='Payroll Home'||g.name==='Schedule Builder'?g.path:g.links.find(l=>l.path===g.path)?.path||g.links[0].path} className={`min-h-11 rounded-lg px-4 py-3 text-sm font-semibold ${active===g.name&&!current?.path.startsWith('/payroll/punch-')?'bg-violet-600 text-white':'text-slate-600 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'}`} aria-current={active===g.name&&!current?.path.startsWith('/payroll/punch-')?'page':undefined}>{g.name}</Link>)}
 {kiosk&&<a href={kiosk.path} className="min-h-11 rounded-lg px-4 py-3 text-sm font-semibold text-violet-700 dark:text-violet-200 hover:bg-violet-100 dark:hover:bg-violet-950">{kiosk.name}</a>}
 {screens.filter(l=>l.path==='/payroll/punch-station'||l.path==='/payroll/punch-review').map(l=><Link key={l.path} to={l.path} className={'min-h-11 rounded-lg px-4 py-3 text-sm font-semibold '+(current?.path===l.path?'bg-violet-600 text-white':'text-violet-700 dark:text-violet-200 hover:bg-violet-100 dark:hover:bg-violet-950')} aria-current={current?.path===l.path?'page':undefined}>{l.name}</Link>)}</nav>
 {active==='Schedule Builder'&&detail&&<div className="mt-3 flex flex-wrap gap-2 border-t pt-3 dark:border-slate-700">{detail.links.map(link=><Link key={link.path} to={link.path} className={`min-h-11 rounded-lg border px-4 py-3 text-sm font-semibold ${current?.path===link.path?'border-violet-600 bg-violet-50 text-violet-800 dark:bg-violet-950/40 dark:text-violet-200':'border-slate-200 dark:border-slate-700'}`}>{link.name}</Link>)}</div>}
 {active!=='Overview'&&active!=='Payroll Home'&&active!=='Schedule Builder'&&location.pathname!=='/payroll/run'&&detail&&<div className="mt-3 flex flex-wrap items-center gap-3 border-t pt-3 dark:border-slate-700"><label className="text-sm font-medium" htmlFor="payroll-screen">{active}</label><select id="payroll-screen" className="min-h-11 max-w-full rounded-lg border bg-transparent px-3 dark:border-slate-600" value={current?.path||''} onChange={e=>navigate(e.target.value)}>{detail.links.map(l=><option key={l.path} value={l.path}>{l.path==='/payroll/attendance-readiness'?'Timekeeping Review':l.name}</option>)}</select>{!location.pathname.startsWith('/payroll/punch-')&&<Link to="/payroll/run" className="text-sm text-violet-600 dark:text-violet-300">Change business unit / cutoff →</Link>}</div>}
 </div>;
}

