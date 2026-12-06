import { formatDate, formatDateTime } from '../utils/dateFormat';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BriefcaseBusiness, CalendarDays, Clock3, FileText, MapPin, Phone, UserRound } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { PageTitle } from '../components/ui';
import { useApp } from '../store/AppContext';
import { apiBlob, apiEnabled, apiRequest } from '../utils/api';

const cycleKey = 'bdcrm-candidate-applications-v1';
const activityKey = 'bdcrm-candidate-activities-v1';
type Candidate = { id:string; fullName:string; email?:string|null; phone?:string|null; designation?:string|null; skills?:string[]; experienceYears?:number|null; location?:string|null; source?:string|null; notes?:string|null; resumeFileName?:string|null };
type HistoryEntry = { stage:string; status:string; feedback?:string; interviewAt?:string; interviewerId?:string; changedAt:string };
type Cycle = { id:string; requirementId:string; candidate:Candidate; cycle:number; stage:string; status:string; selectionLocked:boolean; history?:HistoryEntry[] };
type CandidateActivity = { id:string; type:string; occurredAt:string; durationMinutes?:number; status:string; summary:string; nextAction?:string; nextActionDueAt?:string; loggedBy?:string; assignedTo?:string };
function localRows<T>(key:string):T[]{try{return JSON.parse(localStorage.getItem(key)||'[]') as T[]}catch{return []}}
function openResumeDb():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const request=indexedDB.open('bdcrm-candidate-resumes-v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('resumes');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}
async function localResume(id:string):Promise<Blob|undefined>{const db=await openResumeDb();const result=await new Promise<Blob|undefined>((resolve,reject)=>{const request=db.transaction('resumes','readonly').objectStore('resumes').get(id);request.onsuccess=()=>resolve(request.result as Blob|undefined);request.onerror=()=>reject(request.error)});db.close();return result}

export default function CandidatePortfolioPage(){
  const {candidateId=''}=useParams();
  const {requirements,users,notify}=useApp();
  const [candidate,setCandidate]=useState<Candidate|null>(null);
  const [cycles,setCycles]=useState<Cycle[]>([]);
  const [activities,setActivities]=useState<CandidateActivity[]>([]);
  const [loading,setLoading]=useState(true);
  const [openingResume,setOpeningResume]=useState(false);
  const requirementById=useMemo(()=>new Map(requirements.map(item=>[item.id,item])),[requirements]);
  const latestCycle=cycles.slice().sort((a,b)=>new Date(b.history?.[b.history.length-1]?.changedAt||0).getTime()-new Date(a.history?.[a.history.length-1]?.changedAt||0).getTime())[0];

  useEffect(()=>{
    let active=true;
    async function load(){
      setLoading(true);
      try{
        if(apiEnabled){
          const profile=await apiRequest<Candidate[]>(`/api/candidates?search=${encodeURIComponent(candidateId)}`);
          const selected=profile.find(item=>item.id===candidateId)||null;
          if(!selected)throw new Error('Candidate not found or unavailable to your account.');
          const applications=(await Promise.all(requirements.map(requirement=>apiRequest<Cycle[]>(`/api/requirements/${encodeURIComponent(requirement.id)}/candidates`).then(rows=>rows.map(row=>({...row,requirementId:requirement.id}))).catch(()=>[])))).flat().filter(row=>row.candidate.id===candidateId);
          const logs=await apiRequest<CandidateActivity[]>(`/api/candidates/${encodeURIComponent(candidateId)}/activities`).catch(()=>[]);
          if(active){setCandidate(selected);setCycles(applications);setActivities(logs)}
        }else{
          const applications=localRows<Cycle>(cycleKey).filter(row=>row.candidate.id===candidateId);
          const selected=applications[0]?.candidate||null;
          if(!selected)throw new Error('Candidate not found in this browser’s demo data.');
          const logs=localRows<CandidateActivity>(activityKey).filter(row=>(row as CandidateActivity & {candidateId?:string}).candidateId===candidateId);
          if(active){setCandidate(selected);setCycles(applications);setActivities(logs)}
        }
      }catch(error){if(active)notify(error instanceof Error?error.message:'Candidate profile could not be loaded.','error')}
      finally{if(active)setLoading(false)}
    }
    void load();return()=>{active=false};
  },[candidateId,requirements,notify]);

  async function viewResume(){
    if(!candidate?.resumeFileName){notify('No CV has been uploaded for this candidate.','error');return}
    const viewer=window.open('','_blank');if(!viewer){notify('Allow pop-ups to view the candidate CV.','error');return}
    setOpeningResume(true);
    try{
      let file:Blob|undefined;
      if(apiEnabled){if(!latestCycle)throw new Error('The CV is not attached to a selection attempt.');file=await apiBlob(`/api/requirements/${encodeURIComponent(latestCycle.requirementId)}/candidates/${encodeURIComponent(latestCycle.id)}/resume`)}
      else file=await localResume(candidate.id);
      if(!file)throw new Error('The uploaded CV could not be found.');
      const url=URL.createObjectURL(file);viewer.location.href=url;window.setTimeout(()=>URL.revokeObjectURL(url),60_000);
    }catch(error){viewer.close();notify(error instanceof Error?error.message:'The candidate CV could not be opened.','error')}
    finally{setOpeningResume(false)}
  }

  if(loading)return <div className="mx-auto max-w-5xl"><PageTitle title="Candidate portfolio" sub="Loading candidate profile…"/><div className="card p-6 text-sm text-muted">Loading profile and history…</div></div>;
  if(!candidate)return <div className="mx-auto max-w-5xl"><Link className="btn btn-secondary mb-4 inline-flex items-center gap-2" to="/candidates"><ArrowLeft size={15}/>Back to candidates</Link><section className="card p-8 text-center"><UserRound className="mx-auto text-slate-400" size={28}/><h2 className="mt-3 font-semibold">Candidate profile unavailable</h2><p className="mt-1 text-sm text-muted">Return to the candidate directory and select a saved profile.</p></section></div>;

  return <div className="mx-auto max-w-5xl space-y-4 pb-8">
    <Link className="btn btn-secondary inline-flex items-center gap-2" to="/candidates"><ArrowLeft size={15}/>Back to candidates</Link>
    <section className="card overflow-hidden"><div className="h-1.5 bg-gradient-to-r from-[#0f1b3d] via-pink-500 to-pink-300"/><div className="flex flex-wrap items-start justify-between gap-4 p-6"><div className="flex items-start gap-4"><div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-pink-50 text-pink-600"><UserRound size={25}/></div><div><p className="import-eyebrow">CANDIDATE PORTFOLIO</p><h1 className="text-2xl font-bold text-[#0f1b3d]">{candidate.fullName}</h1><p className="mt-1 text-base text-slate-600">{candidate.designation||'Role not listed'}</p>{latestCycle&&<span className="mt-3 inline-flex rounded-full bg-pink-50 px-3 py-1 text-xs font-semibold text-pink-700">{latestCycle.stage} · {latestCycle.status}</span>}</div></div><div className="flex flex-wrap gap-2">{candidate.resumeFileName&&<button type="button" className="btn inline-flex items-center gap-2" disabled={openingResume} onClick={()=>void viewResume()}><FileText size={15}/>{openingResume?'Opening CV…':'View CV'}</button>}</div></div></section>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[{label:'Experience',value:candidate.experienceYears==null?'Not listed':`${candidate.experienceYears} years`,icon:Clock3},{label:'Location',value:candidate.location||'Not listed',icon:MapPin},{label:'Email',value:candidate.email||'Not listed',icon:BriefcaseBusiness},{label:'Phone',value:candidate.phone||'Not listed',icon:Phone}].map(({label,value,icon:Icon})=><div className="card flex min-w-0 items-start gap-3 p-4" key={label}><span className="rounded-xl bg-slate-50 p-2.5 text-pink-600"><Icon size={17}/></span><div className="min-w-0"><span className="text-xs text-slate-500">{label}</span><b className="mt-1 block break-words text-sm text-[#0f1b3d]">{value}</b></div></div>)}</section>
    <section className="grid gap-4 lg:grid-cols-[1fr_1.25fr]"><article className="card p-5"><p className="import-eyebrow">PROFILE SUMMARY</p><h2 className="mt-1 text-lg font-bold text-[#0f1b3d]">Professional details</h2><dl className="mt-4 space-y-4"><div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Skills</dt><dd className="mt-2 flex flex-wrap gap-2">{candidate.skills?.length?candidate.skills.map(skill=><span key={skill} className="rounded-full bg-pink-50 px-3 py-1.5 text-xs font-medium text-pink-800">{skill}</span>):<span className="text-sm text-slate-500">No skills listed</span>}</dd></div><div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Source</dt><dd className="mt-1 text-sm text-slate-800">{candidate.source||'Not listed'}</dd></div><div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Resume</dt><dd className="mt-1 flex items-center gap-2 text-sm text-slate-800"><FileText size={15} className="text-pink-600"/>{candidate.resumeFileName||'No CV uploaded'}</dd></div><div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Notes</dt><dd className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{candidate.notes||'No notes added'}</dd></div></dl></article>
      <article className="card p-5"><div className="flex items-center gap-2"><BriefcaseBusiness size={17} className="text-pink-600"/><div><p className="import-eyebrow">SELECTION HISTORY</p><h2 className="text-lg font-bold text-[#0f1b3d]">Selection history</h2></div></div>{cycles.length?<div className="mt-4 space-y-3">{cycles.slice().sort((a,b)=>b.cycle-a.cycle).map(row=>{const requirement=requirementById.get(row.requirementId);return <div className="rounded-xl border border-slate-200 p-4" key={row.id}><div className="flex flex-wrap items-start justify-between gap-2"><div><b className="text-sm text-[#0f1b3d]">{requirement?.roleTitle||'Staffing requirement'}</b><p className="mt-1 text-xs text-slate-500">{requirement?.account||'Client'}{requirement?.reqCode?` · ${requirement.reqCode}`:''} · Selection attempt {row.cycle}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{row.status}</span></div><div className="mt-3 flex items-center gap-2 text-sm font-semibold text-pink-700"><span>{row.stage}</span>{row.selectionLocked&&<span className="text-xs text-emerald-700">· Selection locked</span>}</div>{row.history?.length?<div className="mt-3 space-y-2 border-l-2 border-pink-100 pl-3">{row.history.slice().reverse().map((entry,index)=><div key={`${row.id}-${index}`} className="text-xs text-slate-600"><b>{entry.stage}</b> · {entry.status}<span className="ml-2 text-slate-400">{formatDateTime(entry.changedAt)}</span>{entry.feedback&&<p className="mt-1 text-slate-500">{entry.feedback}</p>}</div>)}</div>:null}</div>})}</div>:<p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No selection attempts found for this candidate.</p>}</article></section>
    <section className="card p-5"><div className="flex items-center gap-2"><CalendarDays size={17} className="text-pink-600"/><div><p className="import-eyebrow">ACTIVITY RECORD</p><h2 className="text-lg font-bold text-[#0f1b3d]">Candidate interactions</h2></div></div>{activities.length?<div className="mt-4 divide-y divide-slate-100">{activities.slice().sort((a,b)=>new Date(b.occurredAt).getTime()-new Date(a.occurredAt).getTime()).map(item=><article className="py-3" key={item.id}><div className="flex flex-wrap items-center justify-between gap-2"><b className="text-sm text-[#0f1b3d]">{item.type} · {item.status}</b><time className="text-xs text-slate-500">{formatDateTime(item.occurredAt)}</time></div><p className="mt-1 text-sm text-slate-700">{item.summary}</p>{item.nextAction&&<p className="mt-1 text-xs text-slate-500">Next: {item.nextAction}{item.nextActionDueAt?` · due ${formatDate(item.nextActionDueAt)}`:''}</p>}<p className="mt-1 text-xs text-slate-400">{item.loggedBy?`Logged by ${item.loggedBy}`:''}{item.assignedTo?` · Assigned to ${item.assignedTo}`:''}{item.durationMinutes?` · ${item.durationMinutes} min`:''}</p></article>)}</div>:<p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No activities have been logged for this candidate yet.</p>}</section>
  </div>;
}
