// Inventory references to the old unit, display fallbacks and unit routing conditions across HRIS.
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const matches={legacy:[],lookup:[],alias:[],brand:[]};
function inspect(dir){
 for(const e of readdirSync(dir,{withFileTypes:true})){
  if(e.name.startsWith('.')||['dependencies','node_modules','dist','tests','docs','migrations','vendor'].includes(e.name))continue;
  const path=join(dir,e.name);
  if(e.isDirectory()){inspect(path);continue;}
  if(!e.isFile()||!/\.(ts|tsx|js|jsx|cjs|mjs|html|json|sql|csv)$/.test(path)||e.name==='package-lock.json')continue;
  const refs={};
  readFileSync(path,'utf8').split('\n').forEach((line,n)=>{
    const kind=/TNG[\s_(-]{0,6}corp|corporate[ -]office|the nextperience (group|corp)|athousandconcepts/i.test(line)?'legacy':
      /(['"`]|\b)TNG(['"`]|\b)/i.test(line)&&/unit|brand|buName|company|employer|organization|fallback|scope\.name|\.includes\(|startsWith\(/i.test(line)?'lookup':
      /['"`](?:tng|corporate|HQ)['"`]|\b(?:TNG|corp)\b.{0,4}\.test\(/i.test(line)?'alias':
      /\bTNG\b|corporate\b/i.test(line)?'brand':null;
    if(kind)(refs[kind]??=[]).push(n+1);
  });
  for(const [k,list] of Object.entries(refs))matches[k].push(path+'#'+list.slice(0,15).join(','));
 }
}
inspect('.');
for(const [k,items] of Object.entries(matches)){
 console.log('unit-audit',k,items.length);
 for(let i=0;i<items.length;i+=5)console.log('unit-audit',k,items.slice(i,i+5).join(' '));
}
