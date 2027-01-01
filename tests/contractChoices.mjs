import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {signingSetup,reviewedCopy} from './signingFixture.mjs';
const f=await signingSetup();
const {hr,board,outsider,worker,login,db,entity,rpc,scalar}=f;
try {
 await f.confirmEmployer();
 for (const file of ['193000_contract_protection','201000_contract_presidents'])
  await db.exec(readFileSync('supabase/migrations/20270101'+file+'.sql','utf8'));
 const terms={position:'Test lead',basic:'21000',basis:'monthly',effective:'2027-01-01',annexes:'None',verified:true};
 const {copy,prepare}=await reviewedCopy({...f,rpc:(a,b)=>rpc(a,a==='review'?{...b,terms}:b)},'employment_contract');
 const choices=()=>scalar('select public.contract_choices($1)',[copy]);
 assert.deepEqual(await choices(),[]);
 await db.query("insert into private.contract_presidents select id,case when id=$1 then $2::uuid else $3::uuid end,'Test reference' from private.employer_entities",[entity,board,outsider]);
 const [pref]=await choices();
 assert.equal(pref.id,board);assert(pref.preferred&&!pref.eligible);
 await assert.rejects(prepare(),/mandate/);
 for(const u of [board,worker,outsider]){await login(u);await assert.rejects(choices())}
 await login(hr);
 const grant=(who,scope,wrong=false)=>scalar(`insert into private.employer_authorities(entity,person,mandate,starts,ends,evidence,actor) values((select id from private.employer_entities where (id=$1)<>$2 limit 1),$3,$4,current_date-2,current_date+2,'Example only',$5) returning id`,[entity,wrong,who,scope,hr]);
 await grant(board,'Employment contract',true);
 await grant(board,'Renewal');
 assert.deepEqual(await choices(),[pref]);
 await grant(outsider,'Employment contracts and addenda');
 assert.equal((await choices())[1].id,outsider);
 const id=await grant(board,'Employment contract');
 assert((await choices())[0].eligible);
 await db.query("insert into private.employer_revocations(authority,evidence,actor) values($1,'Test only',$2)",[id,hr]);
 assert(!(await choices())[0].eligible);
 await assert.rejects(prepare(),/mandate/);
 await prepare('agreement',[outsider]);
 assert.equal(await scalar('select count(*)::int from telegram_private.jobs'),0);
 console.log('Default, cross-company exclusion, scope, alternate, revocation and isolation passed');
} finally {await db.close()}
