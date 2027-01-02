// Only literal text and these styles cross the editor/HRIS/Telegram boundary.
const styles=['bold','italic','underline'] as const;
type Style=typeof styles[number];
type Attr=Partial<Record<Style,true>> & {list?:'ordered'|'bullet'};
type Op={insert:string;attributes?:Attr};
export type Entity={type:Style;offset:number;length:number};

export function cleanOps(body:string,value:unknown):Op[]{
 const fallback=[{insert:body+'\n'}];
 if(!Array.isArray(value)||value.length>body.length+1||
   !value.every(o=>typeof o?.insert==='string'&&o.insert.length)||
   value.map(o=>o.insert).join('')!==body+'\n')return fallback;
 return value.map(o=>{
  const attributes:Attr={};
  for(const key of styles)if(o.attributes?.[key]===true)attributes[key]=true;
  const list=o.attributes?.list;
  if((list==='ordered'||list==='bullet')&&/^\n+$/.test(o.insert))attributes.list=list;
  return {insert:o.insert,attributes};
 });
}

function messageParts(body:string,value:unknown){
 const parts:Op[]=[];
 let line:Op[]=[],number=0;
 for(const op of cleanOps(body,value)){
  const segments=op.insert.split('\n');
  segments.forEach((insert,i)=>{
   if(i){
    const list=op.attributes?.list;
    number=list==='ordered'?number+1:0;
    if(list)parts.push({insert:number?number+'. ':'• '});
    parts.push(...line,{insert:'\n'});
    line=[];
   }
   if(insert)line.push({insert,attributes:op.attributes});
  });
 }
 parts.pop();
 return parts;
}

export function presentation(n:{employer?:string|null;title?:string;message?:string;category?:string;kind?:string;rsvp_deadline?:string|null;starts_at?:string|null;venue?:string;paid?:boolean;audience?:string;formatting?:unknown}){
 const parts:Op[]=[];
 const add=(insert:string,bold=false)=>parts.push({insert,attributes:bold?{bold:true}:{}});
 if(n.employer){
  add(n.employer,true);
  add('\nHuman Resources\n\n');
 }
 if(n.audience&&n.audience!=='initial')add('Reminder\n',true);
 add(n.title||'Announcement title',true);
 if(n.category&&!['company meeting','general announcement',n.title?.trim().toLowerCase()].includes(n.category.trim().toLowerCase()))add('\n'+n.category);
 if(n.kind==='meeting'){
  const date=new Date(n.starts_at||''),timeZone='Asia/Manila';
  if(Number.isFinite(date.getTime())){
   add('\n\n📅  ');
   add(date.toLocaleDateString('en-GB',{timeZone,weekday:'long',day:'numeric',month:'long',year:'numeric'}),true);
   add('\n🕒  ');
   add(date.toLocaleTimeString('en-US',{timeZone,hour:'numeric',minute:'2-digit',hour12:true})+' · Manila time',true);
  }else add('\n\n📅  Date and time');
  add('\n📍  Venue · ');add(n.venue||'Venue',true);
  if(n.paid)add('\nPaid meeting time',true);
 }
 add('\n\n');
 const body=n.message||'';
 const content=messageParts(body,n.formatting);
 // Bound pathological list expansion and keep the complete original message.
 const size=(ops:Op[])=>ops.reduce((a,v)=>a+v.insert.length,0);
 if(size(parts)+size(content)>3880)add(body);
 else parts.push(...content);
 if(n.kind==='meeting'&&n.rsvp_deadline){
  const deadline=new Date(n.rsvp_deadline);
  if(Number.isFinite(deadline.getTime())){
   const timeZone='Asia/Manila';
   const day=deadline.toLocaleDateString('en-US',{timeZone,weekday:'long',month:'long',day:'numeric',year:'numeric'});
   const time=deadline.toLocaleTimeString('en-US',{timeZone,hour:'numeric',minute:'2-digit',hour12:true});
   add('\n\n⏰  ');
   add('RSVP by '+day+' at '+time+' · Manila time',true);
  }
 }
 let text='';
 const entities:Entity[]=[];
 for(const part of parts){
  for(const type of styles){
   if(part.attributes?.[type]&&entities.length<95)entities.push({type,offset:text.length,length:part.insert.length});
  }
  text+=part.insert;
 }
 return {text,entities,parts};
}

// One source for the staff preview and the private bot. No title, names or file URLs.
export function privateNotice(employer:string,sample=false){
 const heading='🔴 URGENT HR NOTICE';
 const message="Following today's company meeting, please open and review your official document immediately. Download and retain a copy for your records.";
 const help='If you experience any difficulty accessing your document, contact HR immediately.';
 const prefix=sample?'TEST ONLY — Sample message. No action required.\n\n':'';
 const text=prefix+employer+'\n\n'+heading+'\n\n'+message+'\n\n'+help;
 const entities:Entity[]=[{type:'bold',offset:prefix.length,length:employer.length},
  {type:'bold',offset:prefix.length+employer.length+2,length:heading.length}];
 return {text,entities,heading,message,help,button:'Open Document Now'};
}
