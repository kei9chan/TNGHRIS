import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {schema,migration,id,sample} from './fixtures/loanPartyDatabase.mjs';
import {invoke} from './fixtures/loanCsvDatabase.mjs';

import {build} from 'esbuild';
const bundle=await build({entryPoints:['modules/payroll/loanSupplement.ts'],bundle:true,format:'esm',write:false});
const {scheduleComparison,reviewIssues}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const terms={employer:'Sample',creditor:'Sample',original:'10000',paid:'0',opening:'10000',cutoffs:'24',installment:'416.67',
  first_date:'2027-01-05',issued:'2026-12-01',balance_as_of:'2026-12-09',method:'Sample',release:'Sample',ledger:'Sample',
  agreement:'Sample',reason:'Sample',evidence:'Sample'};
assert.deepEqual(reviewIssues(terms,'2026-12-15'),[]);
const comparison=scheduleComparison(terms);
assert.equal(comparison.length,24);
assert.equal(comparison.reduce((sum,r)=>sum+r.cents,0),1000000);
assert.deepEqual(comparison.at(-1),{date:'2027-12-20',cents:41659});
assert.equal(scheduleComparison({...terms,first_date:'2027-12-20'})[1].date,'2028-01-05');
for(const diff of [{first_date:'2027-02-30'},{cutoffs:'0'},{installment:'200'},{cutoffs:'48'},{paid:'2'},{pending:'Check record'},{creditor:''}]){
  assert.ok(reviewIssues({...terms,...diff},'2026-12-15').length);
}

const folder='supabase/migrations/';
const supplements=readFileSync(folder+readdirSync(folder).find(f=>f.endsWith('_company_supplements.sql')),'utf8');
const db=new PGlite();
const rpc=(actor,fn,args)=>invoke(db,actor,fn,args);
const register=async()=> (await rpc(1,'company_loan_register')).loans;
const query=async(sql)=>(await db.query(sql)).rows;
const unchanged=()=>Promise.all(['private.loan_acknowledgments','payroll_debts','payroll_debt_schedule',
  'payroll_debt_documents','private.loan_manual_deductions','private.loan_party_reviews','telegram_private.jobs']
  .map(table=>query(`select to_jsonb(t) as original from ${table} t order by to_jsonb(t)::text`)));
const sig='data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(110)]).toString('base64');
try{
  await db.exec(schema);
  const keys=[];
  for(const [i,emp] of [2,3,4,5,2].entries()){
    const p_id=id(21+i);
    const p_payload={...sample(emp),...(i===0?{deductionBasis:'fixed_per_month'}:i===3?{source:'SSS Salary Loan'}:{})};
    await rpc(1,'create_payroll_debt_record',{p_id,p_payload});
    const a=(await register()).find(l=>l.id===p_id).acknowledgment;
    if(i<4)await rpc(emp,'sign_loan_acknowledgment',{p_id:a.id,p_name:'Sample signer',p_signature:sig});
    keys.push({p_debt:p_id,p_original:a.id});
  }
  await db.exec(migration);
  const before=await unchanged();
  await db.exec(supplements);
  const get=(actor,key)=>rpc(actor,'get_company_supplement',key);
  const save=(actor,key,r,draft,fields)=>rpc(actor,'save_company_supplement',
    {...key,p_basis:draft.basis,p_revision:r,p_fields:fields});
  for(const [index,k] of keys.slice(0,3).entries()){
    const fields={reason:'Review the evidence',pending:'Confirm date',original:'12000'};
    const first=await get(1,k);
    assert.equal(first.editable,true);assert.equal(first.versions.length,0);
    assert.match(first.basis,/^[a-f0-9]{64}$/);
    for(const actor of [0,2,6])await assert.rejects(get(actor,k));
    for(const actor of [7,9]){
      assert.equal((await get(actor,k)).editable,false);
      await assert.rejects(save(actor,k,0,first,fields));
    }
    for(const extra of [{signature:sig},{approved:'yes'},{issued:{}},{reason:''},{reason:'a'.repeat(2401)},{creditor:'Other'}])
      await assert.rejects(save(1,k,0,first,{...fields,...extra}));
    const one=await save(1,k,0,first,fields);
    assert.deepEqual(one.versions[0].fields,fields);
    assert.ok(!JSON.stringify(one).includes(sig));
    await assert.rejects(save(1,k,0,one,{...fields,reason:'Stale'}));
    await assert.rejects(save(1,k,1,one,fields));
    const two=await save(8,k,1,one,{...fields,reason:'Additional supporting evidence'});
    assert.deepEqual(two.versions.map(v=>v.revision),[2,1]);
    assert.deepEqual(two.versions[1],one.versions[0]);
    assert.deepEqual((await get(7,k)).versions,two.versions);
    assert.equal(two.versions[0].original,keys[index].p_original);
    assert.ok((await register()).find(l=>l.id===k.p_debt).identity.blocked);
  }
  await assert.rejects(get(1,keys[3]));
  await assert.rejects(get(1,keys[4]));
  await assert.rejects(get(1,{...keys[0],p_original:keys[1].p_original}));
  await assert.rejects(query("delete from private.company_supplements"));
  await assert.rejects(query("update private.company_supplements set fields='{}'"));
  await db.exec('set role authenticated');
  await assert.rejects(query("select * from private.company_supplements"));
  await db.exec('reset role');
  assert.deepEqual(await unchanged(),before);
  const latest=await get(1,keys[0]);
  await db.query("insert into payroll_debt_documents(debt_id,added_by,file_name) values($1,$2,'new.pdf')",[id(21),id(1)]);
  assert.equal((await get(1,keys[0])).stale,true);
  await assert.rejects(save(8,keys[0],2,latest,{reason:'New file'}));
  const refreshed=await get(8,keys[0]);
  const updated=await save(8,keys[0],2,refreshed,{reason:'Compared the new attachment'});
  assert.equal(updated.stale,false);
  assert.equal(updated.versions[0].basis,refreshed.basis);
  assert.deepEqual(updated.versions[1],latest.versions[0]);
  console.log('PASS supplements for three sample loans, permissions, stale data, version history, unchanged payroll, signatures and jobs');
}finally{await db.close();}
