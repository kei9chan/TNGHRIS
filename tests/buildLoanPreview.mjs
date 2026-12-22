// Build just the isolated loan workspace. Never import authentication, the application client or environment values.
import {build} from 'esbuild';
import {readFileSync,copyFileSync,mkdirSync,readdirSync,writeFileSync} from 'node:fs';
import {schema,migration,sample,id} from './fixtures/loanPartyDatabase.mjs';
if(process.env.VERCEL_ENV==='production')throw Error('The loan preview is restricted to staging.');
mkdirSync('dist/sql',{recursive:true});
mkdirSync('dist/templates',{recursive:true});
for(const f of readdirSync('node_modules/@electric-sql/pglite/dist')){
  if(/\.(js|data|wasm)$/.test(f))copyFileSync('node_modules/@electric-sql/pglite/dist/'+f,'dist/sql/'+f);
}
for(const f of ['loans-import.csv','loan-manual-deductions.csv'])copyFileSync('public/templates/'+f,'dist/templates/'+f);
const rows=[
  {...sample(2),deductionBasis:'fixed_per_month'},
  {...sample(3),employer:'ATHOUSANDCONCEPTS INC.',creditor:'ATHOUSANDCONCEPTS INC.'},
  {...sample(4),firstDate:'2026-12-05',notes:'Check prior credits'},
  {...sample(5),source:'SSS Salary Loan',notes:'SSS Salary Loan'},
];
const seed=rows.map((row,i)=>`
  select public.create_payroll_debt_record('${id(21+i)}','${JSON.stringify(row)}'::jsonb);
  update public.payroll_debts set record_number='DEMO-0${i+1}',created_at=now()-interval '${i} hour' where id='${id(21+i)}';
`);
writeFileSync('dist/fixtures.json',JSON.stringify([
  schema,seed[0],
  `update private.loan_acknowledgments set state='Acknowledged',signer_name='Sample 2',signature='data:image/png;base64,iVBORw0KGgo=',
    consent_text='Example of a previously acknowledged balance. The original record is preserved.',
    responded_at=now() where debt_id='${id(21)}' and version=(select max(version) from private.loan_acknowledgments where debt_id='${id(21)}');
   insert into private.loan_csv_drafts(employee_id,scope_id,fingerprint,source_row,draft_values,manual_match,created_by,updated_by)
    values('${id(2)}','${id(10)}',repeat('a',64),'{"type":"Company Loan","employee_id":"EX-002"}','${JSON.stringify(rows[0])}',false,'${id(1)}','${id(1)}');`,
  migration,...seed.slice(1),
  readFileSync('supabase/migrations/'+readdirSync('supabase/migrations').find(f=>f.endsWith('_company_supplements.sql')),'utf8'),
  readFileSync('tests/fixtures/supplementRouting.sql','utf8'),
  readFileSync('supabase/migrations/'+readdirSync('supabase/migrations').find(f=>f.endsWith('_supplement_review.sql')),'utf8'),
  `insert into private.company_supplements(debt_id,original_id,revision,basis,fields)
     select d.id,a.id,1,private.supplement_basis(d,a),'{"employer":"ATHOUSANDCONCEPTS INC.","original":"12000","reason":""}'
     from payroll_debts d join private.loan_acknowledgments a on a.debt_id=d.id where a.state='Acknowledged';
    insert into private.supplement_assignments(original_id,initial_revision,assignee,priority)
     select original_id,id,private.loan_role(null,'finance'),1 from private.company_supplements;`,
  `insert into payroll_debt_documents(debt_id,added_by,status,source_type,document_title,secure_url)
    values('${id(22)}','${id(1)}','Accepted','Link','Sample receipt and payroll authority','https://example.invalid/sample');`
]));
const output=await build({
  entryPoints:['tests/fixtures/loanPreview.tsx'],bundle:true,format:'esm',outfile:'dist/preview.js',
  platform:'browser',minify:true,metafile:true,define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'synthetic-loans',setup(b){
    b.onLoad({filter:/services\/supabaseClient\.ts$/},()=>({contents:"export const supabase={rpc:(name,args)=>window.loanFixture(name,args)}"}));
    b.onLoad({filter:/hooks\/useAuth\.ts$/},()=>({contents:"export const useAuth=()=>({user:{id:'preview'}})"}));
  }}],
});
if(Object.keys(output.metafile.inputs).some(path=>path.includes('@supabase/')||path.includes('/AuthContext.')))throw Error('Preview must stay offline');
const {default:postcss}=await import('postcss');
const {default:tailwind}=await import('tailwindcss');
const result=await postcss([tailwind({darkMode:'class',content:['tests/fixtures/loanPreview.tsx','pages/payroll/Loans.tsx','modules/payroll/*Loan*.tsx','modules/payroll/CompanySupplement.tsx','modules/payroll/SupplementReview.tsx','modules/operations/ui.tsx','components/ui/{Button,Card,SignaturePad}.tsx']})])
  .process('@tailwind base; @tailwind components; @tailwind utilities;',{from:undefined});
writeFileSync('dist/style.css',result.css);
writeFileSync('dist/index.html',`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta content="noindex,nofollow" name="robots"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self';connect-src 'self';img-src 'self' data:;script-src 'self' 'wasm-unsafe-eval';style-src 'self' 'unsafe-inline';object-src 'none';form-action 'none';base-uri 'none'">
<title>Loan review · Staging</title><link rel="stylesheet" href="/style.css"></head>
<body><div id="root" class="min-h-screen bg-slate-100 p-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100 sm:p-8">Loading the isolated loan register…</div>
<script type="module" src="/preview.js"></script></body></html>`);
