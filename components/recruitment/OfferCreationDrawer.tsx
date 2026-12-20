import { OfferPay } from '../../modules/compensation/PayVisuals';
import { offerText } from '../../modules/compensation/model';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Application, ApplicationStage, BusinessUnit, Candidate, Department, JobRequisition, Offer, OfferAllowance, OfferBenefit, OfferBuilderDetails, OfferGrowthItem, OfferListItem, OfferStatus, OfferTemplate } from '../../types';
import Button from '../ui/Button';
import Input from '../ui/Input';
import { supabase } from '../../services/supabaseClient';
import { useAuth } from '../../hooks/useAuth';
import OfferDocument from './OfferDocument';
import { offerProcessStatus } from './OfferTable';
import OfferAppearanceEditor from './OfferAppearanceEditor';
import { appearanceForBusinessUnit, mergeAppearance } from './offerBranding';
import { buildOfferPdf, downloadOfferPdf } from './offerPdf';
import { buildPreEmploymentChecklistPdf } from './preEmploymentChecklistPdf';
import { getApprovedOfferForSend } from '../../services/jobOfferWorkspaceService';
import { offerBuilderTermsSnapshot } from '../../utils/offerBuilderTerms';
import { useGmailConnection } from '../../hooks/useGmailConnection';
import type { HrisEmailAttachment } from '../../services/gmailConnectionService';
import { formatPHP, offerMonthlyPay, offerMonthlyPackage } from './offerCurrency';
import { removeBusinessUnitLogo, saveBusinessUnitLogo } from '../../services/businessUnitLogoService';
import {
  DEFAULT_ADDITIONAL_OFFER_TERMS,
  OFFER_EMPLOYMENT_TYPES,
  employmentEndDateApplies,
  employmentEndDateRequired,
  employmentTypeLabel,
  normalizeOfferEmploymentType,
  suggestedProbationEndDate,
} from './offerEmployment';
export { default as OfferSheet } from './OfferDocument';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';
type Errors = Record<string, string>;

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSave: (offer: Offer) => Promise<Offer>;
  onSend: (offer: Offer, recipient: string, subject: string, message: string, previewHtml: string, attachments: HrisEmailAttachment[]) => Promise<Offer>;
  applications: Application[];
  candidates: Candidate[];
  requisitions: JobRequisition[];
  businessUnits?: BusinessUnit[];
  departments?: Department[];
  businessUnitLogos?: Record<string, string>;
  onBusinessUnitLogoChange?: (businessUnitId: string, url: string | null) => void;
  initialOffer?: Offer | null;
  initialTemplate?: OfferTemplate | null;
  initialApplicationId?: string;
  onRequestApproval?: (offer: Offer) => void;
}

const STEPS = ['Role & Job Details', 'Compensation', 'Schedule & Location', 'Benefits & Growth', 'Appearance', 'Review & Send'];
const inputClass = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-100 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const textAreaClass = `${inputClass} min-h-[92px] resize-y`;
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const toDateValue = (value?: Date | string) => value ? new Date(value).toISOString().slice(0, 10) : '';
const peso = (value?: number, specified?: boolean) => formatPHP(value, specified);
const escapeHtml = (value = '') => value.replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' }[char] || char));

const DEFAULT_COMPANY_LOGO = `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="96" viewBox="0 0 360 96"><rect width="96" height="96" rx="22" fill="#4f46e5"/><path d="M26 66V30h10l12 18 12-18h10v36H59V48L48 64 37 48v18z" fill="white"/><text x="112" y="61" font-family="Arial,sans-serif" font-size="32" font-weight="700" fill="#0f172a">The Nextperience</text></svg>')}`;
const approvedJobOrderSnapshot = (requisition: JobRequisition, previous?: Record<string, unknown>) => ({
  id: requisition.id,
  reference: requisition.reqCode,
  title: requisition.title,
  status: String(requisition.status),
  businessUnitId: requisition.businessUnitId,
  departmentId: requisition.departmentId,
  headcount: requisition.headcount,
  employmentType: requisition.employmentType,
  ...(requisition.employmentType === 'Seasonal' ? { seasonalMonths: requisition.seasonalMonths } : {}),
  workLocation: requisition.workLocation,
  budgetedSalaryMin: requisition.budgetedSalaryMin,
  budgetedSalaryMax: requisition.budgetedSalaryMax,
  routingSteps: requisition.routingSteps,
  capturedAt: previous?.id === requisition.id && previous?.status === String(requisition.status)
    ? previous.capturedAt
    : new Date().toISOString(),
});

const BENEFITS: OfferBenefit[] = [
  ['hmo', 'HMO', 'Healthcare coverage to support your well-being.'],
  ['government', 'Government contributions', 'SSS, PhilHealth and Pag-IBIG contributions as required by law.'],
  ['paid-leave', 'Paid leave', 'Annual paid time off, subject to company policy.'],
  ['sick-leave', 'Sick leave', 'Paid sick leave, subject to eligibility and policy.'],
  ['discounts', 'Staff discounts', 'Discounts on eligible products and services.'],
  ['meal', 'Meal allowance', 'Support for eligible meal expenses.'],
  ['transport', 'Transportation allowance', 'Support for eligible commuting expenses.'],
  ['bonus', 'Bonus or incentive', 'Performance-based rewards subject to policy and eligibility.'],
  ['training', 'Training and development', 'Learning opportunities relevant to the role.'],
  ['promotion', 'Promotion review', 'A progression review point; not a guarantee.'],
  ['events', 'Company events', 'Access to eligible team and company events.'],
  ['other', 'Other benefit', 'An additional benefit defined by the company.'],
].map(([id, name, description]) => ({ id, name, description, included: ['hmo', 'government', 'paid-leave'].includes(id) }));

const GROWTH: OfferGrowthItem[] = [
  ['onboarding', '30-day onboarding', 'A structured introduction to the team, tools, and role expectations.'],
  ['coaching', '60-day coaching check-in', 'A coaching conversation to review progress and remove blockers.'],
  ['review', '90-day performance review', 'A formal review point to align on progress and next steps.'],
  ['learning', 'Learning and development', 'Opportunities to build role-relevant skills.'],
  ['promotion', 'Promotion review', 'A future review point based on readiness and available opportunities.'],
  ['leadership', 'Leadership opportunities', 'Opportunities to demonstrate leadership as business needs arise.'],
].map(([id, name, description]) => ({ id, name, description, included: true }));

const blankDetails = (): OfferBuilderDetails => ({
  currency: 'PHP', payFrequency: 'Monthly', payrollSchedule: '15th and 30th of each month',
  responsibilities: [{ id: uid(), label: '' }],
  successOutcomes: [{ id: uid(), label: '' }, { id: uid(), label: '' }, { id: uid(), label: '' }],
  milestones: { '30': { description: '', successCriteria: '' }, '60': { description: '', successCriteria: '' }, '90': { description: '', successCriteria: '' } },
  allowances: [], benefits: BENEFITS, growthItems: GROWTH, workSetup: 'Onsite', termsReviewed: false,
  additionalTerms: DEFAULT_ADDITIONAL_OFFER_TERMS,
  welcomeMessage: 'We’re excited to welcome you to our team. Here’s a clear look at your role, compensation, benefits, and growth opportunity.',
  requireSignature: true,
  appearance: appearanceForBusinessUnit(),
});

const Field: React.FC<{ label: string; required?: boolean; error?: string; helper?: string; children: React.ReactNode }> = ({ label, required, error, helper, children }) => <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">{label}{required && <span className="ml-1 text-rose-500">*</span>}{children}{helper && <span className="mt-1 block text-xs font-normal text-slate-500">{helper}</span>}{error && <span className="mt-1 block text-xs font-medium text-rose-600">{error}</span>}</label>;
const Card: React.FC<{ title: string; subtitle?: string; children: React.ReactNode }> = ({ title, subtitle, children }) => <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900"><div className="mb-5"><h3 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h3>{subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}</div>{children}</section>;

const ListEditor: React.FC<{ items: OfferListItem[]; onChange: (items: OfferListItem[]) => void; addLabel: string; min?: number; max?: number; placeholders?: string[] }> = ({ items, onChange, addLabel, min = 1, max = 12, placeholders = [] }) => {
  const move = (index: number, delta: number) => { const target = index + delta; if (target < 0 || target >= items.length) return; const next = [...items]; [next[index], next[target]] = [next[target], next[index]]; onChange(next); };
  return <div className="space-y-2">{items.map((item, index) => <div key={item.id} className="flex items-center gap-2"><span className="w-6 text-center text-xs font-bold text-slate-400">{index + 1}</span><input className={inputClass} value={item.label} placeholder={placeholders[index] || 'Describe this clearly'} onChange={e => onChange(items.map(row => row.id === item.id ? { ...row, label: e.target.value } : row))}/><div className="flex flex-col"><button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)} className="text-xs text-slate-500 disabled:opacity-30">▲</button><button type="button" aria-label="Move down" disabled={index === items.length - 1} onClick={() => move(index, 1)} className="text-xs text-slate-500 disabled:opacity-30">▼</button></div><button type="button" aria-label="Delete" disabled={items.length <= min} onClick={() => onChange(items.filter(row => row.id !== item.id))} className="rounded-lg px-2 py-2 text-rose-600 disabled:opacity-30">×</button></div>)}<button type="button" disabled={items.length >= max} onClick={() => onChange([...items, { id: uid(), label: '' }])} className="mt-2 text-sm font-semibold text-violet-700 disabled:opacity-40">+ {addLabel}</button></div>;
};

const LegacyOfferSheet: React.FC<{ offer: Partial<Offer>; details: OfferBuilderDetails; candidateName: string; companyName: string; logoUrl?: string; previewRef?: React.RefObject<HTMLDivElement | null> }> = ({ offer, details, candidateName, companyName, logoUrl, previewRef }) => {
  const benefits = (details.benefits || []).filter(item => item.included); const growth = (details.growthItems || []).filter(item => item.included);
  return <div ref={previewRef} id="offer-sheet" className="mx-auto max-w-5xl overflow-hidden rounded-3xl bg-white text-slate-900 shadow-2xl print:max-w-none print:rounded-none print:shadow-none">
    <header className="relative overflow-hidden bg-[#071832] px-8 py-9 text-white sm:px-12"><div className="absolute -right-20 -top-28 h-72 w-72 rounded-full bg-violet-600/60"/><div className="absolute -bottom-40 right-8 h-72 w-72 rounded-full bg-orange-500/80"/><div className="relative grid gap-8 sm:grid-cols-[1.4fr,1fr]"><div>{logoUrl ? <img src={logoUrl} alt="Business unit logo" className="mb-5 h-12 max-w-[220px] object-contain object-left"/> : <p className="mb-5 text-sm font-black uppercase tracking-[.2em]">{companyName}</p>}<h1 className="font-serif text-4xl font-bold sm:text-5xl">Your Total Opportunity</h1><p className="mt-2 text-2xl font-bold text-orange-400">at {companyName}</p><p className="mt-5 max-w-xl text-sm text-slate-200">{details.welcomeMessage}</p></div><div className="self-center rounded-2xl border border-white/15 bg-white/10 p-5 backdrop-blur"><p className="text-2xl font-bold">{candidateName || 'Candidate name'}</p><p className="font-semibold text-orange-400">{details.jobTitle || 'Job title'}</p><div className="mt-4 space-y-2 text-sm text-slate-200"><p>Start date: <b>{offer.startDate ? new Date(offer.startDate).toLocaleDateString() : '—'}</b></p><p>Location: <b>{details.workLocation || '—'}</b></p><p>Employment: <b>{offer.employmentType || '—'}</b></p></div></div></div></header>
    <div className="space-y-7 p-7 sm:p-10"><div className="grid gap-4 md:grid-cols-3"><article className="rounded-2xl border border-violet-100 border-b-4 border-b-violet-600 p-5"><p className="text-lg font-bold text-violet-700">What you earn</p><p className="mt-4 text-3xl font-black text-violet-700">{peso(details.grossMonthlySalary || offer.basePay)}</p><p className="text-xs text-slate-500">gross monthly salary</p><hr className="my-4"/><p className="text-xl font-bold">{peso(details.grossAnnualizedSalary)}</p><p className="text-xs text-slate-500">annualized salary</p>{(details.allowances || []).filter(a => a.name).map(a => <p key={a.id} className="mt-2 text-sm">✓ {a.name}: {peso(a.amount)}</p>)}</article><article className="rounded-2xl border border-orange-100 border-b-4 border-b-orange-500 p-5"><p className="text-lg font-bold text-orange-600">What you receive</p><ul className="mt-4 space-y-2 text-sm">{benefits.length ? benefits.map(b => <li key={b.id}>● <b>{b.name}</b>{b.value ? ` — ${b.value}` : ''}</li>) : <li className="text-slate-500">Benefits will appear here.</li>}</ul></article><article className="rounded-2xl border border-amber-100 border-b-4 border-b-amber-500 p-5"><p className="text-lg font-bold text-amber-700">Where you can grow</p><ul className="mt-4 space-y-2 text-sm">{growth.map(g => <li key={g.id}>● <b>{g.name}</b><span className="block pl-3 text-xs text-slate-500">{g.description}</span></li>)}</ul></article></div>
      <section><h2 className="text-2xl font-bold">Your Role</h2><div className="mt-3 grid gap-3 text-sm sm:grid-cols-2"><p><b>Position</b><br/>{details.jobTitle || '—'}</p><p><b>Department</b><br/>{details.department || '—'}</p><p><b>Reports to</b><br/>{details.reportingManager || '—'}</p><p><b>Work arrangement</b><br/>{details.workSetup || '—'} · {details.workLocation || '—'}</p></div><p className="mt-4 whitespace-pre-wrap text-sm text-slate-700">{details.rolePurpose}</p></section>
      <div className="grid gap-6 md:grid-cols-2"><section><h2 className="text-xl font-bold">Key Responsibilities</h2><ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">{(details.responsibilities || []).filter(x => x.label).map(x => <li key={x.id}>{x.label}</li>)}</ol></section><section><h2 className="text-xl font-bold">What Success Looks Like</h2><ul className="mt-3 space-y-2 text-sm">{(details.successOutcomes || []).filter(x => x.label).map(x => <li key={x.id}>✓ {x.label}</li>)}</ul></section></div>
      <section className="rounded-2xl bg-slate-50 p-5"><h2 className="text-xl font-bold">Your first 90 days</h2><div className="mt-4 grid gap-4 md:grid-cols-3">{(['30','60','90'] as const).map(day => <div key={day}><p className="font-bold text-violet-700">First {day} Days</p><p className="mt-1 text-sm">{details.milestones?.[day]?.description || 'Milestone to be discussed.'}</p>{details.milestones?.[day]?.successCriteria && <p className="mt-2 text-xs text-slate-500">Success: {details.milestones[day].successCriteria}</p>}</div>)}</div></section>
      <section><h2 className="text-xl font-bold">What You Earn</h2><div className="mt-3 grid gap-3 text-sm sm:grid-cols-2"><p><b>Monthly salary</b><br/>{peso(details.grossMonthlySalary || offer.basePay)}</p><p><b>Annualized salary</b><br/>{peso(details.grossAnnualizedSalary)} annualized</p><p><b>Probationary salary</b><br/>{peso(details.probationarySalary)}</p><p><b>Regularization salary</b><br/>{peso(details.regularizationSalary)}</p><p><b>Incentive eligibility</b><br/>{details.commissionOrIncentive || 'None specified'}</p><p><b>Bonus eligibility</b><br/>{details.bonusEligibility || 'Subject to company policy and eligibility'}</p></div><p className="mt-3 text-xs text-slate-500">Bonuses, incentives, and estimated compensation depend on company policy, eligibility, and/or performance unless expressly stated otherwise.</p></section>
      <section className="rounded-2xl border border-violet-100 bg-violet-50 p-5"><h2 className="text-xl font-bold">Next Steps</h2><p className="mt-2 text-sm">Please respond by <b>{offer.offerExpirationDate ? new Date(offer.offerExpirationDate).toLocaleDateString() : 'the response deadline'}</b>.</p><div className="mt-5 flex flex-wrap gap-3"><a href="#candidate-response" className="rounded-xl bg-violet-600 px-6 py-3 font-semibold text-white">Accept Offer</a><a href="#candidate-response" className="rounded-xl border border-violet-600 px-6 py-3 font-semibold text-violet-700">Decline Offer</a><a className="rounded-xl px-6 py-3 font-semibold text-violet-700" href="mailto:recruitment@thenextperience.com">Ask a Question</a></div><div className="mt-8 grid gap-5 border-t border-violet-200 pt-5 text-sm sm:grid-cols-2"><p>Candidate signature: ____________________</p><p>Signature date: ____________________</p></div></section>
    </div>
  </div>;
};

const OfferCreationDrawer: React.FC<Props> = ({ isOpen, onClose, onSave, onSend, applications, candidates, requisitions, businessUnits = [], departments = [], businessUnitLogos = {}, onBusinessUnitLogoChange, initialOffer, initialTemplate, initialApplicationId, onRequestApproval }) => {
  const { user } = useAuth(); const [step, setStep] = useState(1); const [applicationId, setApplicationId] = useState('');
  const [offer, setOffer] = useState<Partial<Offer>>({ status: OfferStatus.Draft, startDate: new Date(), probationMonths: 6, employmentType: 'Regular' });
  const [details, setDetails] = useState<OfferBuilderDetails>(blankDetails); const [search, setSearch] = useState(''); const [pickerOpen, setPickerOpen] = useState(true); const [errors, setErrors] = useState<Errors>({});
  const [saveState, setSaveState] = useState<SaveState>('idle'); const [lastSaved, setLastSaved] = useState<Date | null>(null); const [savedTerms, setSavedTerms] = useState<string | null>(null); const [sending, setSending] = useState(false); const [showPreview, setShowPreview] = useState(false); const [showSend, setShowSend] = useState(false); const [logoBusy, setLogoBusy] = useState(false); const [backgroundBusy, setBackgroundBusy] = useState(false); const [previewPage, setPreviewPage] = useState(1); const [fitPreview, setFitPreview] = useState(true);
  const [emailSubject, setEmailSubject] = useState('Your employment offer and pre-employment checklist'); const [emailMessage, setEmailMessage] = useState('We’re excited to share your employment offer. Please review and sign using the secure offer link. The attached pre-employment checklist lists the documents to prepare; HR will confirm which conditional requirements apply to you. Let us know if you have any questions.'); const [recipient, setRecipient] = useState('');
  const { connection: gmailConnection, loading: gmailLoading } = useGmailConnection(showSend);
  const [defaultClauseState, setDefaultClauseState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const previewRef = useRef<HTMLDivElement>(null); const initialized = useRef(false); const localKey = `tng-offer-draft-${user?.id || 'user'}`;
  const selectedApplication = applications.find(a => a.id === applicationId); const selectedCandidate = candidates.find(c => c.id === selectedApplication?.candidateId); const selectedRequisition = requisitions.find(r => r.id === selectedApplication?.requisitionId); const candidateName = selectedCandidate ? `${selectedCandidate.firstName} ${selectedCandidate.lastName}` : '';

  const selectedBusinessUnitId = selectedRequisition?.businessUnitId || '';
  const savedBusinessUnitLogo = selectedBusinessUnitId ? businessUnitLogos[selectedBusinessUnitId] : undefined;
  const hasBusinessUnitLogoRecord = !!selectedBusinessUnitId && Object.prototype.hasOwnProperty.call(businessUnitLogos, selectedBusinessUnitId);
  const previewLogoUrl = hasBusinessUnitLogoRecord ? savedBusinessUnitLogo || DEFAULT_COMPANY_LOGO : offer.logoUrl || DEFAULT_COMPANY_LOGO;

  const applicants = useMemo(() => applications.filter(app => (app.id === applicationId || [ApplicationStage.New, ApplicationStage.Offer, ApplicationStage.Interview, ApplicationStage.Screen, ApplicationStage.HMReview].includes(app.stage))).map(app => ({ app, candidate: candidates.find(c => c.id === app.candidateId), req: requisitions.find(r => r.id === app.requisitionId) })).filter(row => row.candidate).filter(row => `${row.candidate?.firstName} ${row.candidate?.lastName} ${row.candidate?.email} ${row.req?.title || row.app.roleTitleSnapshot || ''}`.toLowerCase().includes(search.trim().toLowerCase())), [applications, candidates, requisitions, search, applicationId]);
  const hydrateApplication = useCallback((appId: string) => {
    const app = applications.find(a => a.id === appId);
    const req = requisitions.find(r => r.id === app?.requisitionId);
    const candidate = candidates.find(c => c.id === app?.candidateId);
    if (candidate) setRecipient(current => current || candidate.email || '');
    if (!req) {
      if (app?.roleTitleSnapshot) setDetails(current => current.jobTitle ? current : ({ ...current, jobTitle: app.roleTitleSnapshot }));
      return;
    }
    const dept = departments.find(d => d.id === req.departmentId);
    const bu = businessUnits.find(b => b.id === req.businessUnitId);
    const amount = req.budgetedSalaryMin === undefined || req.budgetedSalaryMin === null ? undefined : Number(req.budgetedSalaryMin);
    const normalizedEmployment = normalizeOfferEmploymentType(req.employmentType);
    setRecipient(current => current || candidate?.email || '');
    setOffer(current => ({
      ...current,
      applicationId: appId,
      basePay: amount ?? current.basePay ?? 0,
      basePaySpecified: amount !== undefined || current.basePaySpecified,
      employmentType: current.id ? current.employmentType : normalizedEmployment.type,
      employmentTypeCustomName: current.id ? current.employmentTypeCustomName : normalizedEmployment.customName,
      logoUrl: current.logoUrl || businessUnitLogos[req.businessUnitId],
    }));
    setDetails(current => ({
      ...current,
      jobTitle: req.title,
      department: dept?.name || current.department,
      businessUnit: bu?.name || current.businessUnit,
      jobCode: req.reqCode,
      workLocation: req.workLocation || current.workLocation,
      grossMonthlySalary: amount ?? current.grossMonthlySalary,
      grossAnnualizedSalary: amount !== undefined ? amount * 12 : current.grossAnnualizedSalary,
      compensationEntered: amount !== undefined || current.compensationEntered,
      currency: 'PHP',
      appearance: current.appearance?.preset ? current.appearance : appearanceForBusinessUnit(bu?.name),
    }));
  }, [applications, requisitions, candidates, departments, businessUnits, businessUnitLogos]);

  useEffect(() => {
    if (!isOpen) { initialized.current = false; return; }
    if (initialized.current) return;
    initialized.current = true;
    let nextOffer: Partial<Offer> = { status: OfferStatus.Draft, startDate: new Date(), probationMonths: 6, employmentType: 'Regular' };
    let nextDetails: OfferBuilderDetails = { ...blankDetails(), annualView: initialOffer ? undefined : 'illustration' };
    let nextApplicationId = initialApplicationId || '';
    let nextStep = 1;
    let nextRecipient = '';
    let nextSubject = 'Your employment offer';
    let nextMessage = emailMessage;
    if (initialOffer) {
      const employment = normalizeOfferEmploymentType(initialOffer.employmentType);
      nextOffer = { ...initialOffer, employmentType: employment.type, employmentTypeCustomName: initialOffer.employmentTypeCustomName || employment.customName };
      nextApplicationId = initialOffer.applicationId;
      nextDetails = { ...nextDetails, ...initialOffer.offerDetails };
      nextStep = initialOffer.draftStep || 1;
      nextRecipient = initialOffer.recipientEmail || '';
      nextSubject = initialOffer.emailSubject || nextSubject;
      nextMessage = initialOffer.emailMessage || nextMessage;
    } else if (initialTemplate) {
      const snapshot = JSON.parse(JSON.stringify(initialTemplate.templateData));
      nextOffer = { ...nextOffer, basePay: snapshot.grossMonthlySalary ?? 0, basePaySpecified: snapshot.compensationEntered === true, logoUrl: initialTemplate.logoUrl, logoPath: initialTemplate.logoPath, offerTemplateId: initialTemplate.persisted ? initialTemplate.id : undefined, offerTemplateName: initialTemplate.name, offerTemplateSnapshot: { name: initialTemplate.name, businessUnit: initialTemplate.businessUnit, category: initialTemplate.category, templateData: snapshot, logoUrl: initialTemplate.logoUrl, headerImageUrl: initialTemplate.headerImageUrl, versionedAt: initialTemplate.updatedAt.toISOString() } };
      nextDetails = { ...nextDetails, ...snapshot };
    } else if (!initialApplicationId) {
      const stored = localStorage.getItem(localKey);
      if (stored) try {
        const draft = JSON.parse(stored);
        const employment = normalizeOfferEmploymentType(draft.offer.employmentType);
        nextOffer = { ...draft.offer, employmentType: employment.type, employmentTypeCustomName: draft.offer.employmentTypeCustomName || employment.customName, startDate: draft.offer.startDate ? new Date(draft.offer.startDate) : new Date(), offerExpirationDate: draft.offer.offerExpirationDate ? new Date(draft.offer.offerExpirationDate) : undefined, employmentEndDate: draft.offer.employmentEndDate ? new Date(draft.offer.employmentEndDate) : undefined };
        nextApplicationId = draft.applicationId || '';
        nextDetails = { ...nextDetails, ...draft.details };
        nextStep = draft.step || 1;
        nextRecipient = draft.recipient || '';
        nextSubject = draft.emailSubject || nextSubject;
        nextMessage = draft.emailMessage || nextMessage;
      } catch { localStorage.removeItem(localKey); }
    }
    setOffer(nextOffer); setDetails(nextDetails); setApplicationId(nextApplicationId);
    setStep(nextStep); setRecipient(nextRecipient); setEmailSubject(nextSubject); setEmailMessage(nextMessage);
    setSavedTerms(offerBuilderTermsSnapshot(nextApplicationId, nextOffer, nextDetails));
    setPickerOpen(!nextApplicationId); setSearch(''); setErrors({}); setSaveState('idle');
    setShowPreview(false); setShowSend(false); setLastSaved(initialOffer?.lastSavedAt || null);
  }, [isOpen, initialOffer, initialTemplate, initialApplicationId, localKey, emailMessage]);
  // Requisition defaults apply to new offers only. Rehydrating a saved offer
  // overwrites its approved pay with the requisition's budget minimum.
  useEffect(() => { if (applicationId && initialized.current && !offer.id) hydrateApplication(applicationId); }, [applicationId, offer.id, hydrateApplication]);
  const snapshot = useCallback(() => ({ applicationId, offer, details, step, recipient, emailSubject, emailMessage }), [applicationId, offer, details, step, recipient, emailSubject, emailMessage]);
  const termsSnapshot = useMemo(() => offerBuilderTermsSnapshot(applicationId, offer, details), [applicationId, offer, details]);
  const dirty = savedTerms !== null && termsSnapshot !== savedTerms;
  useEffect(() => { setErrors(current => current.send ? { ...current, send: '' } : current); }, [termsSnapshot]);
  useEffect(() => { if (isOpen && initialized.current) localStorage.setItem(localKey, JSON.stringify(snapshot())); }, [isOpen, localKey, snapshot]);
  useEffect(() => { const guard = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard); }, [dirty]);

  const buildOffer = useCallback((status = OfferStatus.Draft): Offer => ({ ...offer, id: offer.id || '', applicationId, jobRequisitionId: selectedRequisition?.id, jobRequisitionSnapshot: selectedRequisition && String(selectedRequisition.status).toLowerCase() === 'approved' ? approvedJobOrderSnapshot(selectedRequisition, offer.jobRequisitionSnapshot) : offer.jobRequisitionSnapshot, logoUrl: previewLogoUrl, offerNumber: offer.offerNumber || `OFFER-${Date.now().toString().slice(-6)}`, basePay: Number(details.grossMonthlySalary ?? offer.basePay ?? 0), basePaySpecified: details.compensationEntered === true || offer.basePaySpecified === true, allowanceJSON: JSON.stringify(details.allowances || []), startDate: offer.startDate || new Date(), probationMonths: offer.probationMonths ?? 6, employmentType: offer.employmentType || 'Regular', status, reportingTo: details.reportingManager, jobDescription: details.rolePurpose, paymentSchedule: details.payrollSchedule, workScheduleDays: details.workScheduleDays, workScheduleHours: details.workScheduleHours, workLocation: details.workLocation, companyBenefits: (details.benefits || []).filter(b => b.included).map(b => b.name).join(', '), offerDetails: { ...details, currency: 'PHP', appearance: mergeAppearance(details.businessUnit, details.appearance) }, draftStep: step, recipientEmail: recipient || selectedCandidate?.email, emailSubject, emailMessage, requireSignature: details.requireSignature !== false }), [offer, applicationId, details, step, recipient, selectedCandidate, selectedRequisition, previewLogoUrl, emailSubject, emailMessage]);
  const persist = useCallback(async (manual = false) => { if (offer.approvalStatus === 'Approved' && !dirty) return offer as Offer; if (!applicationId) { if (manual) setErrors({ applicationId: 'Select a candidate before saving this draft.' }); return null; } setSaveState('saving'); try { const saved = await onSave(buildOffer()); setSavedTerms(offerBuilderTermsSnapshot(applicationId, saved, details)); setOffer(saved); const when = saved.lastSavedAt || new Date(); setLastSaved(when); setSaveState('saved'); localStorage.setItem(localKey, JSON.stringify({ ...snapshot(), offer: saved })); return saved; } catch (error: any) { setSaveState('error'); setErrors(value => ({ ...value, send: error?.message || 'Unable to save this offer.' })); return null; } }, [applicationId, onSave, buildOffer, localKey, snapshot, details, dirty, offer]);
  useEffect(() => { if (!dirty || !applicationId || sending || offer.approvalStatus === 'Approved') return; const timer = window.setTimeout(() => void persist(), 900); return () => window.clearTimeout(timer); }, [dirty, applicationId, sending, offer.approvalStatus, persist]);

  const validate = () => { const next: Errors = {}; const endRequired = employmentEndDateRequired(offer.employmentType, details.customEndDateApplies); if (!applicationId) next.applicationId = 'Candidate is required.'; if (!details.jobTitle?.trim()) next.jobTitle = 'Job title is required.'; if (!details.rolePurpose?.trim()) next.rolePurpose = 'Role purpose is required.'; if (!(details.responsibilities || []).some(i => i.label.trim())) next.responsibilities = 'Add at least one responsibility.'; if (details.compensationEntered !== true && !Number(details.grossMonthlySalary ?? offer.basePay ?? 0)) next.salary = 'Monthly salary is required.'; if (!offer.employmentType) next.employmentType = 'Employment type is required.'; if (offer.employmentType === 'Custom' && !offer.employmentTypeCustomName?.trim()) next.customEmploymentType = 'Enter the custom employment type.'; if (!offer.startDate) next.startDate = 'Start date is required.'; if (endRequired && !offer.employmentEndDate) next.employmentEndDate = 'Employment end date is required for this employment type.'; if (offer.startDate && offer.employmentEndDate && new Date(offer.employmentEndDate) <= new Date(offer.startDate)) next.employmentEndDate = 'Employment end date must be later than the start date.'; if (!offer.offerExpirationDate) next.expiration = 'Offer expiration date is required.'; if (!(details.benefits || []).some(i => i.included)) next.benefits = 'Select at least one benefit.'; if (!details.termsReviewed) next.terms = 'Confirm that the offer terms were reviewed.'; setErrors(next); return Object.keys(next).length === 0; };
  const changeEmploymentType = (employmentType: Offer['employmentType']) => {
    setOffer(current => ({
      ...current,
      employmentType,
      employmentTypeCustomName: employmentType === 'Custom' ? current.employmentTypeCustomName : undefined,
      employmentEndDate: employmentType === 'Regular'
        ? undefined
        : employmentType === 'Probationary' && !current.employmentEndDate
          ? suggestedProbationEndDate(current.startDate, current.probationMonths || 6)
          : current.employmentEndDate,
    }));
    if (employmentType !== 'Custom') setDetails(current => ({ ...current, customEndDateApplies: false }));
    setErrors(current => ({ ...current, employmentType: '', customEmploymentType: '', employmentEndDate: '' }));
  };
  const saveDefaultClause = async () => {
    if (!offer.offerTemplateId) { setDefaultClauseState('error'); return; }
    setDefaultClauseState('saving');
    const { data, error } = await supabase.from('job_offer_templates').select('template_data').eq('id', offer.offerTemplateId).single();
    if (error) { setDefaultClauseState('error'); return; }
    const result = await supabase.from('job_offer_templates').update({ template_data: { ...(data?.template_data || {}), additionalTerms: details.additionalTerms || '' } }).eq('id', offer.offerTemplateId);
    setDefaultClauseState(result.error ? 'error' : 'saved');
  };
  const close = () => { if (dirty && !window.confirm('You have unsaved changes. Leave the offer builder?')) return; initialized.current = false; onClose(); };
  const uploadLogo = async (file?: File) => {
    if (!file) return;
    if (!selectedBusinessUnitId) {
      setErrors(value => ({ ...value, logo: 'Select a candidate with an assigned business unit before uploading its logo.' }));
      return;
    }
    setLogoBusy(true);
    setErrors(value => ({ ...value, logo: '' }));
    try {
      const saved = await saveBusinessUnitLogo(selectedBusinessUnitId, file);
      onBusinessUnitLogoChange?.(selectedBusinessUnitId, saved.url);
      setOffer(value => ({ ...value, logoUrl: saved.url, logoPath: undefined }));
    } catch (error: any) {
      setErrors(value => ({ ...value, logo: error?.message || 'Unable to upload the business-unit logo. Retry.' }));
    } finally {
      setLogoBusy(false);
    }
  };
  const removeLogo = async () => {
    if (!selectedBusinessUnitId) return;
    setLogoBusy(true);
    setErrors(value => ({ ...value, logo: '' }));
    try {
      await removeBusinessUnitLogo(selectedBusinessUnitId);
      onBusinessUnitLogoChange?.(selectedBusinessUnitId, null);
      setOffer(value => ({ ...value, logoUrl: '', logoPath: undefined }));
    } catch (error: any) {
      setErrors(value => ({ ...value, logo: error?.message || 'Unable to remove the business-unit logo.' }));
    } finally {
      setLogoBusy(false);
    }
  };
    const uploadBackground = async (file?: File) => { if (!file) return; if (!['image/png','image/jpeg'].includes(file.type)) { setErrors(v => ({ ...v, background: 'Use a PNG or JPG file.' })); return; } if (file.size > 5 * 1024 * 1024) { setErrors(v => ({ ...v, background: 'Background image must be 5MB or smaller.' })); return; } setBackgroundBusy(true); try { const path = `backgrounds/${user?.id || 'user'}/${Date.now()}.${file.name.split('.').pop()?.toLowerCase() || 'jpg'}`; const result = await supabase.storage.from('offer-assets').upload(path, file, { contentType: file.type }); if (result.error) throw result.error; const signed = await supabase.storage.from('offer-assets').createSignedUrl(path, 60 * 60 * 24 * 7); setDetails(value => ({ ...value, appearance: { ...mergeAppearance(value.businessUnit, value.appearance), backgroundImagePath: path, backgroundImageUrl: signed.data?.signedUrl || '' } })); } catch (error: any) { setErrors(value => ({ ...value, background: error?.message || 'Unable to upload background.' })); } finally { setBackgroundBusy(false); } };
  const downloadPdf = async () => downloadOfferPdf(offer, details, candidateName, details.businessUnit || 'The Nextperience');
  const previewHtml = (approved: Offer, approvedDetails: OfferBuilderDetails) => `<h1>Employment Offer: ${escapeHtml(approvedDetails.jobTitle || '')}</h1><p>Dear ${escapeHtml(selectedCandidate?.firstName || 'Candidate')},</p><p>${escapeHtml(emailMessage).replace(/\n/g, '<br>')}</p><p><b>Monthly salary:</b> ${escapeHtml(peso(approvedDetails.grossMonthlySalary))}</p><p>${escapeHtml(offerText(approved,approvedDetails))}</p><p><b>Start date:</b> ${escapeHtml(toDateValue(approved.startDate))}</p><p><b>Attached:</b> Employment Offer PDF and Pre-employment Checklist PDF.</p><p>Please use the secure link below to review and sign your offer. You can bring the checklist and applicable documents for HR verification.</p>`;
  const prepareSend = async () => {
    if (offer.approvalStatus === 'Approved') {
      if (dirty) { setErrors(value => ({ ...value, send: 'You have unsaved changes to approved terms. Save them and request approval again, or reopen the approved offer to send its original terms.' })); return; }
      try {
        const approved = await getApprovedOfferForSend(offer.id || '');
        const approvedDetails = { ...blankDetails(), ...approved.offerDetails };
        setSavedTerms(offerBuilderTermsSnapshot(approved.applicationId, approved, approvedDetails));
        setOffer(approved);
        setDetails(approvedDetails);
        setRecipient(current => current || selectedCandidate?.email || approved.recipientEmail || '');
        setErrors(value => ({ ...value, send: '' }));
        setShowSend(true);
      } catch (error: any) { setErrors(value => ({ ...value, send: error?.message || 'Unable to load the approved offer.' })); }
      return;
    }
    if (!validate()) { setStep(STEPS.length); return; }
    const saved = await persist(true);
    if (!saved) return;
    setOffer(saved);
    if (saved.approvalStatus === 'Pending Approval') { setErrors(value => ({ ...value, send: 'This offer is awaiting approval.' })); return; }
    if (onRequestApproval) { onRequestApproval(saved); return; }
    setErrors(value => ({ ...value, send: 'This offer must complete approval before it can be sent.' }));
  };
  const send = async () => {
    if (dirty) { setErrors(value => ({ ...value, send: 'Offer terms changed. Save the revision and request approval again before sending.' })); return; }
    if (!recipient.trim()) { setErrors(value => ({ ...value, send: 'Recipient email is required.' })); return; }
    if (!gmailConnection.connected) { setErrors(value => ({ ...value, send: gmailConnection.lastError || 'Connect Gmail to send this offer.' })); return; }
    setSending(true);
    try {
      const approved = await getApprovedOfferForSend(offer.id || '');
      const approvedDetails = approved.offerDetails;
      const pdf = await buildOfferPdf(approved, approvedDetails, candidateName, approvedDetails.businessUnit || 'The Nextperience');
      const pdfBase64 = String(pdf.output('datauristring')).split(',')[1] || '';
      if (!pdfBase64) throw new Error('Unable to generate the offer PDF attachment.');
      const safeCandidate = (candidateName || 'Candidate').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const checklist = buildPreEmploymentChecklistPdf({ candidateName, position: approvedDetails.jobTitle || '', businessUnit: approvedDetails.businessUnit || '', department: approvedDetails.department || '' });
      const checklistBase64 = String(checklist.output('datauristring')).split(',')[1] || '';
      if (!checklistBase64) throw new Error('Unable to generate the pre-employment checklist.');
      const sent = await onSend(approved, recipient.trim(), emailSubject, emailMessage, previewHtml(approved, approvedDetails), [
        { filename: `Employment_Offer_${safeCandidate || 'Candidate'}.pdf`, contentBase64: pdfBase64, contentType: 'application/pdf' },
        { filename: `Pre_Employment_Checklist_${safeCandidate || 'Candidate'}.pdf`, contentBase64: checklistBase64, contentType: 'application/pdf' },
      ]);
      setSavedTerms(offerBuilderTermsSnapshot(applicationId, sent, details));
      setOffer(sent);
      setSaveState('saved'); setLastSaved(sent.lastSavedAt || new Date());
      localStorage.removeItem(localKey);
      const delivery = (sent.offerDetails as any)?.emailDelivery;
      if (delivery?.status === 'failed') {
        setErrors(value => ({ ...value, send: `The secure link is live, but email delivery failed. ${delivery.error || 'Retry after checking the Gmail connection.'}` }));
        setShowSend(false);
      } else { setErrors(value => ({ ...value, send: '' })); setShowSend(false); }
    } catch (error: any) { setErrors(value => ({ ...value, send: error?.message || 'Unable to send offer. Retry.' })); }
    finally { setSending(false); }
  };
  const updateBenefit = (id: string, changes: Partial<OfferBenefit>) => setDetails(v => ({ ...v, benefits: (v.benefits || []).map(b => b.id === id ? { ...b, ...changes } : b) }));
  const updateGrowth = (id: string, changes: Partial<OfferGrowthItem>) => setDetails(v => ({ ...v, growthItems: (v.growthItems || []).map(g => g.id === id ? { ...g, ...changes } : g) }));
  const includedBenefits = (details.benefits || []).filter(b => b.included); const includedGrowth = (details.growthItems || []).filter(g => g.included); const monthlyPackage = offerMonthlyPackage(offer, details); const totalPackage = monthlyPackage.total === undefined ? undefined : monthlyPackage.total * 12;
  const saveText = saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Unable to save. Retry' : offer.approvalStatus === 'Approved' && dirty ? 'Changes require new approval' : offer.approvalStatus === 'Approved' ? 'Approved · ready to send' : offer.approvalStatus === 'Pending Approval' ? 'Pending HR and BOD approval' : lastSaved ? 'Draft saved just now' : 'Draft not saved yet';
  if (!isOpen) return null;

  return createPortal(<div className="fixed inset-0 z-[100] flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950">
    {offer.offerTemplateName && <div className="border-b border-violet-200 bg-violet-50 px-6 py-2 text-center text-sm text-violet-800 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-200">Using template: <strong>{offer.offerTemplateName}</strong> · saved as an independent offer snapshot</div>}
    {offer.approvalStatus === 'Approved' && <div className="border-b border-emerald-200 bg-emerald-50 px-6 py-2 text-center text-sm font-semibold text-emerald-800">BOD approved. Publish and send the offer to the candidate when ready. Changes to approved terms require a new approval.</div>}
    <header className="border-b border-slate-200 bg-white px-4 py-4 dark:border-slate-800 dark:bg-slate-900 sm:px-7"><div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4"><div><button onClick={close} className="text-sm font-semibold text-violet-700">← Back to Offers</button><h1 className="mt-1 text-2xl font-black text-slate-950 dark:text-white">Offer Builder</h1><p className="text-sm text-slate-500">A clear, valuable package that is easy to understand.</p></div><div className="flex flex-wrap items-center gap-2"><span className={`mr-2 text-xs font-semibold ${saveState === 'error' ? 'text-rose-600' : saveState === 'saving' ? 'text-amber-600' : 'text-emerald-600'}`}>{saveText}{lastSaved && saveState !== 'saving' ? ` · ${lastSaved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span><Button variant="secondary" disabled={saveState === 'saving' || (offer.approvalStatus === 'Approved' && !dirty)} onClick={() => void persist(true)}>Save Draft</Button><Button variant="secondary" onClick={() => { setPreviewPage(1); setShowPreview(true); }}>Preview Offer</Button><Button disabled={offer.approvalStatus === 'Pending Approval'} onClick={() => void prepareSend()}>{offer.approvalStatus === 'Approved' ? 'Publish & Send Offer' : offer.approvalStatus === 'Pending Approval' ? 'Awaiting Approval' : 'Request Offer Approval'}</Button><button onClick={close} aria-label="Close offer builder" className="rounded-xl border border-slate-200 px-3 py-2 text-lg text-slate-600 hover:bg-slate-100">× <span className="text-sm">Close</span></button></div></div></header>
    <div className="border-b border-slate-200 bg-white px-4 py-4 dark:border-slate-800 dark:bg-slate-900"><div className="mx-auto grid max-w-[1500px] grid-cols-2 gap-2 md:grid-cols-6">{STEPS.map((label, index) => { const number = index + 1; const pending = number > step; return <button type="button" key={label} onClick={() => setStep(number)} className="flex items-center gap-2 text-left"><span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${pending ? 'bg-slate-200 text-slate-500' : 'bg-violet-600 text-white'}`}>{number < step ? '✓' : number}</span><span className={`hidden text-xs font-semibold sm:block ${pending ? 'text-slate-500' : 'text-violet-700 dark:text-violet-300'}`}>{label}</span></button>; })}</div></div>
    <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-7"><div className="mx-auto grid max-w-[1600px] gap-6 xl:grid-cols-[minmax(0,1fr),360px]"><div className="space-y-5">
      {step === 1 && <><Card title="Role & Job Details" subtitle="Start with the candidate and the reason this role exists."><div className="grid gap-4 md:grid-cols-2"><div className="md:col-span-2"><Field label="Candidate" required error={errors.applicationId}><button type="button" onClick={() => setPickerOpen(v => !v)} className={`${inputClass} text-left`}>{selectedCandidate ? `${candidateName} — ${selectedRequisition?.title || selectedApplication?.roleTitleSnapshot || 'Job requisition not linked'}` : applicationId ? 'Linked candidate unavailable — refresh applicant records' : 'Search and select a candidate'}</button>{pickerOpen && <div className="mt-2 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:bg-slate-900"><input autoFocus className={inputClass} placeholder="Search by name, position, or email" value={search} onChange={e => setSearch(e.target.value)}/><div className="mt-2 max-h-56 overflow-y-auto">{!applicants.length && <p role="status" className="p-3 text-sm text-slate-500">No matching active applicants found. Try another name, position, or email.</p>}{applicants.map(({ app, candidate, req }) => <button type="button" key={app.id} onClick={() => { setApplicationId(app.id); setPickerOpen(false); setErrors({}); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-violet-50 dark:hover:bg-slate-800"><b>{candidate?.firstName} {candidate?.lastName} — {req?.title || app.roleTitleSnapshot || 'Job requisition not linked'}</b><span className="block text-xs text-slate-500">{businessUnits.find(b => b.id === req?.businessUnitId)?.name || 'Business unit'} · {app.stage} · {candidate?.email}</span></button>)}</div></div>}{applicationId && !selectedCandidate && <p role="alert" className="mt-2 text-sm text-amber-700">The linked applicant record is not loaded or is outside your access. Close the builder and refresh the applicant records before continuing.</p>}{selectedCandidate && !selectedRequisition && <p className="mt-2 text-sm text-amber-700">This applicant has no accessible linked job requisition. Link an approved Job Order before requesting approval or sending the offer.</p>}</Field></div><Input label="Job title *" value={details.jobTitle || ''} error={errors.jobTitle} onChange={e => setDetails(v => ({ ...v, jobTitle: e.target.value }))}/><Input label="Reporting manager" value={details.reportingManager || ''} onChange={e => setDetails(v => ({ ...v, reportingManager: e.target.value }))}/><Input label="Department" value={details.department || ''} onChange={e => setDetails(v => ({ ...v, department: e.target.value }))}/><Input label="Business unit" value={details.businessUnit || ''} onChange={e => setDetails(v => ({ ...v, businessUnit: e.target.value }))}/><Input label="Job code" value={details.jobCode || ''} onChange={e => setDetails(v => ({ ...v, jobCode: e.target.value }))}/><Field label="Employment type" required error={errors.employmentType}><select className={inputClass} value={offer.employmentType || 'Regular'} onChange={e => changeEmploymentType(e.target.value as Offer['employmentType'])}>{OFFER_EMPLOYMENT_TYPES.map(type => <option key={type} value={type}>{type}</option>)}</select></Field>{offer.employmentType === 'Custom' && <div className="md:col-span-2"><Input label="Custom employment-type name *" value={offer.employmentTypeCustomName || ''} error={errors.customEmploymentType} onChange={e => setOffer(v => ({ ...v, employmentTypeCustomName: e.target.value }))}/></div>}<div className="md:col-span-2"><Field label="Optional personal note"><textarea className={textAreaClass} maxLength={500} value={details.personalNote || ''} onChange={e => setDetails(v => ({ ...v, personalNote: e.target.value }))}/></Field></div></div></Card>
        <Card title="Business-unit logo" subtitle="Saved to the selected business unit · PNG, JPG, JPEG, WEBP, or SVG · maximum 2MB"><div className="flex flex-wrap items-center gap-4"><img src={previewLogoUrl} alt={savedBusinessUnitLogo ? "Saved business-unit logo preview" : "Default company logo preview"} className="h-20 w-48 rounded-xl border bg-white object-contain p-2"/><label className="cursor-pointer rounded-xl border border-violet-300 px-4 py-2 text-sm font-semibold text-violet-700">{logoBusy ? 'Saving…' : savedBusinessUnitLogo ? 'Replace logo' : 'Upload logo'}<input type="file" className="hidden" disabled={!selectedBusinessUnitId || logoBusy} accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml" onChange={e => { void uploadLogo(e.target.files?.[0]); e.currentTarget.value = ''; }}/></label>{savedBusinessUnitLogo && <button type="button" disabled={logoBusy} onClick={() => void removeLogo()} className="text-sm font-semibold text-rose-600 disabled:opacity-50">Remove</button>}</div>{!selectedBusinessUnitId && <p className="mt-2 text-xs text-amber-700">Select an application linked to a business unit to manage its logo.</p>}{errors.logo && <p role="alert" className="mt-2 text-xs text-rose-600">{errors.logo}</p>}</Card>
        <Card title="Job Description"><Field label="Role Purpose" required error={errors.rolePurpose} helper="Briefly explain why this role exists and the impact the employee is expected to make."><textarea className={textAreaClass} value={details.rolePurpose || ''} onChange={e => setDetails(v => ({ ...v, rolePurpose: e.target.value }))}/></Field><div className="mt-5"><Field label="Key Responsibilities" required error={errors.responsibilities}><ListEditor items={details.responsibilities || []} onChange={responsibilities => setDetails(v => ({ ...v, responsibilities }))} addLabel="Add responsibility" placeholders={['Lead smooth daily operations', 'Coach and support the team', 'Maintain accurate reports']}/></Field></div></Card>
        <Card title="What Success Looks Like" subtitle="Define 3–6 measurable outcomes."><ListEditor items={details.successOutcomes || []} min={3} max={6} onChange={successOutcomes => setDetails(v => ({ ...v, successOutcomes }))} addLabel="Add success outcome" placeholders={['Smooth daily operations', 'High guest satisfaction', 'Accurate reporting', 'Strong team performance']}/></Card>
        <Card title="First 90 Days"><div className="grid gap-4 lg:grid-cols-3">{(['30','60','90'] as const).map(day => <div key={day} className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800"><p className="font-bold text-violet-700">First {day} Days</p><textarea className={textAreaClass} placeholder="Milestone description" value={details.milestones?.[day]?.description || ''} onChange={e => setDetails(v => ({ ...v, milestones: { ...(v.milestones || blankDetails().milestones!), [day]: { ...(v.milestones?.[day] || {}), description: e.target.value } } }))}/><input className={inputClass} placeholder="Optional success criteria" value={details.milestones?.[day]?.successCriteria || ''} onChange={e => setDetails(v => ({ ...v, milestones: { ...(v.milestones || blankDetails().milestones!), [day]: { ...(v.milestones?.[day] || {}), successCriteria: e.target.value } } }))}/></div>)}</div></Card></>}
      {step === 2 && <>
        <Card title="Compensation" subtitle="All offer compensation is shown in Philippine Peso (PHP).">
          <div className="grid gap-4 md:grid-cols-2">
            <Input label="Basic / gross monthly salary *" unit="₱" type="number" min="0" value={details.grossMonthlySalary ?? ''} error={errors.salary} onChange={event => {
              const entered = event.target.value !== '';
              const amount = entered ? Number(event.target.value) : undefined;
              setDetails(current => ({ ...current, currency: 'PHP', annualView: current.annualView==='confirmed'?'illustration':current.annualView, compensationEntered: entered, grossMonthlySalary: amount, grossAnnualizedSalary: entered ? Number(amount) * 12 : undefined }));
              setOffer(current => ({ ...current, basePay: amount ?? 0, basePaySpecified: entered }));
            }}/>
            <Input label="Gross annualized salary" unit="₱" value={details.grossAnnualizedSalary ?? ''} placeholder="—" readOnly/>
            <Field label="Currency"><select className={inputClass} value="PHP" disabled><option value="PHP">Philippine Peso (PHP)</option></select></Field>
            <Field label="Pay frequency"><select className={inputClass} value={details.payFrequency || 'Monthly'} onChange={event => setDetails(current => ({ ...current, payFrequency: event.target.value }))}><option>Monthly</option><option>Semi-monthly</option><option>Weekly</option></select></Field>
            <Input label="Payroll schedule" value={details.payrollSchedule || ''} onChange={event => setDetails(current => ({ ...current, payrollSchedule: event.target.value }))}/>
            <Input label="Probationary period (months)" type="number" min="0" value={offer.probationMonths ?? 6} onChange={event => setOffer(current => ({ ...current, probationMonths: Number(event.target.value) }))}/>
            <Input label="Probationary salary" unit="₱" type="number" value={details.probationarySalary ?? ''} onChange={event => setDetails(current => ({ ...current, probationarySalary: event.target.value === '' ? undefined : Number(event.target.value) }))}/>
            <Input label="Regularization salary" unit="₱" type="number" value={details.regularizationSalary ?? ''} onChange={event => setDetails(current => ({ ...current, regularizationSalary: event.target.value === '' ? undefined : Number(event.target.value) }))}/>
            <Input label="Overtime eligibility" value={details.overtimeEligibility || ''} placeholder="Eligible / Not eligible / Per policy" onChange={event => setDetails(current => ({ ...current, overtimeEligibility: event.target.value }))}/>
            <Input label="Commission or incentive" value={details.commissionOrIncentive || ''} placeholder="Estimated or performance-based" onChange={event => setDetails(current => ({ ...current, commissionOrIncentive: event.target.value }))}/>
            <div className="md:col-span-2"><Input label="Bonus eligibility" value={details.bonusEligibility || ''} placeholder="Subject to company policy and eligibility" onChange={event => setDetails(current => ({ ...current, bonusEligibility: event.target.value }))}/></div>
          </div>
        </Card>
        <Card title="Annual pay illustration" subtitle="Confirm basic salary and coverage before using the estimate. Select off for bundled gross rates or special arrangements.">
          <label className="block text-sm font-semibold">13th-month treatment
            <select className={inputClass} value={details.annualView || 'off'} onChange={event=>setDetails(current=>({...current,annualView:event.target.value as OfferBuilderDetails['annualView']}))}>
              <option value="illustration">Show conditional illustration if eligible</option>
              <option value="confirmed">HR confirmed eligible monthly basic salary</option>
              <option value="off">Off — needs individual review</option>
            </select>
          </label>
          <OfferPay offer={offer} details={details}/>
        </Card>
        <Card title="Allowances" subtitle="Mark guaranteed allowances separately from estimates.">
          <div className="space-y-3">{(details.allowances || []).map(item => <div key={item.id} className="grid gap-3 rounded-xl border p-3 sm:grid-cols-[1fr,180px,130px,40px]"><input className={inputClass} placeholder="Allowance name" value={item.name} onChange={event => setDetails(current => ({ ...current, allowances: (current.allowances || []).map(allowance => allowance.id === item.id ? { ...allowance, name: event.target.value } : allowance) }))}/><input className={inputClass} type="number" placeholder="Amount" value={item.amount ?? ''} onChange={event => setDetails(current => ({ ...current, allowances: (current.allowances || []).map(allowance => allowance.id === item.id ? { ...allowance, amount: Number(event.target.value) } : allowance) }))}/><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={item.guaranteed} onChange={event => setDetails(current => ({ ...current, allowances: (current.allowances || []).map(allowance => allowance.id === item.id ? { ...allowance, guaranteed: event.target.checked } : allowance) }))}/> Guaranteed</label><button onClick={() => setDetails(current => ({ ...current, allowances: (current.allowances || []).filter(allowance => allowance.id !== item.id) }))} className="text-rose-600">×</button></div>)}</div>
          <button type="button" onClick={() => setDetails(current => ({ ...current, allowances: [...(current.allowances || []), { id: uid(), name: '', amount: 0, guaranteed: true } as OfferAllowance] }))} className="mt-3 text-sm font-semibold text-violet-700">+ Add allowance</button>
          <p className="mt-4 text-xs text-slate-500">Bonuses and incentives may depend on company policy, eligibility, or performance. Annualized salary is gross monthly salary × 12.</p>
        </Card>
      </>}
      {step === 3 && <><Card title="Schedule & Location" subtitle="Set clear expectations about when and where work happens."><div className="grid gap-4 md:grid-cols-2"><Input label="Start date *" type="date" error={errors.startDate} value={toDateValue(offer.startDate)} onChange={e => { const startDate = new Date(`${e.target.value}T00:00:00`); setOffer(v => ({ ...v, startDate, employmentEndDate: v.employmentType === 'Probationary' && !v.employmentEndDate ? suggestedProbationEndDate(startDate, v.probationMonths || 6) : v.employmentEndDate })); }}/>{employmentEndDateApplies(offer.employmentType, details.customEndDateApplies) ? <Input label={`Employment end date${employmentEndDateRequired(offer.employmentType, details.customEndDateApplies) ? ' *' : ''}`} type="date" error={errors.employmentEndDate} value={toDateValue(offer.employmentEndDate)} onChange={e => setOffer(v => ({ ...v, employmentEndDate: e.target.value ? new Date(`${e.target.value}T00:00:00`) : undefined }))}/> : <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600"><b>Employment end date</b><span className="mt-1 block text-xs">Not applicable for regular employment.</span></div>}{offer.employmentType === 'Custom' && <label className="md:col-span-2 flex items-start gap-3 rounded-xl border border-slate-200 p-4 text-sm"><input type="checkbox" className="mt-1" checked={!!details.customEndDateApplies} onChange={e => { setDetails(v => ({ ...v, customEndDateApplies: e.target.checked })); if (!e.target.checked) setOffer(v => ({ ...v, employmentEndDate: undefined })); }}/><span><b>This custom employment type has an end date</b><span className="block text-slate-500">When enabled, the employment end date is required.</span></span></label>}<Input label="Offer expiration date *" type="date" error={errors.expiration} value={toDateValue(offer.offerExpirationDate)} onChange={e => setOffer(v => ({ ...v, offerExpirationDate: new Date(`${e.target.value}T00:00:00`) }))}/><div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800"><b>Candidate response deadline</b><span className="mt-1 block text-xs">Offer expiration is separate from the employment end date.</span></div><Input label="Work location" value={details.workLocation || ''} onChange={e => setDetails(v => ({ ...v, workLocation: e.target.value }))}/><Field label="Work setup"><select className={inputClass} value={details.workSetup || 'Onsite'} onChange={e => setDetails(v => ({ ...v, workSetup: e.target.value }))}><option>Onsite</option><option>Hybrid</option><option>Remote</option></select></Field><Input label="Work days" placeholder="Monday to Friday" value={details.workScheduleDays || ''} onChange={e => setDetails(v => ({ ...v, workScheduleDays: e.target.value }))}/><Input label="Work hours" placeholder="9:00 AM to 6:00 PM" value={details.workScheduleHours || ''} onChange={e => setDetails(v => ({ ...v, workScheduleHours: e.target.value }))}/></div></Card><Card title="Additional Terms & Conditions" subtitle="This clause is stored with this offer and appears exactly in the preview and generated letter."><Field label="Offer-specific terms"><textarea className={`${textAreaClass} min-h-[180px] whitespace-pre-wrap`} value={details.additionalTerms ?? DEFAULT_ADDITIONAL_OFFER_TERMS} onChange={e => { setDetails(v => ({ ...v, additionalTerms: e.target.value })); setDefaultClauseState('idle'); }}/></Field><div className="mt-3 flex flex-wrap items-center gap-3"><Button variant="secondary" disabled={!offer.offerTemplateId || defaultClauseState === 'saving'} onClick={() => void saveDefaultClause()}>{defaultClauseState === 'saving' ? 'Saving…' : 'Save as Default Clause'}</Button><p className={`text-xs ${defaultClauseState === 'error' ? 'text-rose-600' : defaultClauseState === 'saved' ? 'text-emerald-600' : 'text-slate-500'}`}>{defaultClauseState === 'saved' ? 'Saved to the selected master template.' : defaultClauseState === 'error' ? 'Unable to save the default clause.' : offer.offerTemplateId ? 'Only the selected master template changes when you choose this action.' : 'Select a saved offer template to enable this action.'}</p></div></Card></>}
      {step === 4 && <><Card title="Benefits & Growth" subtitle="Choose what is included, then make the value and eligibility clear."><div className="grid gap-4 md:grid-cols-2">{(details.benefits || []).map(item => <article key={item.id} className={`rounded-2xl border p-4 ${item.included ? 'border-violet-300 bg-violet-50/50' : 'border-slate-200'}`}><div className="flex items-start justify-between gap-3"><div><p className="font-bold">{item.name}</p><p className="mt-1 text-xs text-slate-500">{item.description}</p></div><input aria-label={`Include ${item.name}`} type="checkbox" checked={item.included} onChange={e => updateBenefit(item.id, { included: e.target.checked })}/></div>{item.included && <div className="mt-3 grid gap-2"><input className={inputClass} placeholder="Value or coverage (optional)" value={item.value || ''} onChange={e => updateBenefit(item.id, { value: e.target.value })}/><label className="text-xs font-semibold text-slate-700">Fixed monthly cash amount (₱, if applicable)<input className={inputClass} type="number" min="0" value={item.monthlyAmount ?? ''} onChange={e => updateBenefit(item.id, { monthlyAmount: e.target.value === '' ? undefined : Number(e.target.value) })}/></label><input className={inputClass} placeholder="Eligibility" value={item.eligibility || ''} onChange={e => updateBenefit(item.id, { eligibility: e.target.value })}/><input className={inputClass} placeholder="Optional notes" value={item.notes || ''} onChange={e => updateBenefit(item.id, { notes: e.target.value })}/></div>}</article>)}</div>{errors.benefits && <p className="mt-3 text-xs text-rose-600">{errors.benefits}</p>}</Card><Card title="Career Growth Journey" subtitle="Describe opportunities and review points without inventing guarantees."><div className="space-y-3">{(details.growthItems || []).map(item => <div key={item.id} className="grid gap-3 rounded-xl border p-3 sm:grid-cols-[28px,220px,1fr]"><input type="checkbox" checked={item.included} onChange={e => updateGrowth(item.id, { included: e.target.checked })}/><input className={inputClass} value={item.name} onChange={e => updateGrowth(item.id, { name: e.target.value })}/><input className={inputClass} value={item.description} onChange={e => updateGrowth(item.id, { description: e.target.value })}/></div>)}</div></Card></>}
      {step === 5 && <><OfferAppearanceEditor businessUnit={details.businessUnit || ''} businessUnits={businessUnits} appearance={details.appearance} logoUrl={previewLogoUrl} backgroundBusy={backgroundBusy} onBusinessUnitChange={(businessUnit, appearance) => { const unit = businessUnits.find(item => item.name === businessUnit); setDetails(value => ({ ...value, businessUnit, appearance })); if (unit && businessUnitLogos[unit.id]) setOffer(value => ({ ...value, logoUrl: businessUnitLogos[unit.id] })); }} onChange={appearance => setDetails(value => ({ ...value, appearance }))} onBackgroundUpload={file => void uploadBackground(file)} onRemoveBackground={() => setDetails(value => ({ ...value, appearance: { ...mergeAppearance(value.businessUnit, value.appearance), backgroundImagePath: '', backgroundImageUrl: '' } }))}/><Card title="Live offer preview" subtitle="Updates instantly as you change the brand, colors, typography, or layout."><div className="max-h-[720px] overflow-auto rounded-xl bg-slate-100 p-3"><div className="origin-top scale-[.72] sm:scale-[.82]"><OfferDocument page={1} offer={offer} details={details} candidateName={candidateName} companyName={details.businessUnit || 'The Nextperience'} logoUrl={previewLogoUrl}/></div></div>{errors.background && <p className="mt-2 text-xs text-rose-600">{errors.background}</p>}</Card></>}
      {step === 6 && <><Card title="Review & Send" subtitle="Resolve every required item before sending."><div className="grid gap-2 sm:grid-cols-2">{[['Candidate selected', !!applicationId, errors.applicationId], ['Job title defined', !!details.jobTitle, errors.jobTitle], ['Role purpose completed', !!details.rolePurpose, errors.rolePurpose], ['Responsibilities completed', !!details.responsibilities?.some(r => r.label), errors.responsibilities], ['Salary defined', !!details.grossMonthlySalary, errors.salary], ['Annualized salary calculated', !!details.grossAnnualizedSalary, ''], ['Employment type defined', !!employmentTypeLabel(offer), errors.employmentType || errors.customEmploymentType], ['Employment end date valid', !employmentEndDateRequired(offer.employmentType, details.customEndDateApplies) || !!offer.employmentEndDate, errors.employmentEndDate], ['Benefits defined', !!includedBenefits.length, errors.benefits], ['Start date defined', !!offer.startDate, errors.startDate], ['Offer expiration date defined', !!offer.offerExpirationDate, errors.expiration], ['Additional terms recorded', details.additionalTerms !== undefined, ''], ['Terms reviewed', !!details.termsReviewed, errors.terms], ['Logo added or default confirmed', !!offer.logoUrl, '']].map(([label, ok, error]) => <div key={String(label)} className={`rounded-xl border p-3 text-sm ${ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}><b>{ok ? '✓' : '○'} {label}</b>{error && <span className="block text-xs">{error}</span>}</div>)}</div><label className="mt-5 flex items-start gap-3 rounded-xl border p-4 text-sm"><input type="checkbox" className="mt-1" checked={!!details.termsReviewed} onChange={e => setDetails(v => ({ ...v, termsReviewed: e.target.checked }))}/><span><b>I have reviewed the offer terms.</b><span className="block text-slate-500">Guaranteed, estimated, and performance-based items are distinguished accurately.</span></span></label>{errors.terms && <p className="mt-2 text-xs text-rose-600">{errors.terms}</p>}{errors.send && <p className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errors.send}</p>}</Card><div className="flex justify-center"><Button size="lg" onClick={() => { validate(); setShowPreview(true); }}>Preview final offer</Button></div></>}
    </div><aside className="xl:sticky xl:top-0 xl:self-start"><div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900"><div className="bg-gradient-to-r from-[#071832] to-violet-800 p-5 text-white"><p className="text-sm font-semibold">What the candidate will receive</p><div className="mt-4 rounded-xl bg-amber-50 p-4 text-amber-900"><p className="text-xs font-bold uppercase">Total fixed monthly package</p><p className="mt-1 text-3xl font-black">{peso(monthlyPackage.total)}</p><p className="text-xs">Basic {peso(monthlyPackage.basic.value)} + fixed benefits {peso(monthlyPackage.monthlyBenefits)} / month · {peso(totalPackage)} / year before 13th month</p></div></div><div className="space-y-5 p-5"><div><p className="text-xs font-bold uppercase text-slate-400">Role</p><p className="font-bold">{details.jobTitle || 'Select a role'}</p><p className="text-sm text-slate-500">{candidateName || 'Candidate'} · {details.businessUnit || 'Business unit'}</p></div><div className="grid grid-cols-2 gap-3 text-sm"><div className="rounded-xl bg-violet-50 p-3"><p className="text-xs text-slate-500">Monthly</p><b>{peso(details.grossMonthlySalary)}</b></div><div className="rounded-xl bg-amber-50 p-3"><p className="text-xs text-slate-500">Annualized</p><b>{peso(details.grossAnnualizedSalary)}</b></div></div><div><p className="font-bold">What you receive</p><div className="mt-2 flex flex-wrap gap-2">{includedBenefits.slice(0, 6).map(b => <span key={b.id} className="rounded-full bg-orange-50 px-2.5 py-1 text-xs text-orange-700">{b.name}</span>)}{includedBenefits.length > 6 && <span className="text-xs text-slate-500">+{includedBenefits.length - 6} more</span>}</div></div><div><p className="font-bold">Where you can grow</p><p className="mt-1 text-sm text-slate-500">{includedGrowth.slice(0,3).map(g => g.name).join(' → ') || 'Growth path appears here'}</p></div><div className="border-t pt-4 text-xs text-slate-500"><p>Status: <b>{offerProcessStatus({ status: offer.status || OfferStatus.Draft, approvalStatus: offer.approvalStatus })}</b></p><p>Last saved: <b>{lastSaved ? lastSaved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not yet saved'}</b></p></div></div></div></aside></div></main>
    <footer className="border-t border-slate-200 bg-white px-4 py-3 shadow-[0_-8px_20px_rgba(15,23,42,.06)] dark:border-slate-800 dark:bg-slate-900"><div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3"><button onClick={() => saveState === 'error' ? void persist(true) : undefined} className={`text-sm font-medium ${saveState === 'error' ? 'text-rose-600 underline' : saveState === 'saving' ? 'text-amber-600' : 'text-emerald-600'}`}>{saveText}</button><div className="flex flex-wrap gap-2">{step > 1 && <Button variant="secondary" onClick={() => setStep(v => v - 1)}>Back</Button>}<Button variant="secondary" isLoading={saveState === 'saving'} onClick={() => void persist(true)}>Save Draft</Button><Button variant="secondary" onClick={() => setShowPreview(true)}>Preview Offer</Button>{step < STEPS.length ? <Button onClick={() => { if (step === 1 && !applicationId) { setErrors({ applicationId: 'Select a candidate to continue.' }); return; } setStep(v => Math.min(STEPS.length, v + 1)); setErrors({}); }}>Continue</Button> : <Button isLoading={sending} disabled={offer.approvalStatus === 'Pending Approval'} onClick={() => { void prepareSend(); }}>{offer.approvalStatus === 'Approved' ? 'Publish & Send Offer' : offer.approvalStatus === 'Pending Approval' ? 'Awaiting Approval' : 'Request Offer Approval'}</Button>}</div></div></footer>
    {showPreview && <div className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-slate-100"><header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white px-4 py-3 print:hidden"><div className="flex items-center gap-2"><Button variant="secondary" onClick={() => void downloadPdf()}>Download PDF</Button><Button variant="secondary" onClick={() => window.print()}>Print</Button><button type="button" onClick={() => setFitPreview(value => !value)} className="rounded-xl border px-4 py-2 text-sm font-semibold">{fitPreview ? 'Actual size' : 'Fit to page'}</button></div><div className="flex items-center gap-3"><button aria-label="Previous page" disabled={previewPage === 1} onClick={() => setPreviewPage(value => Math.max(1, value - 1))} className="rounded-lg border px-3 py-2 disabled:opacity-40">‹</button><b className="text-sm">Page {previewPage} of 3</b><button aria-label="Next page" disabled={previewPage === 3} onClick={() => setPreviewPage(value => Math.min(3, value + 1))} className="rounded-lg border px-3 py-2 disabled:opacity-40">›</button><button onClick={() => setShowPreview(false)} aria-label="Close offer preview" className="rounded-xl border px-3 py-2 text-sm font-semibold">× Close</button></div></header><main className="flex-1 overflow-y-auto p-4 sm:p-8"><div className={`mx-auto origin-top transition-transform ${fitPreview ? 'max-w-4xl' : 'min-w-[1000px] max-w-5xl'}`}><OfferDocument page={previewPage} offer={offer} details={details} candidateName={candidateName} companyName={details.businessUnit || 'The Nextperience'} logoUrl={previewLogoUrl} previewRef={previewRef}/></div></main></div>}
    {showSend && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/70 p-4"><div className="my-6 w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"><div className="flex items-start justify-between gap-4"><div><h2 className="text-xl font-bold">Send employment offer</h2><p className="mt-1 text-sm text-slate-500">Send the offer PDF and private candidate link from your connected Gmail account.</p></div><button onClick={() => setShowSend(false)} aria-label="Close send offer" className="rounded-lg border px-3 py-2">×</button></div><div className="mt-5 grid gap-4"><div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-800"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Send from</p>{gmailLoading ? <p className="mt-1 text-slate-500">Checking Gmail connection…</p> : gmailConnection.connected && gmailConnection.email ? <p className="mt-1 font-semibold text-emerald-700 dark:text-emerald-300">Gmail: Connected as {gmailConnection.email}</p> : <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-amber-700 dark:text-amber-300">Gmail: Not connected</p><Link to="/integrations" className="font-bold text-violet-700 hover:underline dark:text-violet-300">Connect Gmail to send</Link></div>}{gmailConnection.lastError && <p className="mt-1 text-xs text-rose-600">{gmailConnection.lastError}</p>}</div><Input label="Recipient email" type="email" value={recipient} onChange={event => setRecipient(event.target.value)}/><Input label="Email subject" value={emailSubject} onChange={event => setEmailSubject(event.target.value)}/><Field label="Email message"><textarea className={textAreaClass} value={emailMessage} onChange={event => setEmailMessage(event.target.value)}/></Field><div className="rounded-xl border border-violet-200 bg-violet-50 p-4 text-sm text-slate-700 dark:border-violet-800 dark:bg-violet-950/30 dark:text-slate-200"><p className="font-bold">Included in this email</p><ul className="mt-2 list-disc space-y-1 pl-5"><li>Employment offer PDF with signature line</li><li>Pre-employment checklist PDF with the candidate’s role and business details</li><li>Secure link to review and sign the offer online</li></ul><p className="mt-2 text-xs text-slate-500">The checklist includes conditional items and HR onboarding steps. HR will confirm what applies.</p></div><div className="rounded-xl border p-4 text-sm"><p className="font-bold">Approved terms</p><p className="mt-1">Monthly salary: {peso(details.grossMonthlySalary)} · Response deadline: {toDateValue(offer.offerExpirationDate) || 'Not set'} · Signature: {offer.requireSignature !== false ? 'Required' : 'Not required'}</p><p className="mt-1 text-xs text-slate-500">These terms are locked for sending. Change them in the builder and request approval again if needed.</p></div>{offer.secureToken && <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Secure candidate link</p><p className="mt-1 break-all text-sm">{`${window.location.origin}/offer/${offer.secureToken}`}</p><button type="button" onClick={() => void navigator.clipboard.writeText(`${window.location.origin}/offer/${offer.secureToken}`)} className="mt-2 text-sm font-bold text-violet-700">Copy Secure Link</button></div>}{errors.send && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errors.send}</p>}</div><div className="mt-6 flex justify-end gap-2"><Button variant="secondary" onClick={() => setShowSend(false)}>Cancel</Button><Button isLoading={sending} disabled={gmailLoading || !gmailConnection.connected || !recipient.trim() || !emailSubject.trim() || !emailMessage.trim()} onClick={() => void send()}>{sending ? 'Sending…' : gmailConnection.connected ? 'Send Offer' : 'Connect Gmail to send'}</Button></div></div></div>}
  </div>, document.body);
};

export default OfferCreationDrawer;
