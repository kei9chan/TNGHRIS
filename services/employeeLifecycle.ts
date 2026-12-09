import { supabase } from './supabaseClient';

export const classifications = ['Full-Time','Part-Time','Consultant','Seasonal','Project-Based'] as const;
export const manilaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export async function lifecycle<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export type DirectoryRow = {
  id: string; employee_id: string; name: string; business_unit: string; location: string; department: string;
  position: string; classification: string; employment_status: string; date_hired: string; record_status: string;
};
export async function exportEmployees(matches: (row: DirectoryRow) => boolean) {
  const rows = (await lifecycle<DirectoryRow[]>('employee_classification_directory', {p_export:true})).filter(matches);
  const {default: ExcelJS} = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Employee masterlist', {views:[{state:'frozen', ySplit:1}]});
  const columns = [
    ['Employee ID','employee_id'], ['Employee Name','name'], ['Business Unit / Company','business_unit'],
    ['Branch / Location','location'], ['Department','department'], ['Position','position'],
    ['Employee Classification','classification'], ['Employment Status','employment_status'], ['Date Hired','date_hired'],
    ['Employee Record Status','record_status']
  ] as const;
  sheet.columns = columns.map(([header,key]) => ({header,key,width:Math.max(21,header.length+4)}));
  rows.forEach(row => sheet.addRow(columns.map(([,key]) => row[key] ?? '')));
  sheet.getRow(1).font = {bold:true}; sheet.autoFilter = 'A1:J1';
  const url = URL.createObjectURL(new Blob([await workbook.xlsx.writeBuffer() as ArrayBuffer], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const anchor = document.createElement('a'); anchor.href=url; anchor.download='Employee-masterlist-'+manilaToday()+'.xlsx'; anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
