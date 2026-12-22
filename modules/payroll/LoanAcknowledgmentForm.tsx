import {borrowerDeclaration,AcceptedDeclaration} from './BorrowerDeclaration';
import {SupplementReview} from './SupplementReview';
import {PartySummary} from './LoanParties';
import React,{useEffect,useState} from 'react';
import {useParams} from 'react-router-dom';
import {supabase} from '../../services/supabaseClient';
import {useAuth} from '../../hooks/useAuth';
import {LoanSignature,type Acknowledgment} from './LoanAcknowledgments';
import LoanFormAttachments,{type LoanFormDocument} from './LoanFormAttachments';
import {peso} from './debts';
import {buttonClass,inputClass} from '../operations/ui';

type Form = Omit<Acknowledgment,'consent_text'> & {consent_text:string|null;can_respond:boolean;loan_id:string;can_attach:boolean;documents:LoanFormDocument[]};

export default function LoanAcknowledgmentForm() {
  const {id} = useParams();
  const {user} = useAuth();
  return <FormRecord key={user?.id+'-'+id} id={id}/>;
}

function FormRecord({id}:{id?:string}) {
  const [row,setRow]=useState<Form|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  const [note,setNote]=useState('');
  useEffect(()=>{
    let current=true;
    async function load(){
      try{
        const {data,error}=await supabase.rpc('loan_acknowledgment_form',{p_id:id});
        if(error)throw error;
        if(current){setRow(data);setError('');}
      }catch{if(current){setRow(null);setError('Unable to load the acknowledgment form.');}}
      finally{if(current)setLoading(false);}
    }
    void load();
    return ()=>{current=false;};
  },[id,revision]);
  async function respond(signature?:string,name?:string){
    if(!row?.can_respond||busy)return;
    setBusy(true);setError('');
    try{
      const {error}=signature
        ? await supabase.rpc('sign_loan_acknowledgment',{p_id:id,p_signature:signature,p_name:name,...(row.identity?.company?{p_declaration:borrowerDeclaration}:{}),...(row.identity?{p_revision:row.identity.revision}:{})})
        : await supabase.rpc('respond_loan_acknowledgment',{p_id:id,p_state:'Disputed',p_note:note.trim()});
      if(error)throw error;
      setLoading(true);setRow(null);setRevision(n=>n+1);
    }catch(e){setError((e as Error).message||'Unable to record your response.');}
    finally{setBusy(false);}
  }
  if(loading)return <p role="status">Loading acknowledgment form…</p>;
  if(!row)return <p role="alert">{error||'This acknowledgment is unavailable to this account.'}</p>;
  const s=row.snapshot;
  const amount=(value:number|string|null|undefined)=>value==null||value===''?'—':peso(value);
  const fields=[
    ['Employee',row.employee],['Loan reference',row.reference],['Form version',String(row.version)],
    ['Loan reason',s.reason||s.source],['Loan source',s.source],['Balance as of',s.balance_as_of],
    ['Original loan',amount(s.original)],['Previously paid',amount(s.paid)],['Opening balance',amount(s.opening)],
    ['Scheduled per cutoff',amount(s.installment)],['First scheduled cutoff',s.first_date],['Authority reference',s.authority],
  ];
  return <div className="mx-auto max-w-3xl space-y-3">
    {row.state!=='Pending'&&!row.identity?.signedWithParties&&<PartySummary info={row.identity} original/>}
    <article className="mx-auto max-w-3xl space-y-5 rounded-2xl border bg-white p-6 dark:border-slate-700 dark:bg-slate-900">
    <header><h1 className="text-2xl font-bold">Loan acknowledgment form</h1><p>{row.state==='Pending'?'Pending employee signature':row.state}</p></header>
    {(row.state==='Pending'||row.identity?.signedWithParties)&&<PartySummary info={row.identity}/>}
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">{fields.map(([label,value])=><div key={label}><dt className="text-sm">{label}</dt><dd className="font-semibold">{value||'—'}</dd></div>)}</dl>
    <LoanFormAttachments loanId={row.loan_id} documents={row.documents} canAttach={row.can_attach} respondedAt={row.responded_at} onAdded={()=>setRevision(n=>n+1)}/>
    {row.consent_text&&!row.can_respond&&<p>{row.consent_text}</p>}
    {row.state==='Acknowledged'&&<AcceptedDeclaration text={row.accountDeclaration}/>}
    {row.state==='Acknowledged'&&(row.signature?<section><h2 className="font-bold">Employee signature</h2><img className="my-2 max-h-40 max-w-full" src={row.signature} alt="Recorded employee signature"/><p>{row.signer_name}</p></section>:<p>No signature was captured with this acknowledgment.</p>)}
    {row.responded_at&&<p>Recorded {new Date(row.responded_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} · Manila time</p>}
    {row.note&&<p className="whitespace-pre-wrap">Employee statement · {row.note}</p>}
    {error&&<p role="alert">{error}</p>}
    {row.can_respond&&<div className="space-y-3">{row.identity?.canSign===false?<p role="status">Signing is paused for review. You can still report a discrepancy.</p>:<LoanSignature key={row.id+'-'+row.identity?.revision} company={row.identity?.company} employee={row.employee} consent={row.consent_text||''} disabled={busy} onSign={(signature,name)=>void respond(signature,name)}/>}
      <label className="block">Discrepancy details<textarea className={inputClass} maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></label>
      <button className={buttonClass} disabled={busy||note.trim().length<5} onClick={()=>void respond()}>Report a discrepancy</button></div>}
  </article>
    {row.state==='Acknowledged'&&row.snapshot.source==='Company Loan'&&
      <SupplementReview original={row.id} employeeView/>}
  </div>;
}
