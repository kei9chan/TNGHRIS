import type { Workbook } from 'exceljs';
import type { User } from '../../types';
import { formatDateOnly } from '../../services/employeeProfile';

export const fields = [
  ['Date of birth','birth_date'], ['Hire date','date_hired'], ['TIN','tin'], ['SSS number','sss_no'],
  ['PhilHealth number','philhealth_no'], ['Pag-IBIG MID','pagibig_no'],
] as const;
export const protectedKeys: Record<string,string> = {tin:'tin',sss_no:'sss',philhealth_no:'philhealth',pagibig_no:'pagibig'};
const normalize = (v:string) => v.trim().toLowerCase().replace(/\s+/g,' ');
const codeKey = (v:string) => normalize(v).replace(/[ -]/g,'');
export type Column = {column:number; values:Record<string,string>; invalid:string[]};
export function readProfiles(book:Workbook):Column[] {
  const sheet=book.getWorksheet('01 Profiles');
  if (!sheet || sheet.getCell('A1').text.trim() !== 'Field') throw Error('Choose the HR completion workbook with its original 01 Profiles tab.');
  const used=new Set<string>(['Employee ID','Legal full name','Business unit','Government ID verification',...fields.map(([label])=>label)]);
  const columns=new Map<number,Column>(), labels=new Set<string>();
  sheet.eachRow((row,n)=>{
    if(n===1)return;
    const label=row.getCell(1).text.trim(); if(!label)return;
    if(labels.has(label))throw Error('Duplicate field in 01 Profiles: '+label); labels.add(label);
    row.eachCell((cell,i)=>{
      if(i<5 || cell.value==null || cell.value==='')return;
      const col=columns.get(i) || {column:i,values:{} as Record<string,string>,invalid:[] as string[]};
      columns.set(i,col);
      if(!used.has(label)){col.invalid.push('Other profile field');return;} // Do not retain bank or policy values.
      const v=cell.value;
      if(typeof v==='string'){if(v.trim()) col.values[label]=v.trim();}
      else if(v instanceof Date && ['Date of birth','Hire date','Separation date'].includes(label))col.values[label]=v.toISOString().slice(0,10);
      else col.invalid.push(label); // Never coerce numeric identifiers or cached formulas.
    });
  });
  for(const label of ['Employee ID','Legal full name','Business unit'])if(!labels.has(label))throw Error('Missing profile field: '+label);
  return [...columns.values()].filter(c=>(Object.keys(c.values).length||c.invalid.length)&&! /^(EX|EXAMPLE|DEMO)-/i.test(c.values['Employee ID']||''));
}
export function matchProfile(row:Column, rows:Column[], users:User[]){
  const v=row.values,code=codeKey(v['Employee ID']||'');
  if(!code)return {issue:'Employee ID is missing or is not text.'};
  if(rows.filter(c=>codeKey(c.values['Employee ID']||'')===code).length!==1)return {issue:'Employee ID occurs more than once in the workbook.'};
  const matches=users.filter(u=>codeKey(u.employeeId||'')===code && u.status==='Active' && !u.isDuplicate);
  if(matches.length!==1)return {issue:'No unique active employee in your scope matches this code.'};
  const user=matches[0];
  if(!v['Legal full name']||!v['Business unit']||normalize(v['Legal full name'])!==normalize(user.name)||normalize(v['Business unit'])!==normalize(user.businessUnit||''))return {issue:'Check legal name and business unit against the employee directory.'};
  return {user};
}
export function planFields(row:Column,u:User,allowed:(key:string)=>boolean){
  const current:Record<string,string>={birth_date:formatDateOnly(u.birthDate)||'',date_hired:formatDateOnly(u.dateHired)||'',tin:u.tin||'',sss_no:u.sssNo||'',philhealth_no:u.philhealthNo||'',pagibig_no:u.pagibigNo||''};
  return fields.map(([label,key])=>{
    const value=row.values[label]||'',old=current[key].trim(),date=key==='birth_date'||key==='date_hired';
    const digits=value.replace(/[ -]/g,'');
    const valid=date?/^\d{4}-\d{2}-\d{2}$/.test(value)&&!isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value&&value<=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Manila'}):
      /^[0-9 -]+$/.test(value)&&(key==='tin'?[9,12].includes(digits.length):digits.length===(key==='sss_no'?10:12))&&!/^0+$/.test(digits);
    const status=!allowed(key)?'Restricted':row.invalid.includes(label)?'Use plain text or a date':!value?'Not supplied':!valid?'Check format':old?(date?old===value:old.replace(/[ -]/g,'')===digits)?'Already matches':'Different — review in profile':!date && normalize(row.values['Government ID verification']||'')!=='verified'?'Verify against supporting record':'Ready to fill';
    return {key,label,value,status};
  });
}
