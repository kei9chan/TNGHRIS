import { createHash } from 'node:crypto';
import { pushClient } from './phonePush.js';
import { serviceClient } from './approvalEmail.js';

const bucket='theft-evidence';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function headerMatches(b:Buffer,mime:string) {
  if(mime==='image/jpeg')return b[0]===255&&b[1]===216&&b[2]===255;
  if(mime==='application/pdf')return b.toString('ascii',0,5)==='%PDF-';
  if(mime==='video/webm')return b.subarray(0,4).toString('hex')==='1a45dfa3';
  return ['ftyp','moov','mdat','wide','free'].includes(b.toString('ascii',4,8))&&b.length>=8;
}
export async function theftFiles(req:any,res:any) {
  const {action,id,report,code,mime,bytes,hashes,part,content}=req.body;
  const db=serviceClient();
  if(action==='files-download'){
    const token=String(req.headers.authorization||'');
    if(!uuid.test(id)||!uuid.test(report)||!/^Bearer [^ ]+$/.test(token))return res.status(403).json({error:'Sign in to review evidence.'});
    const actor=pushClient(token.slice(7));
    const result=await actor.rpc('theft_board_files',{p_report:report});
    const file=Array.isArray(result.data)&&result.data.find((f:any)=>f.id===id);
    if(!file)return res.status(403).json({error:'Evidence unavailable.'});
    const paths=Array.from({length:Math.ceil(file.bytes/3000000)},(_,i)=>id+'/'+i);
    const links=await db.storage.from(bucket).createSignedUrls(paths,1800);
    if(links.error)throw links.error;
    const byPath=new Map(links.data.map(row=>[row.path,row.signedUrl]));
    const urls=paths.map(path=>byPath.get(path));
    if(urls.some(url=>!url))throw Error();
    return res.json({urls});
  }
  const normalized=typeof code==='string'&&code.length<=100?code.replace(/[\s-]/g,'').toUpperCase():'';
  if(!/^[0-9A-F]{32}$/.test(normalized))return res.status(400).json({error:'Enter the private claim code.'});
  const command=action.slice(6);
  if(!['list','reserve','part','finish','discard'].includes(command) ||
    (['part','finish','discard'].includes(command)&&!uuid.test(id)))return res.status(400).json({error:'Invalid file request.'});
  if(command==='part'&&(!Number.isInteger(part)||typeof content!=='string'||content.length>4000000))return res.status(400).json({error:'Invalid file part.'});
  if(command==='reserve'&&(!Number.isInteger(bytes)||bytes<=0||bytes>500000000||!Array.isArray(hashes)||hashes.length!==Math.ceil(bytes/3000000)||
    hashes.some((h:unknown)=>typeof h!=='string'||!/^[a-f0-9]{64}$/.test(h))))return res.status(400).json({error:'Choose a supported file of up to 500 MB.'});
  const {data,error}=await db.rpc('theft_file_access',{p_digest:createHash('sha256').update(normalized).digest('hex'),p_action:command,
    ...(['finish','discard','part'].includes(command)?{p_id:id}:{}),...(command==='reserve'?{p_mime:mime,p_bytes:bytes,p_hashes:hashes}:{}),
    ...(command==='part'?{p_part:part}:{})});
  if(error){
    const errors:Record<string,[number,string]>={P0404:[404,'Claim or file unavailable.'],P0409:[409,'This claim is closed.'],
      P0429:[429,'Too many new files in a short period. Retry in ten minutes.'],P0413:[413,'This report has a 500 MB total limit. Remove an unfinished upload or choose a smaller file.'],
      P0422:[409,'Some parts are missing. Select the same file to resume.'],'22023':[400,'Choose a supported file within the size limit.']};
    if(!errors[error.code])throw Error();
    const [status,message]=errors[error.code];return res.status(status).json({error:message});
  }
  if(command==='part'&&!data.ready){
    const buffer=Buffer.from(content,'base64');
    if(buffer.length!==data.size||createHash('sha256').update(buffer).digest('hex')!==data.hash||
      (part===0&&!headerMatches(buffer,data.mime)))return res.status(400).json({error:'The file does not match its selected format or its contents changed.'});
    const upload=await db.storage.from(bucket).upload(id+'/'+part,buffer,{contentType:'application/octet-stream',upsert:false});
    if(upload.error && !['409','Duplicate','ResourceAlreadyExists'].includes(String((upload.error as any).statusCode||upload.error.name)))throw Error();
    return res.json({saved:true});
  }
  return res.json(data);
}
export async function cleanTheftFiles(db:ReturnType<typeof serviceClient>){
  const jobs=await db.rpc('theft_file_cleanup');
  if(jobs.error)throw jobs.error;
  for(const job of jobs.data){
    const paths=Array.from({length:job.parts},(_,i)=>job.id+'/'+i);
    const deletion=await db.storage.from(bucket).remove(paths);
    if(deletion.error)throw deletion.error;
    const done=await db.rpc('theft_file_cleanup',{p_done:job.id});
    if(done.error)throw done.error;
  }
}
