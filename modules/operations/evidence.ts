import {supabase} from '../../services/supabaseClient';
import {operationsRpc} from './service';
export {compressEvidencePhoto} from '../../utils/compressEvidencePhoto';
export async function uploadEvidence(item:string,file:File){
 const reservation=await operationsRpc<{id:string;path:string}>('ops_prepare_evidence',{p_item:item,p_bytes:file.size});
 try{const {error}=await supabase.storage.from('ops-evidence').upload(reservation.path,file,{contentType:'image/jpeg',cacheControl:'0',upsert:false});if(error)throw new Error(error.message);await operationsRpc('ops_finish_evidence',{p_id:reservation.id});}
 catch(e){try{await operationsRpc('ops_remove_evidence',{p_id:reservation.id,p_note:'Upload failed; discard reservation'});}catch{}throw e;}
}
export async function downloadEvidence(path:string):Promise<string>{const {data,error}=await supabase.storage.from('ops-evidence').download(path);if(error||!data)throw new Error(error?.message||'Photo unavailable or expired.');return URL.createObjectURL(data);}
