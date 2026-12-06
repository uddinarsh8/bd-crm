import { formatDateTime } from '../utils/dateFormat';
import { useEffect, useState, type FormEvent } from 'react';
import { useApp } from '../store/AppContext';
import { FancySelect } from '../components/FancySelect';
import { apiDownload, apiEnabled, apiRequest, apiUpload } from '../utils/api';

const stages = ['Added', 'Contacted', 'Connected', 'Interviewed', 'Offer Negotiation', 'Selected', 'Onboarded'];
const legacyStages = ['Sourced', 'Submitted', 'Client Review', 'L1', 'L2', 'L3'];
const statuses = ['In Process', 'Rejected', 'Withdrawn', 'Selected', 'Onboarded'];
const storeKey = 'bdcrm-candidate-applications-v1';
type Candidate = { id: string; fullName: string; email?: string; phone?: string; designation?: string; skills?: string[]; experienceYears?: number; location?: string; source?: string; resumeFileName?: string; resumeDataUrl?: string };
type HistoryEntry = { stage: string; status: string; feedback?: string; interviewAt?: string; interviewerId?: string; changedAt: string };
type Cycle = { id: string; requirementId: string; candidate: Candidate; cycle: number; stage: string; status: string; selectionLocked: boolean; history: HistoryEntry[] };

function readDemoRows(): Cycle[] { try { return JSON.parse(localStorage.getItem(storeKey) || '[]') as Cycle[]; } catch { return []; } }
function openResumeDb(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const request = indexedDB.open('bdcrm-candidate-resumes-v1', 1); request.onupgradeneeded = () => request.result.createObjectStore('resumes'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
async function saveDemoResume(candidateId: string, file: File): Promise<void> { const db = await openResumeDb(); await new Promise<void>((resolve, reject) => { const request = db.transaction('resumes', 'readwrite').objectStore('resumes').put(file, candidateId); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); }); db.close(); }
async function getDemoResume(candidateId: string): Promise<Blob | undefined> { const db = await openResumeDb(); const blob = await new Promise<Blob | undefined>((resolve, reject) => { const request = db.transaction('resumes', 'readonly').objectStore('resumes').get(candidateId); request.onsuccess = () => resolve(request.result as Blob | undefined); request.onerror = () => reject(request.error); }); db.close(); return blob; }

export default function RequirementCandidates({ requirementId }: { requirementId: string }) {
  const { canEdit, notify, users } = useApp();
  const [rows, setRows] = useState<Cycle[]>([]);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState({ fullName: '', email: '', phone: '', designation: '', skills: '', experienceYears: '', location: '', source: 'Referral' });
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [resumeError, setResumeError] = useState('');
  const [busy, setBusy] = useState(false);
  const [restartingId, setRestartingId] = useState('');

  async function refreshRows() {
    if (apiEnabled) setRows(await apiRequest<Cycle[]>(`/api/requirements/${requirementId}/candidates`));
    else setRows(readDemoRows().filter(row => row.requirementId === requirementId));
  }

  useEffect(() => {
    let active = true;
    void (apiEnabled ? apiRequest<Cycle[]>(`/api/requirements/${requirementId}/candidates`) : Promise.resolve(readDemoRows().filter(row => row.requirementId === requirementId)))
      .then(result => { if (active) setRows(result); })
      .catch(error => notify(error instanceof Error ? error.message : 'Candidate history could not be loaded.', 'error'));
    return () => { active = false; };
  }, [requirementId, notify]);

  useEffect(() => {
    if (!search.trim()) { setMatches([]); return; }
    if (!apiEnabled) {
      const term = search.trim().toLowerCase();
      const candidates = readDemoRows().map(row => row.candidate).filter(candidate => `${candidate.fullName} ${candidate.email || ''} ${(candidate.skills || []).join(' ')}`.toLowerCase().includes(term));
      setMatches([...new Map(candidates.map(candidate => [candidate.id, candidate])).values()]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => void apiRequest<Candidate[]>(`/api/candidates?search=${encodeURIComponent(search)}`).then(result => { if (active) setMatches(result); }).catch(() => { if (active) setMatches([]); }), 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search]);

  function persistDemo(next: Cycle[]) {
    const all = readDemoRows();
    localStorage.setItem(storeKey, JSON.stringify([...all.filter(row => row.requirementId !== requirementId), ...next]));
    setRows(next);
  }

  function chooseResume(file?: File) {
    setResumeError('');
    if (!file) { setResumeFile(null); return; }
    if (!file.name.toLowerCase().endsWith('.pdf') || (file.type && file.type !== 'application/pdf')) { setResumeFile(null); setResumeError('Choose a PDF file for the resume.'); return; }
    if (file.size > 5 * 1024 * 1024) { setResumeFile(null); setResumeError('Resume files must be 5 MB or smaller.'); return; }
    setResumeFile(file);
  }

  async function addCandidate(event: FormEvent) {
    event.preventDefault();
    if (!selected && !draft.fullName.trim()) return;
    if (resumeError) { notify(resumeError, 'error'); return; }
    setBusy(true);
    try {
      if (apiEnabled) {
        const response = await apiRequest<{ id: string; cycle: number }>(`/api/requirements/${requirementId}/candidates`, {
          method: 'POST',
          body: JSON.stringify(selected ? { candidateId: selected, stage: 'Added', status: 'In Process' } : {
            fullName: draft.fullName, email: draft.email, phone: draft.phone,
            designation: draft.designation, skills: draft.skills.split(',').map(value => value.trim()).filter(Boolean), experienceYears: draft.experienceYears ? Number(draft.experienceYears) : null, location: draft.location, source: draft.source,
            stage: 'Added', status: 'In Process',
          }),
        });
        if (resumeFile) { const form = new FormData(); form.append('file', resumeFile); await apiUpload(`/api/requirements/${requirementId}/candidates/${response.id}/resume`, form); }
        await refreshRows();
        notify(`Candidate added to selection attempt ${response.cycle}${resumeFile ? ' with resume' : ''}.`);
      } else {
        const existing = selected ? matches.find(candidate => candidate.id === selected) : undefined;
        const person: Candidate = existing || {
          id: `candidate-${Date.now()}`, fullName: draft.fullName.trim(), email: draft.email || undefined,
          phone: draft.phone || undefined, designation: draft.designation || undefined, skills: draft.skills.split(',').map(value => value.trim()).filter(Boolean), experienceYears: draft.experienceYears ? Number(draft.experienceYears) : undefined,
          location: draft.location || undefined, source: draft.source,
        };
        if (resumeFile) await saveDemoResume(person.id, resumeFile);
        const savedPerson = resumeFile ? { ...person, resumeFileName: resumeFile.name } : person;
        const all = readDemoRows();
        const previousCycles = all.filter(row => row.requirementId === requirementId && row.candidate.id === person.id);
        const previous = previousCycles.sort((a, b) => b.cycle - a.cycle)[0];
        if (previous && (previous.selectionLocked || !['Rejected', 'Withdrawn'].includes(previous.status))) throw new Error('This candidate already has an active selection attempt for this requirement.');
        const cycle = (previous?.cycle || 0) + 1;
        const timestamp = new Date().toISOString();
        const newCycle: Cycle = { id: `cycle-${Date.now()}`, requirementId, candidate: savedPerson, cycle, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: timestamp }] };
        const next = [newCycle, ...rows.map(row => row.candidate.id === person.id ? { ...row, candidate: savedPerson } : row)];
        const preserved = all.filter(row => row.requirementId !== requirementId).map(row => row.candidate.id === person.id ? { ...row, candidate: savedPerson } : row);
        localStorage.setItem(storeKey, JSON.stringify([...preserved, ...next]));
        setRows(next);
        notify(`Candidate added to selection attempt ${cycle}${resumeFile ? ' with resume' : ''}.`);
      }
      setDraft({ fullName: '', email: '', phone: '', designation: '', skills: '', experienceYears: '', location: '', source: 'Referral' });
      setSelected(''); setSearch(''); setResumeFile(null); setResumeError('');
    } catch (error) { notify(error instanceof Error ? error.message : 'Candidate could not be added.', 'error'); }
    finally { setBusy(false); }
  }

  async function updateCycle(row: Cycle, stage: string, status: string, feedback: string, lock: boolean, interviewAt: string, interviewerId: string) {
    try {
      if (apiEnabled) {
        await apiRequest(`/api/requirements/${requirementId}/candidates/${row.id}`, { method: 'PATCH', body: JSON.stringify({ stage, status, feedback, selectionLocked: lock, interviewAt: interviewAt || null, interviewerId: interviewerId || null }) });
        await refreshRows();
      } else {
        const next = rows.map(item => item.id !== row.id ? item : { ...item, stage, status, selectionLocked: lock, history: [...item.history, { stage, status, feedback, interviewAt: interviewAt || undefined, interviewerId: interviewerId || undefined, changedAt: new Date().toISOString() }] });
        persistDemo(next);
      }
      notify('Candidate progress saved.');
    } catch (error) { notify(error instanceof Error ? error.message : 'Candidate progress could not be saved.', 'error'); }
  }

  async function restartCycle(row: Cycle) {
    if (row.selectionLocked || !['Rejected', 'Withdrawn'].includes(row.status)) return;
    setRestartingId(row.id);
    try {
      if (apiEnabled) {
        const response = await apiRequest<{ cycle: number }>(`/api/requirements/${requirementId}/candidates`, { method: 'POST', body: JSON.stringify({ candidateId: row.candidate.id, stage: 'Added', status: 'In Process' }) });
        await refreshRows(); notify(`${row.candidate.fullName} restarted at Added · attempt ${response.cycle}.`);
      } else {
        const all = readDemoRows();
        const previous = all.filter(item => item.requirementId === requirementId && item.candidate.id === row.candidate.id).sort((a, b) => b.cycle - a.cycle)[0];
        if (previous?.selectionLocked || (previous && !['Rejected', 'Withdrawn'].includes(previous.status))) throw new Error('This candidate already has an active selection attempt.');
        const cycle = (previous?.cycle || 0) + 1; const now = new Date().toISOString();
        const next = [{ id: `cycle-${Date.now()}`, requirementId, candidate: row.candidate, cycle, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: now }] }, ...rows];
        persistDemo(next); notify(`${row.candidate.fullName} restarted at Added · Cycle ${cycle}.`);
      }
    } catch (error) { notify(error instanceof Error ? error.message : 'Candidate could not be restarted.', 'error'); }
    finally { setRestartingId(''); }
  }

  async function downloadResume(row: Cycle) {
    if (apiEnabled) { await apiDownload(`/api/requirements/${requirementId}/candidates/${row.id}/resume`, `${row.candidate.fullName.replace(/[^a-z0-9-_]/gi, '_')}-resume.pdf`); return; }
    const resume = await getDemoResume(row.candidate.id);
    if (resume) { const url = URL.createObjectURL(resume); const link = document.createElement('a'); link.href = url; link.download = row.candidate.resumeFileName || 'candidate-resume.pdf'; link.click(); URL.revokeObjectURL(url); }
    else if (row.candidate.resumeDataUrl) { const link = document.createElement('a'); link.href = row.candidate.resumeDataUrl; link.download = row.candidate.resumeFileName || 'candidate-resume.pdf'; link.click(); }
  }

  return <section className="rounded-xl border p-4">
    <div className="mb-3"><div className="import-eyebrow">STAFFING CANDIDATES</div><h3 className="font-semibold">Candidate journey history</h3><p className="text-sm text-muted">Candidates stay in the database if they are not selected, so they can be considered for another role later.</p></div>
    {canEdit && <form className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2" onSubmit={addCandidate}>
      <input className="input sm:col-span-2" placeholder="Find an existing candidate by name, email, or skill" value={search} onChange={event => { setSearch(event.target.value); setSelected(''); }}/>
      {matches.length > 0 && <FancySelect className="input sm:col-span-2" value={selected} onChange={event => setSelected(event.target.value)}><option value="">Choose an existing candidate, or add a new one below</option>{matches.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.fullName} · {(candidate.skills || []).join(', ')}</option>)}</FancySelect>}
      {!selected && <>
        <input className="input" required placeholder="Candidate name" value={draft.fullName} onChange={event => setDraft({ ...draft, fullName: event.target.value })}/>
        <input className="input" type="email" placeholder="Email" value={draft.email} onChange={event => setDraft({ ...draft, email: event.target.value })}/>
        <input className="input" placeholder="Phone" value={draft.phone} onChange={event => setDraft({ ...draft, phone: event.target.value })}/>
        <input className="input" placeholder="Designation" value={draft.designation} onChange={event => setDraft({ ...draft, designation: event.target.value })}/>
        <input className="input" placeholder="Skills, comma separated" value={draft.skills} onChange={event => setDraft({ ...draft, skills: event.target.value })}/>
        <input className="input" type="number" min="0" step="0.5" placeholder="Experience years" value={draft.experienceYears} onChange={event => setDraft({ ...draft, experienceYears: event.target.value })}/>
        <input className="input" placeholder="Location" value={draft.location} onChange={event => setDraft({ ...draft, location: event.target.value })}/>
        <input className="input" placeholder="Source (e.g. Referral)" value={draft.source} onChange={event => setDraft({ ...draft, source: event.target.value })}/>
      </>}
      <label className="sm:col-span-2 block text-sm font-medium text-slate-700">Resume (PDF, max 5 MB)<input className="input mt-1 w-full" type="file" accept="application/pdf,.pdf" onChange={event => chooseResume(event.target.files?.[0])}/>{resumeFile && <small className="mt-1 block text-slate-500">Selected: {resumeFile.name}</small>}{resumeError && <small className="mt-1 block text-rose-600">{resumeError}</small>}</label>
      <button className="btn sm:col-span-2" disabled={busy}>{busy ? 'Saving…' : 'Add candidate to this requirement'}</button>
    </form>}
    <div className="mt-3 space-y-3">{rows.map(row => <CandidateCycle key={row.id} row={row} canEdit={canEdit} users={users} onSave={updateCycle} onResume={downloadResume} onRestart={restartCycle} restarting={restartingId === row.id}/>)}{rows.length === 0 && <p className="rounded-lg bg-slate-50 p-4 text-sm text-muted">No candidates yet. Add the first candidate when profiles are sourced.</p>}</div>
  </section>;
}

function CandidateCycle({ row, canEdit, users, onSave, onResume, onRestart, restarting }: { row: Cycle; canEdit: boolean; users: Array<{ id: string; name: string; isActive: boolean }>; onSave: (row: Cycle, stage: string, status: string, feedback: string, lock: boolean, interviewAt: string, interviewerId: string) => void; onResume: (row: Cycle) => void; onRestart: (row: Cycle) => void; restarting: boolean }) {
  const [stage, setStage] = useState(row.stage); const [status, setStatus] = useState(row.status); const [feedback, setFeedback] = useState(''); const [lock, setLock] = useState(row.selectionLocked); const [interviewAt, setInterviewAt] = useState(''); const [interviewerId, setInterviewerId] = useState('');
  useEffect(() => { setStage(row.stage); setStatus(row.status); setLock(row.selectionLocked); }, [row.stage, row.status, row.selectionLocked]);
  const pipelineStages = ['Added', 'Contacted', 'Connected', 'Interviewed', 'Offer negotiation', 'Selected'];
  const stageOptions = legacyStages.includes(row.stage) && !stages.includes(row.stage) ? [...stages, row.stage] : stages;
  const stageIndex = row.stage === 'Added' || row.stage === 'Sourced' ? 0
    : row.stage === 'Contacted' || row.stage === 'Submitted' ? 1
    : row.stage === 'Connected' || row.stage === 'Client Review' ? 2
    : ['Interviewed', 'L1', 'L2', 'L3'].includes(row.stage) ? 3
    : row.stage === 'Offer Negotiation' ? 4
    : ['Selected', 'Onboarded'].includes(row.stage) ? 5 : 0;
  const journey = row.history.map(item => item.stage).filter((item, index, list) => index === 0 || item !== list[index - 1]);
  const selectionLabel = row.selectionLocked || row.status === 'Selected' || row.status === 'Onboarded' ? 'Selected · final selection confirmed' : ['Rejected', 'Withdrawn'].includes(row.status) ? 'Not selected · eligible to re-enter a new attempt' : 'Selection in progress';
  return <article className="rounded-lg border p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><b>{row.candidate.fullName}</b><p className="text-xs text-muted">{row.candidate.designation || 'Candidate'} · {(row.candidate.skills || []).join(', ') || 'Skills not listed'} · Selection attempt {row.cycle}</p>{row.candidate.resumeFileName && <button type="button" className="mt-1 text-xs font-semibold text-pink-700 hover:underline" onClick={() => onResume(row)}>Resume · {row.candidate.resumeFileName}</button>}</div><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${row.selectionLocked || row.status === 'Selected' || row.status === 'Onboarded' ? 'bg-emerald-50 text-emerald-800' : ['Rejected', 'Withdrawn'].includes(row.status) ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>{row.status}</span></div>
    <section className="mt-3 rounded-xl bg-slate-50 p-3" aria-label={`Candidate pipeline: ${row.stage}`}><div className="flex flex-wrap items-center justify-between gap-2"><b className="text-sm">Candidate pipeline</b><span className="text-xs font-semibold text-slate-600">{selectionLabel}</span></div><div className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-6">{pipelineStages.map((item, index) => <div key={item} title={item} className={`rounded-md px-1.5 py-1.5 text-center text-[10px] leading-tight sm:text-[11px] ${index < stageIndex ? 'bg-pink-100 text-pink-800' : index === stageIndex ? 'bg-[#0f1b3d] font-semibold text-white' : 'bg-white text-slate-400'}`}>{item}</div>)}</div><p className="mt-2 text-xs text-slate-600"><b>Journey:</b> {journey.length ? journey.join(' → ') : 'Added'} · <b>Current:</b> {row.stage}</p>{canEdit && ['Rejected', 'Withdrawn'].includes(row.status) && !row.selectionLocked && <button type="button" className="btn btn-secondary mt-2" disabled={restarting} onClick={() => onRestart(row)}>{restarting ? 'Starting new attempt…' : 'Start a new selection attempt'}</button>}</section>
    {canEdit && <div className="mt-2 grid gap-2 sm:grid-cols-2"><label className="text-sm text-muted">Current stage<FancySelect className="input mt-1" value={stage} onChange={event => setStage(event.target.value)}>{stageOptions.map(item => <option key={item}>{item}</option>)}</FancySelect></label><label className="text-sm text-muted">Outcome<FancySelect className="input mt-1" value={status} onChange={event => { const nextStatus = event.target.value; setStatus(nextStatus); if (['Selected', 'Onboarded'].includes(nextStatus)) setStage(nextStatus); }}>{statuses.map(item => <option key={item}>{item}</option>)}</FancySelect></label><label className="text-sm text-muted">Interview date and time<input className="input mt-1" type="datetime-local" value={interviewAt} onChange={event => setInterviewAt(event.target.value)}/></label><label className="text-sm text-muted">Interviewer<FancySelect className="input mt-1" aria-label="Interviewer" value={interviewerId} onChange={event => setInterviewerId(event.target.value)}><option value="">Choose interviewer (optional)</option>{users.filter(item => item.isActive).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</FancySelect></label><textarea className="input sm:col-span-2" placeholder="Interview feedback / progress note" value={feedback} onChange={event => setFeedback(event.target.value)}/><label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={lock} onChange={event => setLock(event.target.checked)}/>Confirm final selection (only when selection is approved)</label><button type="button" className="btn sm:col-span-2" onClick={() => onSave(row, stage, status, feedback, lock, interviewAt, interviewerId)}>Save candidate progress</button></div>}
    <details className="mt-2"><summary className="cursor-pointer text-sm font-medium">Show selection-cycle history ({row.history.length})</summary><ol className="mt-2 space-y-2">{row.history.map((item, index) => <li key={index} className="border-l-2 border-pink-300 pl-3 text-xs"><b>{item.stage} · {item.status}</b><span className="block text-muted">{item.feedback || 'No feedback entered'} · {item.interviewAt ? formatDateTime(item.interviewAt) + ' · ' : ''}{item.interviewerId ? users.find(person => person.id === item.interviewerId)?.name + ' · ' : ''}{formatDateTime(item.changedAt)}</span></li>)}</ol></details></article>;
}
