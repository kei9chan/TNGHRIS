import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {operationsRpc} from './service';
import {buttonClass} from './ui';
type Item={id:string;mime:string;bytes:number};
const extensions:Record<string,string>={'image/jpeg':'jpg','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm','application/pdf':'pdf'};
export default function TheftEvidenceFiles({report,revision}:{key?:React.Key;report:string;revision:number}){
  const [files,setFiles]=useState<Item[]>([]),[error,setError]=useState(''),[status,setStatus]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>{let active=true;setError('');
    operationsRpc<Item[]>('theft_board_files',{p_report:report}).then(rows=>{if(active)setFiles(rows);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};
  },[report,revision,reload]);
  async function download(file:Item,index:number){
    setStatus('Preparing download…');setError('');
    try{
      const {data}=await supabase.auth.getSession();
      const res=await fetch('/api/report-theft',{method:'POST',cache:'no-store',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session?.access_token},
        body:JSON.stringify({action:'files-download',report,id:file.id})});
      if(!res.ok)throw Error('Could not open this attachment. Refresh and retry.');
      const {urls}=await res.json();const parts:Blob[]=[];
      for(const [i,url] of urls.entries()){
        setStatus('Downloading file '+(index+1)+' · part '+(i+1)+' of '+urls.length);
        const part=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
        if(!part.ok)throw Error('Download interrupted. Retry to download the complete file.');
        parts.push(await part.blob());
      }
      const blob=new Blob(parts,{type:file.mime});
      if(blob.size!==file.bytes)throw Error('Incomplete download. Please retry.');
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Evidence-'+(index+1)+'.'+extensions[file.mime];a.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch(e){setError((e as Error).message);}finally{setStatus('');}
  }
  return <section><h4 className="font-semibold">Evidence files</h4>
    {files.map((f,i)=><button key={f.id} type="button" className={buttonClass} disabled={!!status} onClick={()=>download(f,i)}>Download file {i+1} · {extensions[f.mime].toUpperCase()} · {(f.bytes/1000000).toLocaleString(undefined,{maximumFractionDigits:2})} MB</button>)}
    {!files.length&&!error&&<p className="text-sm">No completed file uploads.</p>}
    <button type="button" className={buttonClass} onClick={()=>setReload(n=>n+1)}>Refresh files</button>
    {status&&<p role="status">{status}</p>}{error&&<p role="alert">{error}</p>}</section>;
}
