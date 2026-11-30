const usage='Use /report86@TNGHRIS_BOT AM CLEAR, or /report86@TNGHRIS_BOT AM followed by one line per item: Item | Reason | YYYY-MM-DD HH:MM. Times are Philippine time.';
const eta=(raw:string)=>{
 const m=raw.trim().match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
 if(!m)throw new Error('ETA must use YYYY-MM-DD HH:MM in Philippine time.');
 const value=`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`;
 const date=new Date(value);
 if(!Number.isFinite(date.getTime())||new Date(date.getTime()+8*3600000).toISOString().slice(0,16)!==value.slice(0,16))throw new Error('Enter a valid Philippine date and time.');
 return value;
};
export function stock86Update(body:any):Record<string,unknown>|null {
 const m=body?.message;
 if(!m||!['group','supergroup'].includes(m.chat?.type)||!Number.isSafeInteger(m.chat?.id)||m.chat.id>=0||!Number.isSafeInteger(m.from?.id)||m.from.id<=0||m.from.is_bot||m.sender_chat||m.forward_origin||m.via_bot||!Number.isSafeInteger(body.update_id)||!Number.isSafeInteger(m.message_id)||!Number.isSafeInteger(m.date)||typeof m.text!=='string')return null;
 const match=m.text.trim().match(/^\/(setup86|report86|eta86|available86|status86|help86|pause86)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i);
 if(!match||(match[2]&&match[2].toLowerCase()!=='tnghris_bot'))return null;
 const commands:Record<string,string>={setup86:'setup',report86:'report',eta86:'eta',available86:'available',status86:'status',help86:'help',pause86:'pause'};
 const p:Record<string,unknown>={chat_id:String(m.chat.id),chat_title:m.chat.title,update_id:body.update_id,sender_id:String(m.from.id),message_id:m.message_id,sent_at:new Date(m.date*1000).toISOString(),command:commands[match[1].toLowerCase()]};
 const input=(match[3]||'').trim();
 try{
  if(p.command==='setup')p.venue=input;
  else if(p.command==='report'){
   const report=input.match(/^(AM|PM)(?:\s+([\s\S]*))?$/i);
   if(!report||!report[2])throw new Error(usage);
   p.slot=report[1].toUpperCase();
   if(report[2].trim().toUpperCase()==='CLEAR')p.items=[];
   else {
    const lines=report[2].split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(lines.length>20)throw new Error('Maximum 20 items per report.');
    const names=new Set<string>();
    p.items=lines.map(line=>{
     const parts=line.split('|').map(s=>s.trim());
     if(parts.length!==3||parts[0].length<2||parts[0].length>100||parts[1].length<3||parts[1].length>500)throw new Error(usage);
     const key=parts[0].toLowerCase();if(names.has(key))throw new Error('List each item only once in a report.');names.add(key);
     return {name:parts[0],reason:parts[1],eta:eta(parts[2])};
    });
   }
  }else if(p.command==='eta'||p.command==='available'){
   const parts=input.split('|').map(s=>s.trim());
   if(!/^#?\d{1,15}$/.test(parts[0])||parts.length!==(p.command==='eta'?3:2))throw new Error(p.command==='eta'?'Use /eta86 item-ID | YYYY-MM-DD HH:MM | Reason':'Use /available86 item-ID | Resolution');
   p.item_id=parts[0].replace('#','');p.reason=parts.at(-1);
   if(p.command==='eta')p.eta=eta(parts[1]);
   if(String(p.reason).length<3||String(p.reason).length>500)throw new Error('Add a reason or resolution of 3–500 characters.');
  }else if(input)throw new Error('Send this command without additional text.');
 }catch(e){p.error=(e as Error).message;}
 return p;
}
