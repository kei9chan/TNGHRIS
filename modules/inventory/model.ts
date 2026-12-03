import type {InventoryItem,InventoryReport} from './types';

export const money = (value:number|string) => new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(value)||0);
export const manilaDate = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const blankItem = ():InventoryItem => ({code:'',name:'',uom:'bottle',category:'',book:'0',counted:'0',cost:'0',correction:'0',reason:''});
// Integer arithmetic keeps import previews aligned with the database's NUMERIC calculations.
const scaled=(value:string,places:number):bigint => {
 const normalized=value.trim();
 if(!new RegExp('^[0-9]{1,9}(\\.[0-9]{1,'+places+'})?$').test(normalized))throw new Error('Use non-negative numbers with up to '+places+' decimal places.');
 const [whole,fraction='']=normalized.split('.');return BigInt(whole)*10n**BigInt(places)+BigInt(fraction.padEnd(places,'0'));
};
export function itemAmounts(item:InventoryItem){
 const book=scaled(item.book,3),counted=scaled(item.counted,3),cost=scaled(item.cost,2),correction=scaled(item.correction||'0',2);
 const difference=book-counted;const amount=((difference<0n?-difference:difference)*cost+500n)/1000n;
 const shortage=difference>0n?amount:0n,overage=difference<0n?amount:0n;
 if(correction>shortage)throw new Error('Correction exceeds the item shortage.');
 if(correction>0n&&item.reason.trim().length<5)throw new Error('Explain each correction.');
 return {reported:Number(shortage)/100,overages:Number(overage)/100,corrections:Number(correction)/100,confirmed:Number(shortage-correction)/100};
}
export function validateItems(items:InventoryItem[]){
 if(items.length>500)throw new Error('Import up to 500 lines per report.');const codes=new Set<string>();
 return items.map((item,index)=>{
  try{
   const code=item.code.trim().toLowerCase();
   if(!code||!item.name.trim()||!item.uom.trim())throw new Error('Item code, name and unit are required.');
   if(codes.has(code))throw new Error('Duplicate item code: '+item.code);codes.add(code);itemAmounts(item);return item;
  }catch(error){throw new Error('Row '+(index+2)+': '+(error as Error).message);}
 });
}
export function dashboard(reports:InventoryReport[]){
 reports=reports.filter(r=>!r.is_test);
 const verified=reports.filter(r=>r.status==='Finance verified');
 return {
  reported:reports.filter(r=>!['Draft','Returned'].includes(r.status)).reduce((n,r)=>n+Number(r.reported),0),
  confirmed:verified.reduce((n,r)=>n+Number(r.confirmed),0),
  approved:verified.filter(r=>r.charge_status==='Approved').reduce((n,r)=>n+Number(r.proposed),0),
  absorbed:verified.reduce((n,r)=>n+Number(r.company_absorbed),0),
  allocationPending:verified.reduce((n,r)=>n+Number(r.confirmed)-Number(r.company_absorbed)-(r.charge_status==='Approved'?Number(r.proposed):0),0),
  pendingFinance:reports.filter(r=>r.status==='Operations reviewed').length,
  pendingBod:reports.filter(r=>['Awaiting HR','Awaiting final approvals','Awaiting Regine'].includes(r.charge_status)).length,
  overdue:reports.filter(r=>['Draft','Returned'].includes(r.status)&&r.due_date<manilaDate()).length,
 };
}

export const importFields=['code','name','uom','category','book','counted','cost','correction','reason'] as const;
export type ImportField=typeof importFields[number];
export const fieldLabels:Record<ImportField,string>={code:'Item code',name:'Item name',uom:'Unit',category:'Category',book:'Book quantity',counted:'Counted quantity',cost:'Unit cost',correction:'Correction amount',reason:'Correction reason'};
export function csvRows(text:string):string[][]{
 const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
  else if(c===','&&!quoted){row.push(cell);cell='';}
  else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell='';}
  else cell+=c;
 }
 if(quoted)throw new Error('CSV contains an unclosed quoted field.');row.push(cell);if(row.some(x=>x.trim()))rows.push(row);
 if(rows.length>501)throw new Error('Import up to 500 lines per report.');return rows;
}
export function mapRows(rows:string[][],mapping:Record<ImportField,number>){
 const required:ImportField[]=['code','name','uom','book','counted','cost'];
 if(required.some(key=>mapping[key]<0))throw new Error('Map all required columns.');
 if(new Set(required.map(key=>mapping[key])).size!==required.length)throw new Error('Required fields must use different columns.');
 return validateItems(rows.slice(1).map(row=>Object.assign(blankItem(),Object.fromEntries(importFields.map(key=>[key,mapping[key]>=0?String(row[mapping[key]]??'').trim():key==='correction'?'0':''])))));
}
export const csvCell=(value:unknown)=>'"'+String(value??'').replace(/^(?=\s*[=+@-]|[\t\r\n])/,"'").replaceAll('"','""')+'"';
