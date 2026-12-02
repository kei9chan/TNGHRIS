import {supabase} from '../../services/supabaseClient';
import {csvRows} from './model';
import type {InventoryDetail,InventoryWorkspace,InventoryUnit,InventoryInboxReport,InventoryInboxCharge} from './types';
async function rpc<T>(name:string,args:Record<string,unknown>):Promise<T>{const {data,error}=await supabase.rpc(name,args);if(error)throw new Error(error.message);return data as T;}
export const inventoryAccess=()=>rpc<{units:InventoryUnit[]}>('inventory_recon_access',{});
export const inventoryInbox=()=>rpc<{reports:InventoryInboxReport[];charges:InventoryInboxCharge[];total:number}>('inventory_recon_inbox',{});
export const inventoryWorkspace=(unit:string,from:string,to:string)=>rpc<InventoryWorkspace>('inventory_recon_workspace',{p_unit:unit||null,p_from:from,p_to:to});
export const inventoryDetail=(id:string)=>rpc<InventoryDetail>('inventory_recon_detail',{p_id:id});
export const inventoryAction=(action:string,id:string,version:number,payload:Record<string,unknown>={},request=crypto.randomUUID())=>rpc<{id:string;version:number;path?:string}>('inventory_recon_action',{p_action:action,p_id:id,p_version:version,p_payload:payload,p_request:request});

export async function readInventoryRows(file:File){
 if(file.size>10*1024*1024)throw new Error('Use a file no larger than 10 MB.');
 if(file.name.toLowerCase().endsWith('.csv'))return csvRows((await file.text()).replace(/^\uFEFF/,''));
 if(!file.name.toLowerCase().endsWith('.xlsx'))throw new Error('Choose CSV or XLSX to import rows. Attach PDF reports separately.');
 const {readImportWorkbook}=await import('../payroll/readImportWorkbook');const book=await readImportWorkbook(await file.arrayBuffer());
 const sheet=book.worksheets[0];if(!sheet)throw new Error('Workbook has no worksheet.');if(sheet.rowCount>501)throw new Error('Use at most 500 inventory rows.');
 const rows:string[][]=[];sheet.eachRow(row=>{const values:string[]=[];row.eachCell({includeEmpty:true},(cell,col)=>{if(cell.type===6)throw new Error('Replace formulas with checked values before importing.');values[col-1]=cell.text;});rows.push(values);});return rows;
}

export async function uploadInventoryEvidence(report:InventoryDetail,file:File,kind:'report'|'support'){
 const ext=file.name.toLowerCase().split('.').pop();const mime:Record<string,string>={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',csv:'text/csv',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 if(!ext||!mime[ext]||file.size<1||file.size>10485760)throw new Error('Use PDF, XLSX, CSV, PNG or JPEG up to 10 MB.');
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('');
 const reserved=await inventoryAction('reserve_file',report.id,report.version,{kind,name:file.name,mime:mime[ext],bytes:file.size,sha256:hash});
 const {error}=await supabase.storage.from('inventory-recon-private').upload(reserved.path!,file,{contentType:mime[ext],upsert:false});
 // If upload succeeded but its response was lost, retrying the same file resumes the reservation.
 // Finalization checks the immutable stored object's size; it never accepts an unuploaded file.
 try{await inventoryAction('finish_file',report.id,report.version,{evidence_id:reserved.id});}
 catch(finishError){throw new Error(error?.message || (finishError as Error).message);}
}
export async function openInventoryEvidence(path:string){
 const tab=window.open('','_blank');if(tab)tab.opener=null;
 const {data,error}=await supabase.storage.from('inventory-recon-private').createSignedUrl(path,60);
 if(error){tab?.close();throw new Error(error.message);}if(tab)tab.location.href=data.signedUrl;else throw new Error('Allow pop-ups to open the protected document.');
}
