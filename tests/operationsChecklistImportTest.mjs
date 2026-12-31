import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createServer} from 'vite';
const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true}});
try{
 const {parseCsv,parseChecklistRows,sampleChecklistCsv,readChecklistFile}=await server.ssrLoadModule('/modules/operations/checklistImport.ts');
 const sample=sampleChecklistCsv();const templates=parseChecklistRows([{name:'sample',rows:parseCsv(sample)}]);assert.equal(templates.length,2);assert.equal(templates[0].items.length,2);assert.equal(templates[0].items[0].response_type,'numeric');assert.equal(templates[0].items[0].snapshot.photo_required,true);assert.equal(templates[0].items[0].snapshot.min,2);assert.equal(templates[0].items[1].response_type,'yes_no');
 assert.deepEqual(parseCsv('"A","quoted ""name""","two\nlines"'),[['A','quoted "name"','two\nlines']]);
 assert.throws(()=>parseCsv('"Unclosed'),/Unclosed/);
 assert.throws(()=>parseChecklistRows([{name:'bad',rows:[['Checklist','Task','Required'],['One','Check','Maybe']]}]),/Yes or No/);
 assert.throws(()=>parseChecklistRows([{name:'bad',rows:[['Checklist','Task','Category'],['One','Check','Opening'],['One','Clean','Closing']]}]),/consistent/);
 assert.throws(()=>parseChecklistRows([{name:'bad',rows:[['Checklist','Task'],['One','']]}]),/required/);
 const form=parseChecklistRows([{name:'form',rows:[['CHECKLIST'],['DINING'],['','YES','NO','REMARKS'],['Floor clean',false,false,'Inspect'],['BAR'],['','YES','NO','REMARKS'],['Chiller working',false,false]]}]);assert.equal(form.length,2);assert.equal(form[0].items[0].response_type,'yes_no');assert.equal(form[0].items[0].snapshot.instructions,'Inspect');
 if(process.env.TNG_FUNROOF_CHECKLIST){const file=new File([fs.readFileSync(process.env.TNG_FUNROOF_CHECKLIST)],'Checklist.xlsx');const actual=await readChecklistFile(file);assert.equal(actual.length,9);assert.equal(actual.reduce((n,c)=>n+c.items.length,0),96);fs.writeFileSync('/tmp/tng-funroof-checklists.json',JSON.stringify(actual));console.log('Uploaded Fun Roof workbook parsed: 9 checklists, 96 tasks.');}
 console.log('Checklist parser passed: exported sample roundtrip, quoted/multiline CSV, rejected invalid rows, original YES/NO form.');
}finally{await server.close();}

const {default:Excel}=await import('exceljs');
const loader=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true}});
try{
 const {readChecklistFile,parseChecklistRows,parseCsv}=await loader.ssrLoadModule('/modules/operations/checklistImport.ts');
 const workbook=new Excel.Workbook();
 const areas=['Dining Section','Bar Section','Annex Bar ','Beach Guide'];
 const departments=['Dining','Bar','Beach Guide'].map((name,i)=>({id:String(i),name:'Operations -  '+name}));
 for(const [i,area] of areas.entries()){
  const sheet=workbook.addWorksheet(area);
  if(i<3)sheet.addRow(['DAILY DEPARTMENT CHECKLIST']);
  sheet.addRow(['DEPT: '+['Dining','Bar','Bar','Beach Ops'][i],'Date:']);
  sheet.addRow(['TASK DESCRIPTION',i===1||i===2?'DATE (Day 1)':'STATUS','TIME','REMARKS']);
  sheet.addRow(['','TIME','TIME']);
  sheet.addRow(['OPENING TASK: 7 AM']);sheet.addRow(['Submit opening photos',false,'09:00','private remark']);
  sheet.addRow(['Inspect counter']);sheet.addRow(['inspect   counter ']);
  sheet.addRow(['CLOSING TASK:']);sheet.addRow(['Order supplies as needed']);
  sheet.addRow([i<3?'ON DUTY:':'ASSIGNED PERSONS ( ROTATIONAL)']);sheet.addRow(['Private roster']);
 }
 const rows=await readChecklistFile(new File([await workbook.xlsx.writeBuffer()],'fixture.xlsx'),departments);
 assert.equal(rows.length,8);assert.equal(new Set(rows.map(r=>r.title)).size,8);
 assert.equal(rows[0].description,'7 AM');assert.equal(rows[0].items[0].response_type,'photo');
 assert.equal(rows[0].items.length,2);assert.equal(rows[1].items[0].snapshot.allow_na,true);
 assert.deepEqual(rows.map(c=>c.department_id),['0','0','1','1','1','1','2','2']);
 assert.doesNotMatch(JSON.stringify(rows),/private|09:00/i);
 const pasted=parseCsv('Checklist\tTask\tDepartment\nSample\tClean area\tOperations - Bar','\t');
 assert.equal(parseChecklistRows([{name:'sheet',rows:pasted}],departments)[0].department_id,'1');
 assert.throws(()=>parseChecklistRows([{name:'sheet',rows:pasted}],[]),/department/);
 console.log('PASS daily and weekly XLSX, time windows, footer privacy, exact repeats, distinct service areas and unit-scoped departments.');
}finally{await loader.close()}
