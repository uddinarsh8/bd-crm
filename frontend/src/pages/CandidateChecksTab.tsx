import { useEffect, useState } from 'react';
import { Eye, FileCheck2, FileText, Image, ShieldCheck, Upload, UserRound } from 'lucide-react';
import { FancySelect } from '../components/FancySelect';
import { useApp } from '../store/AppContext';
import { apiBlob, apiEnabled, apiRequest, apiUpload } from '../utils/api';

const cycleKey='bdcrm-candidate-applications-v1';
const backgroundKey='bdcrm-candidate-background-checks-v1';
const documentKey='bdcrm-candidate-private-documents-v1';
type Candidate={id:string;fullName:string;designation?:string;email?:string;location?:string;resumeFileName?:string};
type Cycle={candidate:Candidate;cycle:number};
type Check={candidateId:string;checkType:string;status:string;provider:string|null;initiatedAt:string|null;completedAt:string|null;notes:string|null;updatedAt?:string|null};
type CandidateDocument={id:string;category:'id'|'photo';documentType?:string|null;fileName:string;contentType:string;uploadedAt:string};
const blankCheck=(candidateId=''):Check=>({candidateId,checkType:'Full background verification',status:'Not started',provider:'',initiatedAt:'',completedAt:'',notes:''});
function readLocal<T>(key:string):T[]{try{return JSON.parse(localStorage.getItem(key)||'[]') as T[]}catch{return []}}
function openDocDb():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const request=indexedDB.open('bdcrm-candidate-resumes-v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('resumes');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}
async function saveLocalFile(candidateId:string,category:'id'|'photo',file:File){const db=await openDocDb();await new Promise<void>((resolve,reject)=>{const request=db.transaction('resumes','readwrite').objectStore('resumes').put(file,`${candidateId}:${category}`);request.onsuccess=()=>resolve();request.onerror=()=>reject(request.error)});db.close()}
async function getLocalFile(candidateId:string,category:'id'|'photo'){const db=await openDocDb();const result=await new Promise<Blob|undefined>((resolve,reject)=>{const request=db.transaction('resumes','readonly').objectStore('resumes').get(`${candidateId}:${category}`);request.onsuccess=()=>resolve(request.result as Blob|undefined);request.onerror=()=>reject(request.error)});db.close();return result}

export default function CandidateChecksTab({tab,candidateId,onCandidateChange}:{tab:'background'|'identity';candidateId:string;onCandidateChange:(id:string)=>void}){
  const {notify,canEdit}=useApp();
  const [candidates,setCandidates]=useState<Candidate[]>([]);
  const [check,setCheck]=useState<Check>(blankCheck());
  const [documents,setDocuments]=useState<CandidateDocument[]>([]);
  const [idType,setIdType]=useState('Government photo ID');
  const [idFile,setIdFile]=useState<File|null>(null);
  const [photoFile,setPhotoFile]=useState<File|null>(null);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [uploading,setUploading]=useState<'id'|'photo'|''>('');
  const [viewing,setViewing]=useState<'id'|'photo'|''>('');

  useEffect(()=>{
    let active=true;
    async function loadCandidates(){
      setLoading(true);
      try{
        let people:Candidate[];
        if(apiEnabled)people=await apiRequest<Candidate[]>('/api/candidates');
        else people=[...new Map(readLocal<Cycle>(cycleKey).map(row=>row.candidate).map(person=>[person.id,person])).values()].sort((a,b)=>a.fullName.localeCompare(b.fullName));
        if(active){setCandidates(people);if(!people.some(person=>person.id===candidateId))onCandidateChange(people[0]?.id||'')}
      }catch(error){if(active)notify(error instanceof Error?error.message:'Candidate list could not be loaded.','error')}
      finally{if(active)setLoading(false)}
    }
    void loadCandidates();return()=>{active=false};
  },[candidateId,onCandidateChange]);

  useEffect(()=>{
    let active=true;
    async function loadDetails(){
      if(!candidateId){setCheck(blankCheck());setDocuments([]);return}
      try{
        if(apiEnabled){
          const [savedCheck,savedDocs]=await Promise.all([apiRequest<Check>(`/api/candidates/${encodeURIComponent(candidateId)}/background-check`),apiRequest<CandidateDocument[]>(`/api/candidates/${encodeURIComponent(candidateId)}/documents`)]);
          if(active){setCheck({...savedCheck,provider:savedCheck.provider||'',initiatedAt:savedCheck.initiatedAt||'',completedAt:savedCheck.completedAt||'',notes:savedCheck.notes||''});setDocuments(savedDocs)}
        }else{
          const checks=readLocal<Check>(backgroundKey);const saved=checks.find(row=>row.candidateId===candidateId);
          const docs=readLocal<CandidateDocument>(documentKey).filter(row=>(row as CandidateDocument&{candidateId?:string}).candidateId===candidateId);
          if(active){setCheck(saved||blankCheck(candidateId));setDocuments(docs)}
        }
      }catch(error){if(active)notify(error instanceof Error?error.message:'Candidate records could not be loaded.','error')}
    }
    void loadDetails();return()=>{active=false};
  },[candidateId,tab]);

  function chooseFile(category:'id'|'photo',file?:File){
    if(!file)return;
    const image=['image/jpeg','image/png','image/webp'].includes(file.type)||/\.(jpe?g|png|webp)$/i.test(file.name);
    const allowed=category==='id'?image||file.type==='application/pdf'||file.name.toLowerCase().endsWith('.pdf'):image;
    if(!allowed){notify(category==='id'?'Upload an ID as PDF, JPG, PNG, or WebP.':'Upload a photo as JPG, PNG, or WebP.','error');return}
    if(file.size>5*1024*1024){notify('Files must be 5 MB or smaller.','error');return}
    category==='id'?setIdFile(file):setPhotoFile(file);
  }

  async function saveCheck(event:React.FormEvent){
    event.preventDefault();if(!candidateId)return;setSaving(true);
    try{
      const payload={...check,candidateId,provider:check.provider||null,initiatedAt:check.initiatedAt||null,completedAt:check.completedAt||null,notes:check.notes||null};
      if(apiEnabled){const saved=await apiRequest<Check>(`/api/candidates/${encodeURIComponent(candidateId)}/background-check`,{method:'PUT',body:JSON.stringify(payload)});setCheck({...saved,provider:saved.provider||'',initiatedAt:saved.initiatedAt||'',completedAt:saved.completedAt||'',notes:saved.notes||''})}
      else{const all=readLocal<Check>(backgroundKey).filter(row=>row.candidateId!==candidateId);all.unshift({...payload,updatedAt:new Date().toISOString()});localStorage.setItem(backgroundKey,JSON.stringify(all));setCheck({...payload,updatedAt:new Date().toISOString()})}
      notify('Background-check record saved.');
    }catch(error){notify(error instanceof Error?error.message:'Background-check record could not be saved.','error')}
    finally{setSaving(false)}
  }

  async function uploadDocument(category:'id'|'photo'){
    const file=category==='id'?idFile:photoFile;if(!file||!candidateId)return;
    setUploading(category);
    try{
      let saved:CandidateDocument;
      if(apiEnabled){const form=new FormData();form.append('file',file);saved=await apiUpload<CandidateDocument>(`/api/candidates/${encodeURIComponent(candidateId)}/documents/${category}?document_type=${encodeURIComponent(idType)}`,form,'PUT')}
      else{
        await saveLocalFile(candidateId,category,file);
        saved={id:`demo-${candidateId}-${category}`,candidateId,category,documentType:category==='id'?idType:null,fileName:file.name,contentType:file.type||'application/octet-stream',uploadedAt:new Date().toISOString()} as CandidateDocument;
        const all=readLocal<CandidateDocument>(documentKey).filter(row=>!((row as CandidateDocument&{candidateId?:string}).candidateId===candidateId&&row.category===category));all.unshift({...saved,candidateId} as CandidateDocument);localStorage.setItem(documentKey,JSON.stringify(all));
      }
      setDocuments(rows=>[saved,...rows.filter(row=>row.category!==category)]);category==='id'?setIdFile(null):setPhotoFile(null);notify(`${category==='id'?'ID document':'Candidate photo'} uploaded.`);
    }catch(error){notify(error instanceof Error?error.message:'The private file could not be uploaded.','error')}
    finally{setUploading('')}
  }

  async function viewDocument(category:'id'|'photo'){
    const doc=documents.find(row=>row.category===category);if(!doc||!candidateId)return;
    const viewer=window.open('','_blank');if(!viewer){notify('Allow pop-ups to view this private file.','error');return}setViewing(category);
    try{const file=apiEnabled?await apiBlob(`/api/candidates/${encodeURIComponent(candidateId)}/documents/${category}/file`):await getLocalFile(candidateId,category);if(!file)throw new Error('The file is not available in this browser.');const url=URL.createObjectURL(file);viewer.location.href=url;window.setTimeout(()=>URL.revokeObjectURL(url),60_000)}
    catch(error){viewer.close();notify(error instanceof Error?error.message:'The private file could not be opened.','error')}
    finally{setViewing('')}
  }

  const person=candidates.find(item=>item.id===candidateId);
  if(loading)return <section className="card p-5 text-sm text-slate-500">Loading candidate profiles…</section>;
  if(!candidates.length)return <section className="card border-dashed p-8 text-center"><UserRound className="mx-auto text-slate-400" size={28}/><h3 className="mt-3 font-semibold text-slate-900">Add a candidate first</h3><p className="mt-1 text-sm text-slate-500">Candidate records will appear here after you add a profile.</p></section>;

  return <div className="space-y-4">
    <section className="card flex flex-wrap items-end justify-between gap-4 p-4"><div><p className="import-eyebrow">CANDIDATE RECORDS</p><h3 className="text-lg font-bold text-[#0f1b3d]">{tab==='background'?'Background check':'ID & photo'}</h3><p className="text-sm text-slate-500">Private candidate information is available only to authorized candidate-workspace users.</p></div><label className="w-full max-w-md text-sm text-slate-600">Select candidate<FancySelect className="input mt-1 w-full" value={candidateId} onChange={event=>onCandidateChange(event.target.value)}><option value="">Choose candidate</option>{candidates.map(item=><option value={item.id} key={item.id}>{item.fullName}{item.designation?` · ${item.designation}`:''}</option>)}</FancySelect></label></section>
    {person&&tab==='background'&&<form className="card space-y-4 p-5" onSubmit={event=>void saveCheck(event)}><div className="flex items-start gap-3"><span className="rounded-xl bg-pink-50 p-3 text-pink-600"><ShieldCheck size={20}/></span><div><h4 className="font-semibold text-slate-900">Background verification status</h4><p className="text-sm text-slate-500">Track progress and the agreed check type. Record operational updates only; do not paste sensitive report details.</p></div></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><label className="text-sm text-slate-600">Check type<FancySelect className="input mt-1 w-full" value={check.checkType} onChange={event=>setCheck({...check,checkType:event.target.value})}>{['Full background verification','Criminal check only','Identity verification','Employment verification','Other'].map(value=><option key={value}>{value}</option>)}</FancySelect></label><label className="text-sm text-slate-600">Status<FancySelect className="input mt-1 w-full" value={check.status} onChange={event=>setCheck({...check,status:event.target.value})}>{['Not started','In progress','Clear','Review needed','Failed','Not required'].map(value=><option key={value}>{value}</option>)}</FancySelect></label><label className="text-sm text-slate-600">Verification provider<input className="input mt-1 w-full" maxLength={160} value={check.provider||''} onChange={event=>setCheck({...check,provider:event.target.value})} placeholder="Provider / client team"/></label><label className="text-sm text-slate-600">Started on<input className="input mt-1 w-full" type="date" value={check.initiatedAt||''} onChange={event=>setCheck({...check,initiatedAt:event.target.value})}/></label><label className="text-sm text-slate-600">Completed on<input className="input mt-1 w-full" type="date" value={check.completedAt||''} onChange={event=>setCheck({...check,completedAt:event.target.value})}/></label><label className="text-sm text-slate-600 sm:col-span-2 lg:col-span-3">Operational notes<textarea className="input mt-1 min-h-24 w-full" maxLength={1000} value={check.notes||''} onChange={event=>setCheck({...check,notes:event.target.value})} placeholder="For example: Awaiting client consent or document review appointment."/></label></div><div className="flex flex-wrap items-center justify-between gap-3"><small className="text-xs text-slate-500">Candidate: {person.fullName}</small><button className="btn" type="submit" disabled={!canEdit||saving}>{saving?'Saving…':'Save background check'}</button></div></form>}
    {person&&tab==='identity'&&<section className="grid gap-4 lg:grid-cols-2"><article className="card space-y-4 p-5"><div className="flex items-start gap-3"><span className="rounded-xl bg-pink-50 p-3 text-pink-600"><FileCheck2 size={20}/></span><div><h4 className="font-semibold text-slate-900">Identity document</h4><p className="text-sm text-slate-500">Upload one approved ID file for this candidate. Do not enter or store an ID number here.</p></div></div><label className="text-sm text-slate-600">Document type<FancySelect className="input mt-1 w-full" value={idType} onChange={event=>setIdType(event.target.value)}>{['Government photo ID','Passport','Driving licence','Other'].map(value=><option key={value}>{value}</option>)}</FancySelect></label><label className="candidate-private-upload"><span><Upload size={17}/></span><b>{idFile?.name||'Choose ID document'}</b><small>PDF, JPG, PNG, or WebP · up to 5 MB</small><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp" onChange={event=>chooseFile('id',event.target.files?.[0])}/></label>{idFile&&<button type="button" className="btn" disabled={!canEdit||uploading==='id'} onClick={()=>void uploadDocument('id')}>{uploading==='id'?'Uploading…':'Upload ID document'}</button>}{documents.find(item=>item.category==='id')&&<div className="candidate-private-saved"><FileText size={16}/><span><b>{documents.find(item=>item.category==='id')?.documentType||'ID document'}</b><small>{documents.find(item=>item.category==='id')?.fileName}</small></span><button type="button" className="btn btn-secondary" disabled={viewing==='id'} onClick={()=>void viewDocument('id')}><Eye size={14}/>{viewing==='id'?'Opening…':'View'}</button></div>}</article>
      <article className="card space-y-4 p-5"><div className="flex items-start gap-3"><span className="rounded-xl bg-pink-50 p-3 text-pink-600"><Image size={20}/></span><div><h4 className="font-semibold text-slate-900">Candidate photo</h4><p className="text-sm text-slate-500">Upload a current profile photo for identification during the hiring process.</p></div></div><label className="candidate-private-upload"><span><Image size={17}/></span><b>{photoFile?.name||'Choose candidate photo'}</b><small>JPG, PNG, or WebP · up to 5 MB</small><input type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={event=>chooseFile('photo',event.target.files?.[0])}/></label>{photoFile&&<button type="button" className="btn" disabled={!canEdit||uploading==='photo'} onClick={()=>void uploadDocument('photo')}>{uploading==='photo'?'Uploading…':'Upload photo'}</button>}{documents.find(item=>item.category==='photo')&&<div className="candidate-private-saved"><Image size={16}/><span><b>Candidate photo</b><small>{documents.find(item=>item.category==='photo')?.fileName}</small></span><button type="button" className="btn btn-secondary" disabled={viewing==='photo'} onClick={()=>void viewDocument('photo')}><Eye size={14}/>{viewing==='photo'?'Opening…':'View'}</button></div>}</article>
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 lg:col-span-2">ID and photo files are encrypted before they are stored on the CRM server. Demo files stay in this browser. Server file uploads require the private document encryption key to be configured.</p>
    </section>}
  </div>;
}
